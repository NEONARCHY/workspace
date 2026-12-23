"""Owner-signed, deployment-bound SaaS capabilities; no tenant role can grant them."""

import base64
import json
import re
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncConnection

from .catalog import MODULE_CATALOG
from .settings import Settings

PRIVATE_MODULES = frozenset({
    "assistant", "ai_referent", "ai_hisobot", "ai_monthly_reports", "survey_analytics",
    "telegram_access", "members",
})
MAX_POLICY_BYTES = 64 * 1024
DEFAULT_STORAGE_QUOTA_BYTES = 5_000_000_000
MAX_STORAGE_QUOTA_BYTES = 2**53 - 1


class TenantPolicyError(ValueError):
    """An invalid/unavailable license must never become standalone access."""


class TenantWriteDisabled(SQLAlchemyError):
    """A write/commit crossed the subscription deadline."""


def mark_tenant_receipt_transaction(connection: AsyncConnection) -> None:
    """Only for minimal receipts of an external action already attempted.

    Never use this for admission, new queue work, ordinary mutations or notifications.
    A proven-unattempted claim may be released without changing its operation/content.
    The engine clears this marker on commit, rollback and pool check-in.
    """
    connection.info["_saas_receipt_transaction"] = True


class TenantPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True, frozen=True)
    tenant_id: UUID = Field(alias="tenantId")
    slug: str = Field(min_length=1, max_length=48)
    origin: str
    company_name: str = Field(alias="companyName", min_length=1, max_length=160)
    product_name: str = Field(alias="productName", min_length=1, max_length=100)
    subscription_expires_at: datetime = Field(alias="subscriptionExpiresAt")
    enabled_modules: tuple[str, ...] = Field(alias="enabledModules", max_length=100)
    storage_quota_bytes: int = Field(
        DEFAULT_STORAGE_QUOTA_BYTES, alias="storageQuotaBytes", ge=1,
        le=MAX_STORAGE_QUOTA_BYTES, strict=True,
    )
    revision: int = Field(ge=1, strict=True)
    issued_at: datetime = Field(alias="issuedAt")

    @field_validator("slug")
    @classmethod
    def valid_slug(cls, value: str) -> str:
        if not re.fullmatch(r"[a-z](?:[a-z0-9-]{0,46}[a-z0-9])?", value):
            raise ValueError("Expected a single ASCII organization slug")
        if value in {"admin", "api", "www", "static", "platform", "control"}:
            raise ValueError("Reserved organization slug")
        return value

    @field_validator("origin")
    @classmethod
    def valid_origin(cls, value: str) -> str:
        parsed = urlsplit(value)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username
                or parsed.password or parsed.path or parsed.query or parsed.fragment
                or parsed.netloc != parsed.hostname or value != value.lower()):
            raise ValueError("Expected a canonical HTTPS origin without path or port")
        if len(parsed.hostname) > 253 or any(
            not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
            for label in parsed.hostname.split(".")
        ):
            raise ValueError("Expected an ASCII hostname")
        return value

    @field_validator("company_name", "product_name")
    @classmethod
    def nonempty_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A display name is required")
        return value

    @field_validator("subscription_expires_at", "issued_at")
    @classmethod
    def aware_date(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Timezone-aware date required")
        return value.astimezone(UTC)

    @field_validator("enabled_modules")
    @classmethod
    def public_modules(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        if len(set(value)) != len(value) or any(not re.fullmatch(r"[a-z_]+", x) for x in value):
            raise ValueError("Invalid or duplicate module key")
        if PRIVATE_MODULES.intersection(value):
            raise ValueError("Yuksalish private integrations cannot be licensed externally")
        if set(value) - {module.key for module in MODULE_CATALOG}:
            raise ValueError("Unknown public module")
        if "home" not in value:
            raise ValueError("Every organization needs its home page")
        return value

    def writable(self, now: datetime | None = None) -> bool:
        current = now or datetime.now(UTC)
        return self.issued_at <= current < self.subscription_expires_at


def canonical_payload(value: dict[str, Any]) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def decode_key(value: str) -> bytes:
    return base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)


def verify_policy(data: bytes, keys: dict[str, str], tenant_id: UUID) -> TenantPolicy:
    try:
        if len(data) > MAX_POLICY_BYTES:
            raise TenantPolicyError("Policy exceeds size limit")
        if len(keys) != 2 or len(set(keys.values())) != 2:
            raise TenantPolicyError("Exactly two platform owner public keys are required")
        raw_keys = {key_id: decode_key(value) for key_id, value in keys.items()}
        if len(set(raw_keys.values())) != 2:
            raise TenantPolicyError("Exactly two distinct platform owner keys are required")
        public_keys = {key_id: Ed25519PublicKey.from_public_bytes(value)
                       for key_id, value in raw_keys.items()}
        envelope = json.loads(data)
        if not isinstance(envelope, dict) or set(envelope) != {"payload", "keyId", "signature"}:
            raise TenantPolicyError("Invalid signed policy envelope")
        payload = envelope["payload"]
        if not isinstance(payload, dict):
            raise TenantPolicyError("Invalid policy payload")
        key = public_keys[envelope["keyId"]]
        key.verify(decode_key(envelope["signature"]), canonical_payload(payload))
        policy = TenantPolicy.model_validate(payload)
        if policy.tenant_id != tenant_id:
            raise TenantPolicyError("Policy belongs to another organization")
        return policy
    except (KeyError, TypeError, ValueError, ValidationError, InvalidSignature) as error:
        if isinstance(error, TenantPolicyError):
            raise
        raise TenantPolicyError("Invalid organization policy or signature") from error


@lru_cache(maxsize=32)
def _read_policy(path: str, modified: int, size: int, keys: str, tenant_id: UUID) -> TenantPolicy:
    del modified, size
    with Path(path).open("rb") as stream:
        data = stream.read(MAX_POLICY_BYTES + 1)
    return verify_policy(data, json.loads(keys), tenant_id)


def tenant_is_saas(settings: Settings) -> bool:
    return settings.saas_enabled


def current_tenant_policy(settings: Settings) -> TenantPolicy | None:
    if not settings.saas_enabled:
        return None
    if settings.saas_policy_path is None or settings.saas_tenant_id is None:
        raise TenantPolicyError("SaaS organization identity and signed policy are required")
    path = settings.saas_policy_path
    try:
        if path.is_symlink() or not path.is_file():
            raise TenantPolicyError("Policy must be a regular file")
        info = path.stat()
        return _read_policy(str(path.resolve()), info.st_mtime_ns, info.st_size,
                            json.dumps(settings.saas_trusted_public_keys, sort_keys=True),
                            settings.saas_tenant_id)
    except OSError as error:
        raise TenantPolicyError("Organization policy is unavailable") from error


def tenant_module_enabled(settings: Settings, module_key: str) -> bool:
    try:
        policy = current_tenant_policy(settings)
        return policy is None or module_key in policy.enabled_modules
    except TenantPolicyError:
        return False


def tenant_can_write(
    settings: Settings, module_key: str | None = None, *, now: datetime | None = None,
) -> bool:
    try:
        policy = current_tenant_policy(settings)
        return policy is None or (
            policy.writable(now) and (module_key is None or module_key in policy.enabled_modules)
        )
    except TenantPolicyError:
        return False


def validate_tenant_deployment(settings: Settings) -> None:
    policy = current_tenant_policy(settings)
    if policy is None:
        return
    namespace = "workspace_" + policy.tenant_id.hex
    database = make_url(settings.database_url)
    if database.database != namespace or database.username != namespace:
        raise TenantPolicyError("Tenant database and database role must use its unique namespace")
    if settings.s3_bucket != "workspace-" + policy.tenant_id.hex:
        raise TenantPolicyError("Tenant file bucket must use its unique namespace")
    if settings.seed_demo_data:
        raise TenantPolicyError("A customer deployment cannot seed demonstration data")
    if len(settings.auth_signing_key.get_secret_value()) < 32:
        raise TenantPolicyError("A customer deployment requires its own strong session signing key")
    if settings.ai_referent_offline_authority_enabled:
        raise TenantPolicyError("Offline delivery authority is unavailable in customer deployments")
    if settings.edo_employee_sync_enabled:
        raise TenantPolicyError("Private directory synchronization is unavailable for customers")
    private_credentials = (
        settings.gemini_api_key, settings.ai_referent_agent_token,
        settings.hisobot_bridge_token, settings.members_integration_key,
        settings.telegram_notifications_bridge_token,
        settings.edo_service_credential, settings.edo_assertion_key_base64,
        settings.edo_directory_credential, settings.edo_directory_assertion_key_base64,
    )
    if any(value.get_secret_value() for value in private_credentials):
        raise TenantPolicyError("A customer deployment cannot inherit private integration keys")
