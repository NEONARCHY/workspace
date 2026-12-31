"""Offline owner tools. Never starts containers, contacts providers or reads the office .env."""

from __future__ import annotations

import argparse
import base64
import calendar
import hashlib
import json
import os
import re
import secrets
import stat
import sys
from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

REPOSITORY = Path(__file__).resolve().parents[2]
TEMPLATE = REPOSITORY / "infrastructure" / "saas" / "compose.template.yaml"
PRIVATE_MODULES = frozenset(
    {
        "assistant",
        "ai_referent",
        "ai_hisobot",
        "ai_monthly_reports",
        "survey_analytics",
        "telegram_access",
        "members",
    }
)
PUBLIC_MODULES = frozenset(
    {
        "home",
        "tasks",
        "grants",
        "team_overview",
        "payment_requests",
        "incoming_letters",
        "feed",
        "projects",
        "project_hub",
        "reference",
        "project_funding",
        "trip_approvals",
        "leave_approvals",
        "messenger",
        "mail",
        "calendar",
        "zoom_meetings",
        "absences",
        "hr",
        "employees",
    }
)
PROVISION_PROFILES = {
    "documents-pilot": (
        "calendar",
        "employees",
        "home",
        "incoming_letters",
        "tasks",
        "team_overview",
    ),
}
POLICY_FIELDS = frozenset(
    {
        "tenantId",
        "slug",
        "origin",
        "companyName",
        "productName",
        "subscriptionExpiresAt",
        "enabledModules",
        "revision",
        "issuedAt",
    }
)
DEFAULT_STORAGE_QUOTA_BYTES = 5_000_000_000
MAX_STORAGE_QUOTA_BYTES = 9_007_199_254_740_991
MAX_FILE_BYTES = 128 * 1024
POLICY_AUDIT_TRANSITIONS = {
    "subscription.renewal_prepared": "subscription.renewed",
    "modules.configuration_prepared": "modules.configured",
}


class ProvisioningError(ValueError):
    """An actionable error that never contains credentials or signing material."""


class PolicyOperationConflict(ProvisioningError):
    """A competing operation or an existing organization prevents this operation."""


class PolicyRevisionConflict(PolicyOperationConflict):
    """The selected policy revision changed since it was last read."""


def canonical_json(value: Any) -> bytes:
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")


