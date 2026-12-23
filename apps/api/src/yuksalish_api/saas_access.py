"""A tenant license is an upper bound on every ordinary role's permissions."""

import re
from collections.abc import Mapping
from typing import Any, TypeVar

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection

from .saas_policy import TenantPolicyError, current_tenant_policy
from .settings import Settings

SECURITY_WRITES = frozenset({
    ("POST", "/auth/login"), ("POST", "/auth/web/login"),
    ("POST", "/auth/refresh"), ("POST", "/auth/web/refresh"),
    ("POST", "/auth/logout"), ("POST", "/auth/web/logout"),
    ("POST", "/auth/password-resets/complete"),
    ("POST", "/auth/web/password-resets/complete"),
    ("PUT", "/auth/password"), ("PUT", "/auth/admin-mode"),
    ("POST", "/auth/totp/setup"), ("POST", "/auth/totp/confirm"),
    ("DELETE", "/auth/totp"),
})
PRIVATE_PATHS = (
    "/ai-referent", "/assistant", "/hisobot", "/monthly-reports", "/survey-analyses",
    "/telegram-access", "/telegram-notifications", "/members", "/project-imports",
    "/incoming-letters", "/leadership-suggestions",
)
PermissionAction = TypeVar("PermissionAction", bound=str)
UUID_PATH_PART = r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}"


def security_write(method: str, path: str) -> bool:
    return (method, path) in SECURITY_WRITES or (
        method == "DELETE" and re.fullmatch(r"/auth/sessions/[a-fA-F0-9-]{36}", path) is not None
    )


def path_matches(path: str, prefix: str) -> bool:
    return path == prefix or path.startswith(prefix + "/")


def module_for_path(path: str, method: str) -> str | None:
    # Imported lazily: access_control intersects these policies at its own boundary.
    from .access_control import request_module_action

    if method in {"GET", "HEAD", "OPTIONS"}:
        file_route = re.fullmatch(
            rf"/work-item-files/(task|project)/{UUID_PATH_PART}(?:/{UUID_PATH_PART})?", path,
        )
        if file_route:
            return "tasks" if file_route[1] == "task" else "project_hub"
    if method in {"PUT", "OPTIONS"} and re.fullmatch(
        rf"/attachments/project/{UUID_PATH_PART}", path,
    ):
        return "project_hub"

    if path_matches(path, "/project-hub"):
        if (path_matches(path, "/project-hub/requests")
                or path == "/project-hub/request-targets"
                or re.fullmatch(r"/project-hub/projects/[^/]+/requests(?:/drafts)?", path)):
            return "project_funding"
        if path == "/project-hub/payment-targets":
            return "payment_requests"
        if (path == "/project-hub/calendar-targets"
                or re.fullmatch(r"/project-hub/projects/[^/]+/items/[^/]+/publish", path)):
            return "calendar"
        return "project_hub"
    if path_matches(path, "/workday/team") or path_matches(path, "/workday/schedules"):
        return "team_overview"
    if path in {"/workday/me", "/workday/start", "/workday/finish"}:
        return "home"
    additional = (
        ("/personal-preferences", "home"), ("/profile", "home"), ("/context", "home"),
        ("/recognition", "home"), ("/updates", "home"),
        ("/chats", "messenger"), ("/personnel-dossiers", "hr"),
        ("/support-requests", "employees"), ("/directory", "employees"),
        ("/incoming-letters", "incoming_letters"), ("/incoming-documents", "incoming_letters"),
    )
    for prefix, key in additional:
        if path_matches(path, prefix):
            return key
    # The legacy action mapper uses startswith for some prefixes. Limit its input
    # to actual module families so /projects-extra is not licensed as /projects.
    legacy_families = (
        "/home", "/chairman-memos", "/auth/invitations", "/auth/password-resets", "/auth/users",
        "/administration/chats", "/administration/chat-inspections", "/telegram-access",
        "/assistant", "/survey-analyses", "/monthly-reports", "/hisobot", "/grants", "/mail",
        "/messenger", "/messages", "/tasks", "/task-plans", "/task-proposals",
        "/approval-templates", "/approval-requests", "/ai-referent", "/projects", "/reference",
        "/trip-requests", "/leave-requests", "/absence-requests", "/zoom-meetings", "/members",
        "/hr", "/feed", "/calendar", "/efficiency",
    )
    if not any(path_matches(path, prefix) for prefix in legacy_families):
        return None
    required = request_module_action("/api/v1" + path, method)
    return required[0] if required else None


