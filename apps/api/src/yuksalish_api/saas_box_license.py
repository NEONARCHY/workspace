"""Online admission for a Spacy box. Each admitted operation has a fresh authority reply."""

import asyncio
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime

import httpx

from .saas_policy import (
    MAX_POLICY_BYTES,
    TenantPolicy,
    TenantPolicyError,
    load_tenant_policy,
    verified_box_policy,
)
from .saas_policy import verify_policy as verify_signed_policy
from .settings import Settings

RECHECK_SECONDS = 5
REQUEST_SECONDS = 3


class BoxLicenseUnavailable(TenantPolicyError):
    """The owner authority did not confirm this installation."""


class BoxAccessSuspended(TenantPolicyError):
    """The owner has disabled this installation."""


class BoxLicenseClient:
    def __init__(
        self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self.http = httpx.AsyncClient(
            transport=transport,
            trust_env=False,
            follow_redirects=False,
            timeout=REQUEST_SECONDS,
        )

    async def aclose(self) -> None:
        await self.http.aclose()

    async def authorize(self, local: TenantPolicy) -> TenantPolicy:
        token = self.settings.saas_box_token.get_secret_value()
        if not local.license_origin or not token:
            raise BoxLicenseUnavailable("Missing box licensing configuration")
        try:
            async with asyncio.timeout(REQUEST_SECONDS), self.http.stream(
                "GET",
                f"{local.license_origin}/v1/licenses/{local.slug}",
                headers={"Authorization": f"Bearer {token}", "Cache-Control": "no-store"},
                params={"check": secrets.token_urlsafe(16)},
            ) as response:
                if response.status_code != 200:
                    raise BoxLicenseUnavailable("Box verification rejected")
                authority_time = datetime.fromisoformat(
                    response.headers.get("X-Spacy-License-Time", ""),
                )
                if authority_time.utcoffset() is None:
                    raise BoxLicenseUnavailable("Missing time from box license authority")
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > MAX_POLICY_BYTES:
                        raise BoxLicenseUnavailable("Box policy too large")
                    data.extend(chunk)
            verified = verify_signed_policy(
                bytes(data), self.settings.saas_trusted_public_keys, local.tenant_id,
            )
        except (TimeoutError, httpx.HTTPError, ValueError) as error:
            raise BoxLicenseUnavailable("Box verification failed") from error
        if (verified.origin != local.origin or verified.slug != local.slug
                or verified.license_origin != local.license_origin
                or verified.revision < local.revision):
            raise BoxLicenseUnavailable("Box policy does not match this installation")
        if verified.access_suspended:
            raise BoxAccessSuspended("Box access suspended")
        verified.use_authority_time(authority_time)
        return verified

@asynccontextmanager
async def box_background_admission(client: BoxLicenseClient | None) -> AsyncIterator[bool]:
    """Admit one scheduler tick and carry its verified policy into transactions."""
    current = None
    if client is not None:
        try:
            local = load_tenant_policy(client.settings)
            if local is None:
                raise BoxLicenseUnavailable("Missing local box policy")
            current = await client.authorize(local)
        except TenantPolicyError:
            yield False
            return
    with verified_box_policy(current):
        yield True