def timestamp(value: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (TypeError, ValueError) as error:
        raise ProvisioningError("Use an ISO 8601 timestamp with a UTC timezone") from error
    if parsed.tzinfo is None or parsed.utcoffset() != UTC.utcoffset(parsed):
        raise ProvisioningError("Use an ISO 8601 timestamp with a UTC timezone")
    return parsed.astimezone(UTC)


def utc_text(value: datetime) -> str:
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def period_expiry(base: datetime, period: str) -> datetime:
    if period == "month":
        year, zero_month = divmod(base.year * 12 + base.month, 12)
        month = zero_month + 1
    elif period == "year":
        year, month = base.year + 1, base.month
    else:
        raise ProvisioningError("Billing period must be month or year")
    if year > 9999:
        raise ProvisioningError("Billing period exceeds the supported calendar")
    day = min(base.day, calendar.monthrange(year, month)[1])
    return base.replace(year=year, month=month, day=day)


def validate_slug(value: str) -> str:
    if not re.fullmatch(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*", value) or len(value) > 48:
        raise ProvisioningError("Slug must be 1-48 lowercase ASCII letters, digits or hyphens")
    if value in {"admin", "api", "www", "static", "platform", "control"}:
        raise ProvisioningError("This organization slug is reserved")
    return value


def validate_key_id(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", value):
        raise ProvisioningError("Owner key ID must use 1-64 ASCII letters, digits, _ or -")
    return value


def validate_origin(value: str) -> str:
    try:
        parsed = urlsplit(value)
        host = parsed.hostname or ""
        valid_host = all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part) for part in host.split(".")
        )
        port = parsed.port
        canonical = f"https://{host}"
        if (
            not valid_host
            or len(host) > 253
            or parsed.scheme != "https"
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path
            or parsed.query
            or parsed.fragment
            or port is not None
            or value != canonical
        ):
            raise ValueError
    except ValueError as error:
        raise ProvisioningError(
            "Origin must be one canonical HTTPS origin without a path",
        ) from error
    return value


def validate_name(value: str, *, limit: int = 160) -> str:
    if (
        not isinstance(value, str)
        or not value.strip()
        or len(value) > limit
        or any(ord(character) < 32 for character in value)
    ):
        raise ProvisioningError(
            "Company or product name is empty, too long or has control characters"
        )
    return value


def no_links(path: Path) -> None:
    """Reject POSIX links and Windows junctions/reparse points, including ancestor links."""
    for candidate in (path, *path.parents):
        try:
            info = candidate.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
            raise ProvisioningError("Symlinks and reparse points are not permitted")


def external_path(value: Path, *, existing: bool) -> Path:
    if not value.is_absolute() or ".." in value.parts:
        raise ProvisioningError("Supply an absolute external path without parent traversal")
    no_links(value)
    resolved = value.resolve()
    if resolved.is_relative_to(REPOSITORY):
        raise ProvisioningError("Generated data and owner keys must stay outside the repository")
    if existing and not resolved.is_dir():
        raise ProvisioningError("The external directory must already exist")
    if not existing and (resolved.exists() or not resolved.parent.is_dir()):
        raise ProvisioningError("The new output directory must not exist and its parent must exist")
    return resolved


def read_bytes(path: Path, *, limit: int = MAX_FILE_BYTES) -> bytes:
    no_links(path)
    try:
        if not path.is_file() or path.stat().st_size > limit:
            raise ProvisioningError("Input file is missing, is not regular or is too large")
        with path.open("rb") as source:
            content = source.read(limit + 1)
    except OSError as error:
        raise ProvisioningError("Input file could not be opened") from error
    if len(content) > limit:
        raise ProvisioningError("Input file is too large")
    return content


def read_json(path: Path) -> Any:
    try:
        return json.loads(read_bytes(path))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ProvisioningError("Input is not valid UTF-8 JSON") from error


def trusted_keys(path: Path) -> dict[str, str]:
    values = read_json(path)
    if not isinstance(values, dict) or len(values) != 2:
        raise ProvisioningError("Trust configuration must contain exactly two owner public keys")
    decoded = []
    for identifier, encoded in values.items():
        validate_key_id(identifier)
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (TypeError, ValueError) as error:
            raise ProvisioningError("Owner public keys must be base64 Ed25519 raw keys") from error
        if len(raw) != 32:
            raise ProvisioningError("Owner public keys must contain 32 raw bytes")
        decoded.append(raw)
    if decoded[0] == decoded[1]:
        raise ProvisioningError("The two owner public keys must be different")
    return values


def load_private_key(path: Path, passphrase_env: str) -> Ed25519PrivateKey:
    return unlock_private_key(path, os.environ.get(passphrase_env, "").encode("utf-8"))


def unlock_private_key(path: Path, password: bytes) -> Ed25519PrivateKey:
    if len(password) < 16:
        raise ProvisioningError("Signing passphrase needs at least 16 bytes")
    try:
        key = serialization.load_pem_private_key(read_bytes(path), password=password)
    except (TypeError, ValueError) as error:
        raise ProvisioningError("Encrypted owner private key could not be unlocked") from error
    if not isinstance(key, Ed25519PrivateKey):
        raise ProvisioningError("Owner signing key must be Ed25519")
    return key


def resolve_signer(
    signer: Ed25519PrivateKey | None,
    private_key: Path | None,
    passphrase_env: str | None,
) -> Ed25519PrivateKey:
    if signer is not None and private_key is None and passphrase_env is None:
        return signer
    if signer is None and private_key is not None and passphrase_env is not None:
        return load_private_key(private_key, passphrase_env)
    raise ProvisioningError("Provide one unlocked key or one encrypted key with its passphrase")


def validate_storage_quota(value: int) -> int:
    if type(value) is not int or not 1 <= value <= MAX_STORAGE_QUOTA_BYTES:
        raise ProvisioningError("Storage quota must be a positive whole number of bytes")
    return value


def validate_payload(payload: Any) -> dict[str, Any]:
    # Old envelopes must be verified against their original payload without injecting defaults.
    optional_fields = {"storageQuotaBytes", "licenseOrigin", "accessSuspended"}
    if not isinstance(payload, dict) or payload.keys() - optional_fields != POLICY_FIELDS:
        raise ProvisioningError("Policy payload has unexpected or missing fields")
    if "storageQuotaBytes" in payload:
        validate_storage_quota(payload["storageQuotaBytes"])
    try:
        if str(UUID(payload["tenantId"])) != payload["tenantId"]:
            raise ValueError
        validate_slug(payload["slug"])
        validate_origin(payload["origin"])
        if ("licenseOrigin" in payload
                and validate_origin(payload["licenseOrigin"]) == payload["origin"]):
            raise ValueError
        if "accessSuspended" in payload and (
            "licenseOrigin" not in payload or type(payload["accessSuspended"]) is not bool
        ):
            raise ValueError
        validate_name(payload["companyName"])
        validate_name(payload["productName"], limit=100)
        timestamp(payload["issuedAt"])
        timestamp(payload["subscriptionExpiresAt"])
        modules = payload["enabledModules"]
        if (
            not isinstance(modules, list)
            or not all(isinstance(key, str) for key in modules)
            or len(modules) != len(set(modules))
            or not set(modules) <= PUBLIC_MODULES
            or "home" not in modules
        ):
            raise ValueError
        if type(payload["revision"]) is not int or payload["revision"] < 1:
            raise ValueError
    except (KeyError, TypeError, ValueError, AttributeError) as error:
        raise ProvisioningError("Policy payload or selected modules are invalid") from error
    return payload


def sign_policy(
    payload: dict[str, Any], key_id: str, key: Ed25519PrivateKey, trust: dict[str, str]
) -> dict[str, Any]:
    validate_payload(payload)
    validate_key_id(key_id)
    public = base64.b64encode(key.public_key().public_bytes_raw()).decode("ascii")
    if trust.get(key_id) != public:
        raise ProvisioningError("Signing key does not match a trusted owner public key")
    signature = base64.urlsafe_b64encode(key.sign(canonical_json(payload))).rstrip(b"=")
    return {"payload": payload, "keyId": key_id, "signature": signature.decode("ascii")}


def verify_policy(envelope: Any, trust: dict[str, str]) -> dict[str, Any]:
    if not isinstance(envelope, dict) or set(envelope) != {"payload", "keyId", "signature"}:
        raise ProvisioningError("Signed policy envelope is invalid")
    payload = validate_payload(envelope["payload"])
    try:
        raw = base64.b64decode(trust[envelope["keyId"]], validate=True)
        encoded = envelope["signature"]
        if not isinstance(encoded, str) or not re.fullmatch(r"[A-Za-z0-9_-]{86}", encoded):
            raise ValueError
        signature = base64.urlsafe_b64decode(encoded + "==")
        Ed25519PublicKey.from_public_bytes(raw).verify(signature, canonical_json(payload))
    except (KeyError, TypeError, ValueError, InvalidSignature) as error:
        raise ProvisioningError("Policy signature could not be verified") from error
    return payload


def write_new(path: Path, content: bytes, *, mode: int = 0o600) -> None:
    no_links(path)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    try:
        with os.fdopen(descriptor, "wb") as target:
            target.write(content)
            target.flush()
            os.fsync(target.fileno())
    except BaseException:
        no_links(path)
        path.unlink()
        raise


def write_bundle(directory: Path, files: dict[str, bytes]) -> None:
    directory.mkdir(mode=0o700)
    created: list[Path] = []
    try:
        for name, content in files.items():
            destination = directory / name
            if not destination.is_relative_to(directory) or ".." in destination.parts:
                raise ProvisioningError("Output escaped its tenant directory")
            if destination.parent != directory and not destination.parent.exists():
                destination.parent.mkdir(mode=0o755 if name.startswith("policy/") else 0o700)
                created.append(destination.parent)
            write_new(destination, content, mode=0o644 if name.startswith("policy/") else 0o600)
            created.append(destination)
    except BaseException:
        for item in reversed(created):
            if item.is_dir():
                item.rmdir()
            else:
                item.unlink()
        directory.rmdir()
        raise


def create_owner_key(owner: str, output_dir: Path, passphrase_env: str) -> Path:
    validate_key_id(owner)
    directory = external_path(output_dir, existing=False)
    password = os.environ.get(passphrase_env, "").encode("utf-8")
    if len(password) < 16:
        raise ProvisioningError("Owner key passphrase environment variable needs at least 16 bytes")
    key = Ed25519PrivateKey.generate()
    private = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.BestAvailableEncryption(password),
    )
    public = base64.b64encode(key.public_key().public_bytes_raw()).decode("ascii")
    write_bundle(
        directory,
        {
            "owner-private.pem": private,
            "owner-public.json": canonical_json({owner: public}) + b"\n",
        },
    )
    return directory


