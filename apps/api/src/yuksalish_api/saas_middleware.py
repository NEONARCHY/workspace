from datetime import UTC, datetime
from urllib.parse import urlsplit

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .saas_access import (
    PRIVATE_PATHS,
    is_shared_runtime_path,
    module_for_path,
    path_matches,
    policy_error,
    security_write,
)
from .saas_policy import TenantPolicyError, TenantWriteDisabled, current_tenant_policy
from .settings import Settings


class TenantRuntimeMiddleware:
    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not self.settings.saas_enabled or scope["type"] not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        request = Request(scope) if scope["type"] == "http" else None
        prefix = self.settings.api_prefix
        path = str(scope["path"])
        relative = path.removeprefix(prefix) if path_matches(path, prefix) else path
        # Private container probes carry no customer information and need no public Host.
        if relative in {"/health/live", "/health/ready"}:
            await self.app(scope, receive, send)
            return
        try:
            policy = current_tenant_policy(self.settings)
            if policy is None:
                raise TenantPolicyError("Organization policy is unavailable")
        except TenantPolicyError:
            await self.deny(scope, receive, send, 503, "tenant_policy_unavailable",
                            "Настройки организации временно недоступны.")
            return
        headers = dict(scope.get("headers", []))
        host = headers.get(b"host", b"").decode("latin1").lower()
        expected = urlsplit(policy.origin).hostname
        if host not in {expected, f"{expected}:443"}:
            await self.deny(scope, receive, send, 421, "tenant_host_mismatch",
                            "Этот адрес не принадлежит организации.")
            return
        if any(path_matches(relative, private) for private in PRIVATE_PATHS):
            await self.deny(scope, receive, send, 403, "feature_disabled", "Раздел недоступен.")
            return
        method = "WEBSOCKET" if scope["type"] == "websocket" else str(scope["method"])
        if relative == "/auth/development-session":
            await self.deny(scope, receive, send, 403, "feature_disabled", "Раздел недоступен.")
            return
        if path_matches(relative, "/updates") and method not in {"GET", "HEAD", "OPTIONS"}:
            await self.deny(scope, receive, send, 403, "feature_disabled",
                            "Обновления приложения публикуют владельцы платформы.")
            return
        module = module_for_path(relative, method)
        if module is None and not is_shared_runtime_path(relative, method):
            await self.deny(scope, receive, send, 403, "feature_disabled",
                            "Функция недоступна для этой организации.")
            return
        if module is not None and module not in policy.enabled_modules:
            await self.deny(scope, receive, send, 403, "feature_disabled", "Раздел недоступен.")
            return
        writable = policy.writable(datetime.now(UTC))
        security = security_write(method, relative)
        search = (method, relative) == ("POST", "/hr/talent-pool/search")
        scope.setdefault("state", {})["saas_read_only"] = not writable and not security
        if (not writable and method not in {"GET", "HEAD", "OPTIONS", "WEBSOCKET"}
                and not security and not search):
            await self.deny(scope, receive, send, 403, "subscription_read_only",
                            "Подписка закончилась. Доступны только просмотр и скачивание файлов.")
            return
        # These GETs create new exports/previews or complete an external OAuth exchange.
        if not writable and (
            relative == "/mail/oauth/callback"
            or relative == "/messenger/link-preview"
            or relative.endswith(("/word", "/pdf", "/order-preview", "/brief-preview"))
            or (request is not None and request.query_params.get("preview", "").casefold()
                in {"true", "1", "yes", "on"})
        ):
            await self.deny(scope, receive, send, 403, "subscription_read_only",
                            "Создание новых документов недоступно после окончания подписки.")
            return
        rejected = False

        async def fenced_send(message: Message) -> None:
            nonlocal rejected
            if rejected:
                return
            if (message["type"] == "http.response.start" and message["status"] < 400
                    and method not in {"GET", "HEAD", "OPTIONS"} and not security and not search):
                connection = scope.get("state", {}).get("saas_connection")
                if connection is not None and connection.in_transaction():
                    try:
                        # FastAPI request-scoped yield cleanup normally commits after
                        # response. In SaaS finish the guarded transaction before 2xx.
                        await connection.commit()
                    except TenantWriteDisabled:
                        await connection.rollback()
                        rejected = True
                        await self.deny(scope, receive, send, 403, "subscription_read_only",
                                        "Подписка закончилась. Изменения не сохранены.")
                        return
            await send(message)

        await self.app(scope, receive, fenced_send)

    @staticmethod
    async def deny(
        scope: Scope, receive: Receive, send: Send, status: int, code: str, message: str,
    ) -> None:
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        response = JSONResponse(dict(policy_error(code, message)), status_code=status,
                                headers={"Cache-Control": "no-store"})
        await response(scope, receive, send)
