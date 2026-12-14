"""Persisted SDK OAuth provider: opaque tokens, PKCE, explicit consent, no business writes."""

import hashlib
import hmac
import re
import secrets
from contextvars import ContextVar
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode
from uuid import UUID, uuid4

from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    AuthorizeError,
    RefreshToken,
    RegistrationError,
    TokenError,
)
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from pydantic import AnyUrl
from sqlalchemy import insert, select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from ..access_control import module_permissions_for_user
from ..auth import AuthenticatedUser, load_authenticated_user
from ..tables import audit_events
from .config import ConnectorSettings
from .contracts import ALL_SCOPES
from .tables import codes, grants, requests, tokens

TOKEN_RESOURCE: ContextVar[str | None] = ContextVar("connector_token_resource", default=None)


class ReadToken(AccessToken):
    grant_id: UUID


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


async def audit(c: AsyncConnection, actor: UUID, target: UUID, action: str) -> None:
    await c.execute(
        insert(audit_events).values(
            id=uuid4(),
            actor_user_id=actor,
            action=f"connector.{action}",
            target_type="connector_grant",
            target_id=target,
            details={"source": "external_connector"},
            created_at=datetime.now(UTC),
        )
    )


class Provider:
    def __init__(self, engine: AsyncEngine, settings: ConnectorSettings) -> None:
        self.engine, self.settings = engine, settings

    async def actor(self, c: AsyncConnection, user_id: UUID) -> AuthenticatedUser | None:
        if not self.settings.connector_enabled or (
            self.settings.connector_access_policy != "all_users"
            and user_id not in self.settings.allowed_users
        ):
            return None
        user = await load_authenticated_user(c, user_id)
        if user is None or not (await module_permissions_for_user(c, user))["assistant"]["view"]:
            return None
        return user

    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        dynamic = False
        if self.settings.secure_cookies and re.fullmatch(
            r"claude\.[A-Za-z0-9_-]{32}\.[a-f0-9]{64}", client_id
        ):
            _, nonce, signature = client_id.split(".")
            dynamic = hmac.compare_digest(signature, self.client_signature(nonce))
        static = client_id == self.settings.connector_client_id and (
            not self.settings.secure_cookies
            or bool(self.settings.connector_client_secret.get_secret_value())
        )
        if not dynamic and not static:
            return None
        return OAuthClientInformationFull(
            client_id=client_id,
            client_name="Claude · Yuksalish Workspace",
            client_secret=(
                None
                if dynamic
                else self.settings.connector_client_secret.get_secret_value() or None
            ),
            redirect_uris=[AnyUrl(self.settings.connector_redirect_uri)],
            # Protocol value for a public PKCE client, not a hardcoded password.
            token_endpoint_auth_method=(
                "none" if dynamic or not self.settings.secure_cookies else "client_secret_post"
            ),
            grant_types=["authorization_code", "refresh_token"],
            response_types=["code"],
            scope=" ".join(sorted(ALL_SCOPES)),
        )

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        if (
            not self.settings.connector_enabled
            or not self.settings.connector_dynamic_registration
            or not self.settings.secure_cookies
            or [str(uri) for uri in (client_info.redirect_uris or [])]
            != [self.settings.connector_redirect_uri]
            # OAuth public-client method, not a password.
            or client_info.token_endpoint_auth_method != "none"  # nosec B105
            or set(client_info.grant_types) != {"authorization_code", "refresh_token"}
            or client_info.response_types != ["code"]
        ):
            raise RegistrationError(
                "invalid_client_metadata", "Only the fixed Claude PKCE callback is supported"
            )
        # Public client IDs are signed registration receipts, not bearer credentials.
        # All metadata is fixed, so no unbounded client registry or metadata fetch is needed.
        nonce = secrets.token_urlsafe(24)
        client_info.client_id = f"claude.{nonce}.{self.client_signature(nonce)}"
        client_info.client_secret = None
        client_info.client_secret_expires_at = None
        client_info.client_name = "Claude · Yuksalish Workspace"
        client_info.scope = " ".join(sorted(ALL_SCOPES))
        client_info.client_uri = None
        client_info.logo_uri = None
        client_info.contacts = None
        client_info.tos_uri = None
        client_info.policy_uri = None
        client_info.jwks_uri = None
        client_info.jwks = None
        client_info.software_id = None
        client_info.software_version = None

    def client_signature(self, nonce: str) -> str:
        # Domain separation from cursor signatures, including the exact deployment origin.
        payload = f"claude-registration:v1:{self.settings.connector_issuer}:{nonce}"
        return hmac.new(
            self.settings.connector_cursor_key.get_secret_value().encode(),
            payload.encode(),
            hashlib.sha256,
        ).hexdigest()

    async def authorize(
        self, client: OAuthClientInformationFull, params: AuthorizationParams
    ) -> str:
        scopes = params.scopes or []
        if not scopes or not set(scopes) <= ALL_SCOPES:
            raise AuthorizeError("invalid_scope", "Explicit read scopes are required")
        if (
            not self.settings.connector_enabled
            or str(params.redirect_uri) != self.settings.connector_redirect_uri
            or params.resource
            not in {self.settings.resource("mcp"), self.settings.resource("rest")}
            or not re.fullmatch(r"[A-Za-z0-9_-]{43}", params.code_challenge)
        ):
            raise AuthorizeError("invalid_request", "Invalid resource, redirect or PKCE")
        request_id = uuid4()
        async with self.engine.begin() as c:
            await c.execute(
                insert(requests).values(
                    id=request_id,
                    client_id=client.client_id,
                    params=params.model_dump(mode="json"),
                    expires_at=datetime.now(UTC) + timedelta(minutes=10),
                )
            )
        return f"{self.settings.connector_issuer}/connector/consent/{request_id}"

    async def consent(
        self,
        c: AsyncConnection,
        request_id: UUID,
        user: AuthenticatedUser,
        approved: list[str],
    ) -> str:
        row = (
            (
                await c.execute(
                    select(requests)
                    .where(
                        requests.c.id == request_id,
                    )
                    .with_for_update()
                )
            )
            .mappings()
            .first()
        )
        now = datetime.now(UTC)
        if row is None or row["consumed_at"] or row["expires_at"] <= now:
            raise ValueError("Authorization request expired or already used")
        params = AuthorizationParams.model_validate(row["params"])
        scopes = sorted(set(approved))
        if (
            not scopes
            or not set(scopes) <= set(params.scopes or [])
            or not set(scopes) <= ALL_SCOPES
            or not set(scopes) - {"offline_access"}
            or await self.actor(c, user.id) is None
        ):
            raise ValueError("Consent does not permit requested read access")
        grant_id, code = uuid4(), secrets.token_urlsafe(40)
        await c.execute(
            insert(grants).values(
                id=grant_id,
                user_id=user.id,
                client_id=row["client_id"],
                resource=params.resource,
                scopes=scopes,
                created_at=now,
                expires_at=now + timedelta(days=30),
            )
        )
        params.scopes = scopes
        await c.execute(
            insert(codes).values(
                hash=digest(code),
                grant_id=grant_id,
                params=params.model_dump(mode="json"),
                expires_at=now + timedelta(seconds=60),
            )
        )
        await c.execute(update(requests).where(requests.c.id == request_id).values(consumed_at=now))
        await audit(c, user.id, grant_id, "consented")
        query = {"code": code, "iss": self.settings.oauth_issuer}
        if params.state is not None:
            query["state"] = params.state
        return str(params.redirect_uri) + "?" + urlencode(query)

    async def load_authorization_code(
        self,
        client: OAuthClientInformationFull,
        authorization_code: str,
    ) -> AuthorizationCode | None:
        async with self.engine.connect() as c:
            row = (
                (
                    await c.execute(
                        select(codes, grants.c.client_id, grants.c.resource, grants.c.user_id)
                        .join(grants)
                        .where(
                            codes.c.hash == digest(authorization_code),
                            codes.c.consumed_at.is_(None),
                            grants.c.client_id == client.client_id,
                            grants.c.revoked_at.is_(None),
                        )
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                return None
            params = AuthorizationParams.model_validate(row["params"])
            return AuthorizationCode(
                code=authorization_code,
                scopes=params.scopes or [],
                expires_at=row["expires_at"].timestamp(),
                client_id=str(client.client_id),
                code_challenge=params.code_challenge,
                redirect_uri=params.redirect_uri,
                redirect_uri_provided_explicitly=params.redirect_uri_provided_explicitly,
                resource=row["resource"],
                subject=str(row["user_id"]),
            )

    async def issue_tokens(
        self,
        c: AsyncConnection,
        grant: RowMapping,
        scopes: list[str],
    ) -> OAuthToken:
        now = datetime.now(UTC)
        access = secrets.token_urlsafe(48)
        access_expiry = min(now + timedelta(minutes=10), grant["expires_at"])
        await c.execute(
            insert(tokens).values(
                hash=digest(access),
                grant_id=grant["id"],
                kind="access",
                scopes=scopes,
                expires_at=access_expiry,
            )
        )
        refresh = None
        if "offline_access" in scopes:
            refresh = secrets.token_urlsafe(48)
            await c.execute(
                insert(tokens).values(
                    hash=digest(refresh),
                    grant_id=grant["id"],
                    kind="refresh",
                    scopes=scopes,
                    expires_at=grant["expires_at"],
                )
            )
        return OAuthToken(
            access_token=access,
            # OAuth wire discriminator, not a hardcoded credential.
            token_type="Bearer",  # nosec B106
            expires_in=max(1, int((access_expiry - now).total_seconds())),
            scope=" ".join(scopes),
            refresh_token=refresh,
        )

    async def valid_grant(self, c: AsyncConnection, grant: RowMapping | None) -> bool:
        return bool(
            grant is not None
            and grant["revoked_at"] is None
            and grant["expires_at"] > datetime.now(UTC)
            and await self.actor(c, grant["user_id"]) is not None
        )

    async def exchange_authorization_code(
        self,
        client: OAuthClientInformationFull,
        authorization_code: AuthorizationCode,
    ) -> OAuthToken:
        result = None
        async with self.engine.begin() as c:
            row = (
                (
                    await c.execute(
                        select(codes)
                        .where(
                            codes.c.hash == digest(authorization_code.code),
                        )
                        .with_for_update()
                    )
                )
                .mappings()
                .first()
            )
            grant = (
                (
                    await c.execute(
                        select(grants)
                        .where(
                            grants.c.id == row["grant_id"],
                        )
                        .with_for_update()
                    )
                )
                .mappings()
                .first()
                if row
                else None
            )
            if (
                row is not None
                and not row["consumed_at"]
                and row["expires_at"] > datetime.now(UTC)
                and grant is not None
                and await self.valid_grant(c, grant)
                and grant["client_id"] == client.client_id
                and grant["resource"] == TOKEN_RESOURCE.get()
            ):
                await c.execute(
                    update(codes)
                    .where(codes.c.hash == row["hash"])
                    .values(consumed_at=datetime.now(UTC))
                )
                result = await self.issue_tokens(c, grant, authorization_code.scopes)
        # SDK errors are frozen dataclasses; contextlib cannot attach their traceback.
        if result is None:
            raise TokenError("invalid_grant", "Invalid authorization grant")
        return result

    async def load_refresh_token(
        self,
        client: OAuthClientInformationFull,
        refresh_token: str,
    ) -> RefreshToken | None:
        async with self.engine.connect() as c:
            row = (
                (
                    await c.execute(
                        select(tokens, grants.c.client_id, grants.c.resource, grants.c.user_id)
                        .join(grants)
                        .where(
                            tokens.c.hash == digest(refresh_token),
                            tokens.c.kind == "refresh",
                            grants.c.client_id == client.client_id,
                        )
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                return None
            return RefreshToken(
                token=refresh_token,
                client_id=str(client.client_id),
                scopes=row["scopes"],
                expires_at=int(row["expires_at"].timestamp()),
                resource=row["resource"],
                subject=str(row["user_id"]),
            )

    async def exchange_refresh_token(
        self,
        client: OAuthClientInformationFull,
        refresh_token: RefreshToken,
        scopes: list[str],
    ) -> OAuthToken:
        result = None
        async with self.engine.begin() as c:
            row = (
                (
                    await c.execute(
                        select(tokens)
                        .where(
                            tokens.c.hash == digest(refresh_token.token),
                            tokens.c.kind == "refresh",
                        )
                        .with_for_update()
                    )
                )
                .mappings()
                .first()
            )
            grant = (
                (
                    await c.execute(
                        select(grants)
                        .where(
                            grants.c.id == row["grant_id"],
                        )
                        .with_for_update()
                    )
                )
                .mappings()
                .first()
                if row
                else None
            )
            if (
                row
                and grant
                and await self.valid_grant(c, grant)
                and row["expires_at"] > datetime.now(UTC)
                and grant["client_id"] == client.client_id
                and grant["resource"] == TOKEN_RESOURCE.get()
                and set(scopes) <= set(row["scopes"])
            ):
                if row["consumed_at"]:
                    await c.execute(
                        update(grants)
                        .where(grants.c.id == grant["id"])
                        .values(revoked_at=datetime.now(UTC))
                    )
                    await audit(c, grant["user_id"], grant["id"], "refresh_reuse_revoked")
                else:
                    await c.execute(
                        update(tokens)
                        .where(tokens.c.hash == row["hash"])
                        .values(consumed_at=datetime.now(UTC))
                    )
                    result = await self.issue_tokens(c, grant, scopes)
        # Revocation above must COMMIT, not roll back because of an exception.
        if result is None:
            raise TokenError("invalid_grant", "Invalid refresh grant")
        return result

    async def load_access_token(self, token: str) -> ReadToken | None:
        async with self.engine.connect() as c:
            row = (
                (
                    await c.execute(
                        select(tokens).where(
                            tokens.c.hash == digest(token),
                            tokens.c.kind == "access",
                            tokens.c.expires_at > datetime.now(UTC),
                        )
                    )
                )
                .mappings()
                .first()
            )
            grant = (
                (
                    await c.execute(
                        select(grants).where(
                            grants.c.id == row["grant_id"],
                        )
                    )
                )
                .mappings()
                .first()
                if row
                else None
            )
            if row is None or grant is None or not await self.valid_grant(c, grant):
                return None
            return ReadToken(
                token=token,
                client_id=grant["client_id"],
                scopes=row["scopes"],
                expires_at=int(row["expires_at"].timestamp()),
                resource=grant["resource"],
                subject=str(grant["user_id"]),
                grant_id=grant["id"],
                claims={"grant_id": str(grant["id"])},
            )

    async def revoke_token(self, token: AccessToken | RefreshToken) -> None:
        async with self.engine.begin() as c:
            row = (
                await c.execute(
                    select(tokens.c.grant_id).where(
                        tokens.c.hash == digest(token.token),
                    )
                )
            ).first()
            if row:
                grant = (
                    (
                        await c.execute(
                            select(grants)
                            .where(
                                grants.c.id == row.grant_id,
                            )
                            .with_for_update()
                        )
                    )
                    .mappings()
                    .one()
                )
                if grant["revoked_at"] is None:
                    await c.execute(
                        update(grants)
                        .where(grants.c.id == grant["id"])
                        .values(revoked_at=datetime.now(UTC))
                    )
                    await audit(c, grant["user_id"], grant["id"], "revoked")