def pinned_image(value: str) -> str:
    if not re.fullmatch(r"[a-z0-9][a-z0-9./:_-]*@sha256:[0-9a-f]{64}", value):
        raise ProvisioningError("Supply an image pinned by its registry sha256 digest")
    return value


def provision(
    *,
    output_root: Path,
    slug: str,
    origin: str,
    company_name: str,
    product_name: str,
    expires_at: str,
    enabled_modules: list[str],
    image: str,
    preview_image: str,
    key_id: str,
    public_keys: Path,
    private_key: Path | None = None,
    passphrase_env: str | None = None,
    signer: Ed25519PrivateKey | None = None,
    storage_quota_bytes: int = DEFAULT_STORAGE_QUOTA_BYTES,
    license_origin: str | None = None,
    now: datetime | None = None,
) -> Path:
    root = external_path(output_root, existing=True)
    validate_slug(slug)
    instant = now or datetime.now(UTC)
    expiry = timestamp(expires_at)
    if expiry <= instant:
        raise ProvisioningError("New organizations need a future subscription expiry")
    trust = trusted_keys(public_keys)
    key = resolve_signer(signer, private_key, passphrase_env)
    tenant_id = uuid4()
    identifier = tenant_id.hex
    payload = {
        "tenantId": str(tenant_id),
        "slug": slug,
        "origin": validate_origin(origin),
        "companyName": validate_name(company_name),
        "productName": validate_name(product_name, limit=100),
        "subscriptionExpiresAt": utc_text(expiry),
        "enabledModules": sorted({"home", *enabled_modules}),
        "storageQuotaBytes": validate_storage_quota(storage_quota_bytes),
        "revision": 1,
        "issuedAt": utc_text(instant),
    }
    if license_origin is not None:
        payload["licenseOrigin"] = validate_origin(license_origin)
        payload["accessSuspended"] = False
    policy = sign_policy(payload, key_id, key, trust)
    database = "workspace_" + identifier
    bucket = "workspace-" + identifier
    project = "workspace-" + identifier
    database_password = secrets.token_urlsafe(48)
    minio_user = "ws" + secrets.token_hex(9)
    minio_password = secrets.token_urlsafe(48)
    redis_password = secrets.token_urlsafe(48)
    environment = {
        "COMPOSE_PROJECT_NAME": project,
        "WORKSPACE_IMAGE": pinned_image(image),
        "WORKSPACE_PREVIEW_IMAGE": pinned_image(preview_image),
        "POSTGRES_DB": database,
        "POSTGRES_USER": database,
        "POSTGRES_PASSWORD": database_password,
        "MINIO_ROOT_USER": minio_user,
        "MINIO_ROOT_PASSWORD": minio_password,
        "REDIS_PASSWORD": redis_password,
        "YUKSALISH_ENVIRONMENT": "production",
        "YUKSALISH_DEPLOYMENT_ID": str(tenant_id),
        "YUKSALISH_SAAS_ENABLED": "true",
        "YUKSALISH_SAAS_TENANT_ID": str(tenant_id),
        "YUKSALISH_SAAS_POLICY_PATH": "/workspace/saas/saas-policy.json",
        "YUKSALISH_SAAS_TRUSTED_PUBLIC_KEYS": canonical_json(trust).decode("utf-8"),
        "YUKSALISH_DATABASE_URL": (
            f"postgresql+asyncpg://{database}:{database_password}@postgres:5432/{database}"
        ),
        "YUKSALISH_AUTH_SIGNING_KEY": secrets.token_urlsafe(64),
        "YUKSALISH_AUTH_ENCRYPTION_KEY": secrets.token_urlsafe(64),
        "YUKSALISH_SEED_DEMO_DATA": "false",
        "YUKSALISH_REDIS_URL": f"redis://:{redis_password}@redis:6379/0",
        "YUKSALISH_S3_ENDPOINT": "minio:9000",
        "YUKSALISH_S3_ACCESS_KEY": minio_user,
        "YUKSALISH_S3_SECRET_KEY": minio_password,
        "YUKSALISH_S3_SECURE": "false",
        "YUKSALISH_S3_BUCKET": bucket,
        "YUKSALISH_CORS_ORIGINS": canonical_json([origin]).decode("utf-8"),
        "YUKSALISH_TELEGRAM_NOTIFICATIONS_MODE": "off",
        "YUKSALISH_AI_REFERENT_MAILING_ENABLED": "false",
        "YUKSALISH_AI_REFERENT_OFFLINE_AUTHORITY_ENABLED": "false",
        "YUKSALISH_EDO_EMPLOYEE_SYNC_ENABLED": "false",
        "YUKSALISH_GMAIL_SENDING_ENABLED": "false",
        "YUKSALISH_ONEC_ENABLED": "false",
    }
    # Explicitly clear private/internal credentials; never derive them from office configuration.
    for name in (
        "MEMBERS_API_URL",
        "MEMBERS_INTEGRATION_KEY",
        "GEMINI_API_KEY",
        "AI_REFERENT_AGENT_TOKEN",
        "HISOBOT_BRIDGE_TOKEN",
        "ONEC_ODATA_URL",
        "ONEC_USERNAME",
        "ONEC_PASSWORD",
        "EDO_API_URL",
        "EDO_SERVICE_CREDENTIAL",
        "EDO_ASSERTION_KEY_BASE64",
        "EDO_DIRECTORY_CREDENTIAL",
        "EDO_DIRECTORY_ASSERTION_KEY_BASE64",
        "TELEGRAM_NOTIFICATIONS_BRIDGE_TOKEN",
        "TELEGRAM_NOTIFICATIONS_WORKSPACE_URL",
        "GMAIL_CLIENT_ID",
        "GMAIL_CLIENT_SECRET",
        "GMAIL_REDIRECT_URI",
        "GMAIL_ENCRYPTION_KEY",
        "ZOOM_ACCOUNT_ID",
        "ZOOM_CLIENT_ID",
        "ZOOM_CLIENT_SECRET",
        "ZOOM_HOST_USER_ID",
    ):
        environment["YUKSALISH_" + name] = ""
    manifest = {
        "schemaVersion": 1,
        "tenantId": str(tenant_id),
        "slug": slug,
        "origin": origin,
        "composeProject": project,
        "database": database,
        "databaseUser": database,
        "bucket": bucket,
        "image": image,
        "previewImage": preview_image,
        "policy": "policy/saas-policy.json",
        "createdAt": utc_text(instant),
    }
    compose = read_bytes(TEMPLATE)
    if license_origin is not None:
        token = secrets.token_urlsafe(32)
        environment["YUKSALISH_SAAS_BOX_TOKEN"] = token
        manifest["boxTokenDigest"] = hashlib.sha256(token.encode()).hexdigest()
        scheduler = b"  scheduler:\n    <<: *python-service\n"
        compose = compose.replace(b"\r\n", b"\n")
        if scheduler not in compose:
            raise ProvisioningError("Unable to configure online licensing for the scheduler")
        compose = compose.replace(scheduler, scheduler + b"    networks: [backend, api-egress]\n")
    env_content = "".join(f"{name}='{value}'\n" for name, value in environment.items())
    audit = {
        "event": "tenant.provisioned",
        "tenantId": str(tenant_id),
        "revision": 1,
        "keyId": key_id,
        "at": utc_text(instant),
        "policySha256": hashlib.sha256(canonical_json(policy)).hexdigest(),
    }
    with owner_operation_lock(
        root / ".tenant-provision.lock", "Another organization is being added"
    ):
        if (root / slug).exists():
            raise PolicyOperationConflict("An organization with this slug already exists")
        directory = external_path(root / slug, existing=False)
        for candidate in root.iterdir():
            if not (candidate / "manifest.json").is_file():
                continue
            existing = read_tenant_policy(candidate, public_keys=public_keys)
            if existing["origin"] == payload["origin"]:
                raise PolicyOperationConflict("An organization with this hostname already exists")
        write_bundle(
            directory,
            {
                "compose.yaml": compose,
                ".env": env_content.encode("utf-8"),
                "policy/saas-policy.json": canonical_json(policy) + b"\n",
                "policy/trusted-public-keys.json": canonical_json(trust) + b"\n",
                "audit.jsonl": canonical_json(audit) + b"\n",
                "manifest.json": canonical_json(manifest) + b"\n",
            },
        )
    return directory


