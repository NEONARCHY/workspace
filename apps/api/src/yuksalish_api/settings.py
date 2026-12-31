import re
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration loaded only from the environment or a local .env file."""

    model_config = SettingsConfigDict(
        env_prefix="YUKSALISH_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: Literal["development", "test", "staging", "production"] = "development"
    deployment_id: UUID | None = None
    # Existing office installations remain standalone unless explicitly provisioned.
    saas_enabled: bool = False
    saas_tenant_id: UUID | None = None
    saas_policy_path: Path | None = None
    saas_box_token: SecretStr = SecretStr("")
    saas_trusted_public_keys: dict[str, str] = Field(default_factory=dict)
    owner_console_origin: str = ""
    owner_console_user_ids: frozenset[UUID] = Field(default_factory=frozenset)
    chairman_task_proposer_ids: list[UUID] = Field(default_factory=list)
    chairman_memo_requester_ids: list[UUID] = Field(default_factory=list)
    telegram_notifications_mode: Literal["off", "preview", "live"] = "off"
    telegram_notifications_bridge_token: SecretStr = SecretStr("")
    telegram_notifications_workspace_url: str = ""
    api_prefix: str = "/api/v1"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    database_url: str = "postgresql+asyncpg://yuksalish:local@127.0.0.1:5432/yuksalish"
    auth_signing_key: SecretStr = SecretStr("development-only-change-me")
    auth_encryption_key: SecretStr = SecretStr("development-encryption-change-me")
    access_token_ttl_seconds: int = 15 * 60
    refresh_token_ttl_days: int = 30
    invitation_ttl_hours: int = 48
    password_reset_ttl_hours: int = 2
    login_max_failures: int = 5
    login_lock_seconds: int = 15 * 60
    demo_password: SecretStr | None = None
    seed_demo_data: bool = False
    redis_url: str = "redis://127.0.0.1:6379/0"
    s3_endpoint: str = "127.0.0.1:9000"
    s3_access_key: str = "local"
    s3_secret_key: SecretStr = SecretStr("local-only")
    s3_secure: bool = False
    s3_bucket: str = "workspace-files"
    members_api_url: str = ""
    members_integration_key: SecretStr = SecretStr("")
    members_cache_seconds: int = 300
    ai_referent_agent_token: SecretStr = SecretStr("")
    ai_referent_offline_authority_enabled: bool = False
    ai_referent_mailing_enabled: bool = True
    gemini_api_key: SecretStr = SecretStr("")
    hr_identity_ocr_executable: Path = Path("/usr/bin/tesseract")
    office_preview_socket: str = ""
    hisobot_bridge_token: SecretStr = SecretStr("")
    edo_api_url: str = ""
    edo_service_credential: SecretStr = SecretStr("")
    edo_assertion_key_base64: SecretStr = SecretStr("")
    edo_workspace_id: str = "yuksalish-workspace"
    edo_legacy_timezone: str = ""
    edo_ca_bundle: Path | None = None
    edo_employee_sync_enabled: bool = False
    edo_directory_credential: SecretStr = SecretStr("")
    edo_directory_assertion_key_base64: SecretStr = SecretStr("")
    # Read-only 1C OData. Receipts before the start date are not counted.
    onec_enabled: bool = False
    onec_odata_url: str = ""
    onec_username: str = ""
    onec_password: SecretStr = SecretStr("")
    onec_ca_bundle: Path | None = None
    onec_start_date: date | None = None
    onec_sync_seconds: int = Field(default=60, ge=15, le=3600)
    onec_receipt_entities: list[str] = Field(
        default_factory=lambda: ["Document_ПоступлениеНаРасчетныйСчет"],
    )
    # 1C configurations name these differently; override only the changed keys.
    onec_field_overrides: dict[
        Literal["amount", "currency", "counterparty", "contract", "details", "purpose"], str
    ] = Field(default_factory=dict)
    ai_referent_journal_max_bytes: int = 25 * 1024 * 1024
    ai_referent_packet_max_bytes: int = 200 * 1024 * 1024
    zoom_account_id: str = ""
    gmail_client_id: str = ""
    gmail_client_secret: SecretStr = SecretStr("")
    gmail_redirect_uri: str = ""
    gmail_encryption_key: SecretStr = SecretStr("")
    gmail_sending_enabled: bool = False
    zoom_client_id: str = ""
    zoom_client_secret: SecretStr = SecretStr("")
    zoom_host_user_id: str = ""
    zoom_api_base_url: str = "https://api.zoom.us/v2"
    zoom_oauth_url: str = "https://zoom.us/oauth/token"
    zoom_timezone: str = "Asia/Tashkent"
    zoom_reminder_minutes: int = 30
    zoom_booking_horizon_days: int = 180
    zoom_availability_cache_seconds: int = 60
    attachment_max_bytes: int = 25 * 1024 * 1024
    audio_attachment_max_bytes: int = 100 * 1024 * 1024
    voice_message_max_bytes: int = 4 * 1024 * 1024
    voice_message_max_duration_ms: int = 10 * 60 * 1000
    update_directory: Path = Path("var/desktop-updates")
    update_max_bytes: int = 350 * 1024 * 1024
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://127.0.0.1:5173", "http://localhost:5173"]
    )

    @property
    def onec_fields(self) -> dict[str, str]:
        return {
            "amount": "СуммаДокумента", "currency": "ВалютаДокумента_Key",
            "counterparty": "Контрагент", "contract": "ДоговорКонтрагента_Key",
            "details": "РасшифровкаПлатежа", "purpose": "НазначениеПлатежа",
            **{str(key): value for key, value in self.onec_field_overrides.items()},
        }

    @property
    def internal_owner_console_url(self) -> str | None:
        if self.saas_enabled or len(self.owner_console_user_ids) != 2:
            return None
        origin = self.owner_console_origin.removesuffix("/")
        try:
            hostname = urlsplit(origin).hostname
        except ValueError:
            return None
        if (
            not hostname
            or origin != f"https://{hostname}"
            or any(
                not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part)
                for part in hostname.split(".")
            )
            or origin in {url.removesuffix("/") for url in self.cors_origins}
        ):
            return None
        return origin

    @property
    def zoom_configured(self) -> bool:
        """Zoom stays switched off until every Server-to-Server credential is present."""
        return bool(
            self.zoom_account_id
            and self.zoom_client_id
            and self.zoom_client_secret.get_secret_value()
            and self.zoom_host_user_id
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