def is_shared_runtime_path(path: str, method: str) -> bool:
    """Finite shared endpoints; unknown paths never acquire implicit core access."""
    exact = {
        "/health/live": {"GET"}, "/health/ready": {"GET"},
        "/runtime": {"GET"}, "/runtime/logo": {"GET"},
        "/runtime/branding": {"PUT"}, "/runtime/branding/logo": {"PUT", "DELETE"},
        "/modules": {"GET"}, "/workspace/bootstrap": {"GET"}, "/events": {"WEBSOCKET"},
        "/notifications/read-all": {"POST"}, "/notification-preferences": {"PUT"},
        "/auth/login": {"POST"}, "/auth/web/login": {"POST"},
        "/auth/refresh": {"POST"}, "/auth/web/refresh": {"POST"},
        "/auth/me": {"GET"}, "/auth/admin-mode": {"PUT"},
        "/auth/invitations/accept": {"POST"}, "/auth/web/invitations/accept": {"POST"},
        "/auth/password-resets/complete": {"POST"},
        "/auth/web/password-resets/complete": {"POST"}, "/auth/password": {"PUT"},
        "/auth/totp": {"GET", "DELETE"}, "/auth/totp/setup": {"POST"},
        "/auth/totp/confirm": {"POST"}, "/auth/sessions": {"GET"},
        "/auth/logout": {"POST"}, "/auth/web/logout": {"POST"},
    }
    uuid_part = UUID_PATH_PART
    patterns = (
        (rf"/auth/sessions/{uuid_part}", {"DELETE"}),
        (r"/auth/web/mobile/[a-z_]+", {"POST"}),
        (rf"/attachments/{uuid_part}(?:/preview)?", {"GET"}),
        (rf"/attachments/(?:grant|message|task|approval_request|project_funding_request|absence|"
         rf"ai_referent_letter)/{uuid_part}", {"PUT"}),
        (rf"/notifications/{uuid_part}", {"DELETE"}),
        (rf"/notifications/{uuid_part}/(?:read|desktop-delivered)", {"PATCH"}),
    )
    normalized_method = method.upper()
    if normalized_method == "HEAD":
        normalized_method = "GET"
    methods = exact.get(path)
    if methods is None:
        methods = next(
            (allowed for pattern, allowed in patterns if re.fullmatch(pattern, path)), set(),
        )
    if normalized_method == "OPTIONS":
        return bool(methods - {"WEBSOCKET"})
    return normalized_method in methods


def settings_from_connection(connection: AsyncConnection) -> Settings | None:
    info = getattr(connection, "info", None)
    value: object = info.get("workspace_settings") if isinstance(info, dict) else None
    if not isinstance(value, Settings) and isinstance(connection, AsyncConnection):
        value = connection.engine.sync_engine.get_execution_options().get("workspace_settings")
    return value if isinstance(value, Settings) else None


def license_permissions(
    connection: AsyncConnection, permissions: dict[str, dict[PermissionAction, bool]],
    *, respect_subscription_write_lock: bool = True,
) -> dict[str, dict[PermissionAction, bool]]:
    settings = settings_from_connection(connection)
    if settings is None or not settings.saas_enabled:
        return permissions
    policy = current_tenant_policy(settings)
    if policy is None:
        raise TenantPolicyError("Organization policy is unavailable")
    writable = not respect_subscription_write_lock or policy.writable()
    return {
        key: {action: allowed and key in policy.enabled_modules and (action == "view" or writable)
              for action, allowed in values.items()}
        for key, values in permissions.items()
    }


def ensure_licensed_module(connection: AsyncConnection, module_key: str, action: str) -> None:
    settings = settings_from_connection(connection)
    if settings is None or not settings.saas_enabled:
        return
    policy = current_tenant_policy(settings)
    if policy is None:
        raise TenantPolicyError("Organization policy is unavailable")
    if module_key not in policy.enabled_modules:
        raise HTTPException(403, detail={
            "code": "feature_disabled", "message": "Раздел недоступен",
        })
    if action != "view" and not policy.writable():
        raise_read_only()


def raise_read_only() -> None:
    raise HTTPException(403, detail={
        "code": "subscription_read_only",
        "message": "Подписка закончилась. Доступны только просмотр и скачивание файлов.",
    })


def policy_error(code: str, message: str) -> Mapping[str, Any]:
    return {"detail": {"code": code, "message": message}}