@contextmanager
def owner_operation_lock(lock: Path, conflict_message: str) -> Iterator[None]:
    try:
        write_new(lock, b"Owner operation in progress\n")
    except FileExistsError as error:
        raise PolicyOperationConflict(conflict_message) from error
    try:
        yield
    finally:
        no_links(lock)
        lock.unlink()


def renewal_lock(directory: Path) -> AbstractContextManager[None]:
    return owner_operation_lock(
        directory / ".policy-renew.lock", "Another renewal or configuration change is active"
    )


def append_audit(directory: Path, event: dict[str, Any]) -> None:
    path = directory / "audit.jsonl"
    no_links(path)
    if not path.is_file():
        raise ProvisioningError("Tenant audit journal is missing")
    with path.open("ab") as target:
        target.write(canonical_json(event) + b"\n")
        target.flush()
        os.fsync(target.fileno())


def check_manifest(directory: Path, payload: dict[str, Any]) -> None:
    manifest = read_json(directory / "manifest.json")
    if not isinstance(manifest, dict) or any(
        manifest.get(field) != payload[field] for field in ("tenantId", "slug", "origin")
    ):
        raise ProvisioningError("Policy does not match this tenant manifest")


def check_audit_head(
    directory: Path, payload: dict[str, Any], envelope: dict[str, Any], *, repair: bool = True
) -> None:
    """Reject a replayed old policy and reconcile a replace interrupted before its final audit."""
    try:
        records = [
            json.loads(line)
            for line in read_bytes(
                directory / "audit.jsonl",
                limit=8 * 1024 * 1024,
            ).splitlines()
            if line
        ]
        completed = [
            record
            for record in records
            if record["event"]
            in {
                "tenant.provisioned",
                *POLICY_AUDIT_TRANSITIONS.values(),
            }
        ]
        latest = completed[-1]
        digest = hashlib.sha256(canonical_json(envelope)).hexdigest()
        if latest["tenantId"] != payload["tenantId"]:
            raise ValueError
        if latest["revision"] == payload["revision"] and latest["policySha256"] == digest:
            return
        prepared = records[-1]
        if (
            prepared["event"] in POLICY_AUDIT_TRANSITIONS
            and prepared["tenantId"] == payload["tenantId"]
            and prepared["revision"] == latest["revision"] + 1 == payload["revision"]
            and prepared["previousPolicySha256"] == latest["policySha256"]
            and prepared["policySha256"] == digest
        ):
            if repair:
                append_audit(
                    directory,
                    {
                        **prepared,
                        "event": POLICY_AUDIT_TRANSITIONS[prepared["event"]],
                        "recovered": True,
                    },
                )
            return
    except (KeyError, TypeError, ValueError, IndexError) as error:
        raise ProvisioningError("Tenant audit journal is invalid; inspect it first") from error
    raise ProvisioningError("Policy does not match the latest audited subscription revision")


