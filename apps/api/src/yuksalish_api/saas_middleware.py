import asyncio
from urllib.parse import urlsplit

from starlette.datastructures import MutableHeaders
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
from .saas_box_license import RECHECK_SECONDS, BoxAccessSuspended, BoxLicenseClient
from .saas_policy import (
    TenantPolicy,
    TenantPolicyError,
    TenantWriteDisabled,
    load_tenant_policy,
    verified_box_policy,
)
from .settings import Settings


class TenantRuntimeMiddleware:
    def __init__(
        self, app: ASGIApp, settings: Settings, box_license: BoxLicenseClient | None = None,
    ) -> None:
        self.app = app
        self.settings = settings
        self.box_license = box_license

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not self.settings.saas_enabled or scope["type"] not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        prefix = self.settings.api_prefix
        path = str(scope["path"])
        relative = path.removeprefix(prefix) if path_matches(path, prefix) else path
        # Private container probes carry no customer information and need no public Host.
        if relative in {"/health/live", "/health/ready"}:
            await self.app(scope, receive, send)
            return
        try:
            policy = load_tenant_policy(self.settings)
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
        if policy.license_origin:
            client = self.box_license
            try:
                if client is None:
                    raise TenantPolicyError("Missing box license client")
                online_policy = await client.authorize(policy)
            except BoxAccessSuspended:
                await self.deny(scope, receive, send, 403, "box_access_suspended",
                                "Доступ к Spacy приостановлен владельцем платформы.")
                return
            except TenantPolicyError:
                await self.deny(scope, receive, send, 503, "box_license_unavailable",
                                "Для работы Spacy нужно подключение к серверу лицензий.")
                return
            with verified_box_policy(online_policy):
                if scope["type"] == "websocket":
                    await self.guard_box_socket(client, policy, online_policy, scope, receive, send,
                                                relative)
                else:
                    await self.apply_policy(online_policy, scope, receive, send, relative)
            return
        await self.apply_policy(policy, scope, receive, send, relative)

    async def guard_box_socket(
        self, client: BoxLicenseClient, local: TenantPolicy, granted: TenantPolicy,
        scope: Scope, receive: Receive, send: Send, relative: str,
    ) -> None:
        async def monitor() -> None:
            while True:
                await asyncio.sleep(RECHECK_SECONDS)
                try:
                    current = await client.authorize(local)
                except TenantPolicyError:
                    return
                if current.revision != granted.revision:
                    return

        socket = asyncio.create_task(self.apply_policy(granted, scope, receive, send, relative))
        license_check = asyncio.create_task(monitor())
        try:
            done, _ = await asyncio.wait(
                (socket, license_check), return_when=asyncio.FIRST_COMPLETED,
            )
            if socket in done:
                await socket
            else:
                await license_check
                socket.cancel()
                await asyncio.gather(socket, return_exceptions=True)
                await send({"type": "websocket.close", "code": 1008})
        finally:
            socket.cancel()
            license_check.cancel()
            await asyncio.gather(socket, license_check, return_exceptions=True)

    async def apply_policy(
        self, policy: TenantPolicy, scope: Scope, receive: Receive, send: Send, relative: str,
    ) -> None:
        request = Request(scope) if scope["type"] == "http" else None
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
        writable = policy.writable()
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
            if policy.license_origin and message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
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
