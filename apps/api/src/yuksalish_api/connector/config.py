import re
from typing import ClassVar, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import SecretStr
from pydantic_settings import SettingsConfigDict
from sqlalchemy.engine import make_url

from ..settings import Settings


class ConnectorSettings(Settings):
    """Explicit opt-in service settings; never implicitly load an office .env."""

    model_config: ClassVar[SettingsConfigDict] = {**Settings.model_config, "env_file": None}
    connector_enabled: bool = False
    connector_issuer: str = ""
    connector_client_id: str = "yuksalish-claude"
    connector_client_secret: SecretStr = SecretStr("")
    connector_redirect_uri: str = "https://claude.ai/api/mcp/auth_callback"
    connector_allowed_users: tuple[UUID, ...] = ()
    connector_access_policy: Literal["selected_users", "all_users"] = "selected_users"
    connector_dynamic_registration: bool = True
    connector_cursor_key: SecretStr = SecretStr("")

    @property
    def allowed_users(self) -> tuple[UUID, ...]:
        return self.connector_allowed_users

    @property
    def secure_cookies(self) -> bool:
        return urlsplit(self.connector_issuer).scheme == "https"

    @property
    def oauth_issuer(self) -> str:
        # The SDK's AnyHttpUrl serializes a root issuer with a trailing slash.
        return self.connector_issuer + "/"

    def check_configuration(self) -> None:
        issuer = urlsplit(self.connector_issuer)
        database = make_url(self.database_url)
        secrets = (
            self.connector_cursor_key.get_secret_value(),
            self.auth_signing_key.get_secret_value(),
            self.auth_encryption_key.get_secret_value(),
        )
        if (
            self.environment not in {"test", "staging", "production"}
            or database.drivername != "postgresql+asyncpg"
            or issuer.scheme != "https"
            or not issuer.hostname
            or issuer.hostname in {"localhost", "127.0.0.1", "::1"}
            or issuer.path
            or issuer.query
            or issuer.fragment
            or issuer.username
            or issuer.password
            or issuer.port not in {None, 443}
            or not re.fullmatch(r"[A-Za-z0-9._-]{1,120}", self.connector_client_id)
            or self.connector_redirect_uri != "https://claude.ai/api/mcp/auth_callback"
            or (self.connector_access_policy == "selected_users" and not self.allowed_users)
            or any(len(secret) < 32 or secret.startswith("replace-with-") for secret in secrets)
            or (
                not self.connector_dynamic_registration
                and len(self.connector_client_secret.get_secret_value()) < 32
            )
            or (
                bool(self.connector_client_secret.get_secret_value())
                and (
                    len(self.connector_client_secret.get_secret_value()) < 32
                    or self.connector_client_secret.get_secret_value().startswith("replace-with-")
                )
            )
        ):
            raise ValueError(
                "Connector requires HTTPS, secure keys and an explicit user access policy"
            )

    def resource(self, kind: str) -> str:
        return self.connector_issuer + ("/mcp" if kind == "mcp" else "/api/v1/assistant")

    def metadata_url(self, kind: str) -> str:
        return (
            self.connector_issuer
            + "/.well-known/oauth-protected-resource"
            + ("/mcp" if kind == "mcp" else "/api/v1/assistant")
        )


class PilotSettings(ConnectorSettings):
    """Never reads the office .env. A production database or external bind is rejected."""

    model_config: ClassVar[SettingsConfigDict] = {**Settings.model_config, "env_file": None}
    connector_enabled: bool = False
    connector_issuer: str = "http://127.0.0.1:5191"
    connector_client_id: str = "workspace-test-inspector"
    connector_redirect_uri: str = "http://127.0.0.1:5192/callback"
    connector_pilot_users: tuple[UUID, ...] = ()
    connector_cursor_key: SecretStr = SecretStr("")
    connector_dynamic_registration: bool = False

    @property
    def allowed_users(self) -> tuple[UUID, ...]:
        return self.connector_pilot_users

    def check_configuration(self) -> None:
        self.check_isolation()

    def check_isolation(self) -> None:
        database = make_url(self.database_url)
        issuer, redirect = urlsplit(self.connector_issuer), urlsplit(self.connector_redirect_uri)
        if (
            self.environment != "test"
            or database.host not in {"127.0.0.1", "localhost", "::1"}
            or not (database.database or "").startswith("yuksalish_test_connector")
            or issuer.scheme != "http"
            or issuer.hostname != "127.0.0.1"
            or issuer.path
            or issuer.query
            or issuer.fragment
            or issuer.username
            or not issuer.port
            or redirect.scheme != "http"
            or redirect.hostname != "127.0.0.1"
            or redirect.path != "/callback"
            or redirect.query
            or redirect.fragment
            or redirect.username
            or not redirect.port
            or not self.connector_pilot_users
            or self.connector_access_policy != "selected_users"
            or len(self.connector_cursor_key.get_secret_value()) < 32
        ):
            raise ValueError("Connector pilot requires isolated test DB, loopback and pilot users")