def load_tenant_bundle(
    directory: Path,
    public_keys: Path | None,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, str]]:
    trust = trusted_keys(directory / "policy" / "trusted-public-keys.json")
    if public_keys is not None and trust != trusted_keys(public_keys):
        raise ProvisioningError("Tenant public keys do not match the configured platform owners")
    envelope = read_json(directory / "policy" / "saas-policy.json")
    payload = verify_policy(envelope, trust)
    check_manifest(directory, payload)
    if public_keys is not None and directory.name != payload["slug"]:
        raise ProvisioningError("Tenant directory does not match its signed slug")
    return envelope, payload, trust


def read_tenant_policy(tenant_dir: Path, *, public_keys: Path | None = None) -> dict[str, Any]:
    directory = external_path(tenant_dir, existing=True)
    envelope, payload, _ = load_tenant_bundle(directory, public_keys)
    check_audit_head(directory, payload, envelope, repair=False)
    return {"storageQuotaBytes": DEFAULT_STORAGE_QUOTA_BYTES, **payload}


def check_expected_revision(payload: dict[str, Any], expected_revision: int | None) -> None:
    if expected_revision is not None:
        if type(expected_revision) is not int or expected_revision < 1:
            raise ProvisioningError("Expected revision must be a positive integer")
        if expected_revision != payload["revision"]:
            raise PolicyRevisionConflict("Organization settings changed. Reload and try again")


def publish_policy(
    directory: Path,
    previous: dict[str, Any],
    updated: dict[str, Any],
    trust: dict[str, str],
    key_id: str,
    signer: Ed25519PrivateKey,
    prepared_event: str,
) -> dict[str, Any]:
    completed_event = POLICY_AUDIT_TRANSITIONS[prepared_event]
    envelope = sign_policy(updated, key_id, signer, trust)
    event = {
        "tenantId": updated["tenantId"],
        "keyId": key_id,
        "at": updated["issuedAt"],
        "revision": updated["revision"],
        "previousPolicySha256": hashlib.sha256(canonical_json(previous)).hexdigest(),
        "policySha256": hashlib.sha256(canonical_json(envelope)).hexdigest(),
        "subscriptionExpiresAt": updated["subscriptionExpiresAt"],
    }
    if prepared_event == "modules.configuration_prepared":
        event["enabledModules"] = updated["enabledModules"]
        event["storageQuotaBytes"] = updated.get("storageQuotaBytes", DEFAULT_STORAGE_QUOTA_BYTES)
    path = directory / "policy" / "saas-policy.json"
    temporary = path.parent / (".policy-" + secrets.token_hex(12) + ".tmp")
    try:
        write_new(temporary, canonical_json(envelope) + b"\n", mode=0o644)
        # Both operations share one lock and durable intent/atomic replace protocol.
        append_audit(directory, {**event, "event": prepared_event})
        no_links(path)
        os.replace(temporary, path)
        append_audit(directory, {**event, "event": completed_event})
    finally:
        if temporary.exists():
            no_links(temporary)
            temporary.unlink()
    return updated


def renew(
    *,
    tenant_dir: Path,
    expires_at: str | None = None,
    period: str | None = None,
    key_id: str,
    private_key: Path | None = None,
    passphrase_env: str | None = None,
    signer: Ed25519PrivateKey | None = None,
    expected_revision: int | None = None,
    public_keys: Path | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    directory = external_path(tenant_dir, existing=True)
    with renewal_lock(directory):
        previous, payload, trust = load_tenant_bundle(directory, public_keys)
        check_expected_revision(payload, expected_revision)
        key = resolve_signer(signer, private_key, passphrase_env)
        check_audit_head(directory, payload, previous)
        instant = now or datetime.now(UTC)
        if (expires_at is None) == (period is None):
            raise ProvisioningError("Choose exactly one expiry timestamp or month/year period")
        expiry = (
            timestamp(expires_at)
            if expires_at is not None
            else period_expiry(
                max(instant, timestamp(payload["subscriptionExpiresAt"])),
                period or "",
            )
        )
        if expiry <= max(instant, timestamp(payload["subscriptionExpiresAt"])):
            raise ProvisioningError("Renewal expiry must advance and remain in the future")
        updated = {
            **payload,
            "subscriptionExpiresAt": utc_text(expiry),
            "issuedAt": utc_text(instant),
            "revision": payload["revision"] + 1,
        }
        return publish_policy(
            directory,
            previous,
            updated,
            trust,
            key_id,
            key,
            "subscription.renewal_prepared",
        )


def configure(
    *,
    tenant_dir: Path,
    enabled_modules: list[str] | None = None,
    add_modules: list[str] | None = None,
    remove_modules: list[str] | None = None,
    storage_quota_bytes: int | None = None,
    access_suspended: bool | None = None,
    key_id: str,
    private_key: Path | None = None,
    passphrase_env: str | None = None,
    signer: Ed25519PrivateKey | None = None,
    expected_revision: int | None = None,
    public_keys: Path | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    additions, removals = set(add_modules or []), set(remove_modules or [])
    if enabled_modules is not None and (additions or removals):
        raise ProvisioningError("Choose a replacement module list or add/remove operations")
    if storage_quota_bytes is not None:
        validate_storage_quota(storage_quota_bytes)
    if (enabled_modules is None and not (additions or removals)
            and storage_quota_bytes is None and access_suspended is None):
        raise ProvisioningError("Choose an organization setting to change")
    requested = set(enabled_modules or []) | additions | removals
    if not requested <= PUBLIC_MODULES:
        raise ProvisioningError("Only public module keys can be configured")
    if "home" in removals:
        raise ProvisioningError("The home module cannot be disabled")
    if additions & removals:
        raise ProvisioningError("A module cannot be both added and removed")
    directory = external_path(tenant_dir, existing=True)
    with renewal_lock(directory):
        previous, payload, trust = load_tenant_bundle(directory, public_keys)
        check_expected_revision(payload, expected_revision)
        key = resolve_signer(signer, private_key, passphrase_env)
        check_audit_head(directory, payload, previous)
        modules = (
            {"home", *enabled_modules}
            if enabled_modules is not None
            else ((set(payload["enabledModules"]) | additions) - removals)
        )
        quota_changed = storage_quota_bytes is not None and storage_quota_bytes != payload.get(
            "storageQuotaBytes", DEFAULT_STORAGE_QUOTA_BYTES
        )
        if access_suspended is not None and not payload.get("licenseOrigin"):
            raise ProvisioningError("Remote access control requires an online box license")
        access_changed = access_suspended is not None and access_suspended != payload.get(
            "accessSuspended", False,
        )
        if modules == set(payload["enabledModules"]) and not quota_changed and not access_changed:
            raise ProvisioningError("Organization settings are unchanged")
        updated = {
            **payload,
            "enabledModules": sorted(modules),
            "revision": payload["revision"] + 1,
            "issuedAt": utc_text(now or datetime.now(UTC)),
        }
        if quota_changed:
            updated["storageQuotaBytes"] = storage_quota_bytes
        if access_changed:
            updated["accessSuspended"] = access_suspended
        return publish_policy(
            directory,
            previous,
            updated,
            trust,
            key_id,
            key,
            "modules.configuration_prepared",
        )


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(description=__doc__)
    commands = result.add_subparsers(dest="command", required=True)
    owner = commands.add_parser("owner-key", help="Explicitly generate one encrypted owner key")
    owner.add_argument("--owner", required=True)
    owner.add_argument("--output-dir", type=Path, required=True)
    owner.add_argument("--passphrase-env", required=True)
    create = commands.add_parser("provision", help="Generate one isolated, offline tenant bundle")
    create.add_argument("--output-root", type=Path, required=True)
    for name in (
        "slug",
        "origin",
        "company-name",
        "product-name",
        "expires-at",
        "image",
        "preview-image",
    ):
        create.add_argument("--" + name, required=True)
    module_selection = create.add_mutually_exclusive_group()
    module_selection.add_argument("--profile", choices=PROVISION_PROFILES)
    module_selection.add_argument(
        "--enabled-module", dest="enabled_modules", action="append", default=[]
    )
    create.add_argument("--trusted-keys", dest="public_keys", type=Path, required=True)
    create.add_argument("--storage-quota-bytes", type=int, default=DEFAULT_STORAGE_QUOTA_BYTES)
    create.add_argument("--license-origin", help="Public HTTPS activation origin for Spacy")
    preview = commands.add_parser("profile", help="Show the modules in a provisioning profile")
    preview.add_argument("name", choices=PROVISION_PROFILES)
    extend = commands.add_parser("renew", help="Atomically advance one signed subscription")
    extend.add_argument("--tenant-dir", type=Path, required=True)
    renewal_period = extend.add_mutually_exclusive_group(required=True)
    renewal_period.add_argument("--expires-at")
    renewal_period.add_argument("--period", choices=("month", "year"))
    change = commands.add_parser(
        "configure", help="Sign changes to public modules or storage quota"
    )
    change.add_argument("--tenant-dir", type=Path, required=True)
    change.add_argument("--enabled-module", dest="enabled_modules", action="append")
    change.add_argument("--add-module", dest="add_modules", action="append")
    change.add_argument("--remove-module", dest="remove_modules", action="append")
    change.add_argument("--storage-quota-bytes", type=int)
    access = change.add_mutually_exclusive_group()
    access.add_argument(
        "--suspend-access", dest="access_suspended", action="store_true", default=None,
    )
    access.add_argument("--resume-access", dest="access_suspended", action="store_false")
    for command in (create, extend, change):
        command.add_argument("--key-id", required=True)
        command.add_argument("--private-key", type=Path, required=True)
        command.add_argument("--passphrase-env", required=True)
    verify = commands.add_parser("verify", help="Verify policy signature without exposing contents")
    verify.add_argument("--tenant-dir", type=Path, required=True)
    return result


def main(argv: list[str] | None = None) -> int:
    arguments = vars(parser().parse_args(argv))
    command = arguments.pop("command")
    try:
        if command == "owner-key":
            directory = create_owner_key(**arguments)
            print(f"Encrypted owner key and public key created in {directory}")
        elif command == "provision":
            profile = arguments.pop("profile")
            if profile is not None:
                arguments["enabled_modules"] = list(PROVISION_PROFILES[profile])
            directory = provision(**arguments)
            print(f"Tenant bundle created in {directory}; no services were started")
        elif command == "profile":
            name = arguments["name"]
            print(json.dumps({"name": name, "enabledModules": PROVISION_PROFILES[name]}, indent=2))
        elif command == "renew":
            payload = renew(**arguments)
            print(f"Subscription revision {payload['revision']} signed for {payload['tenantId']}")
        elif command == "configure":
            payload = configure(**arguments)
            print(f"Configuration revision {payload['revision']} signed for {payload['tenantId']}")
        else:
            directory = external_path(arguments["tenant_dir"], existing=True)
            payload = verify_policy(
                read_json(directory / "policy" / "saas-policy.json"),
                trusted_keys(directory / "policy" / "trusted-public-keys.json"),
            )
            check_manifest(directory, payload)
            print(f"Signature valid for {payload['tenantId']}, revision {payload['revision']}")
    except (ProvisioningError, OSError) as error:
        message = str(error) if isinstance(error, ProvisioningError) else "Filesystem error"
        print(f"Error: {message}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
