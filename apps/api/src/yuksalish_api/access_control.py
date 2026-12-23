from __future__ import annotations

from collections.abc import Mapping
from typing import Literal, Protocol
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncConnection

from .catalog import MODULE_CATALOG
from .saas_access import ensure_licensed_module, license_permissions, settings_from_connection
from .tables import ai_referent_reviewers, departments, module_access_rules, positions

ModuleAction = Literal["view", "create", "edit", "approve", "admin"]
MODULE_ACTIONS: tuple[ModuleAction, ...] = ("view", "create", "edit", "approve", "admin")
MODULE_KEYS = tuple(module.key for module in MODULE_CATALOG)


class AccessUser(Protocol):
    @property
    def id(self) -> UUID: ...

    @property
    def role(self) -> str: ...

    @property
    def department_id(self) -> UUID | None: ...

    @property
    def position_id(self) -> UUID | None: ...


def default_permissions(role: str) -> dict[ModuleAction, bool]:
    if role in {"superadmin", "admin"}:
        return {action: True for action in MODULE_ACTIONS}
    return {
        "view": True,
        "create": True,
        "edit": True,
        "approve": True,
        "admin": False,
    }


def normalize_permissions(value: Mapping[str, object]) -> dict[ModuleAction, bool]:
    normalized = {action: bool(value.get(action, False)) for action in MODULE_ACTIONS}
    if normalized["admin"]:
        return {action: True for action in MODULE_ACTIONS}
    if any(normalized[action] for action in ("create", "edit", "approve")):
        normalized["view"] = True
    if not normalized["view"]:
        return {action: False for action in MODULE_ACTIONS}
    return normalized


async def _department_ancestry(
    connection: AsyncConnection,
    department_id: UUID | None,
) -> list[str]:
    if department_id is None:
        return []
    rows = (await connection.execute(select(departments.c.id, departments.c.parent_id))).all()
    parents = {row.id: row.parent_id for row in rows}
    lineage: list[str] = []
    current: UUID | None = department_id
    visited: set[UUID] = set()
    while current is not None and current not in visited:
        visited.add(current)
        lineage.append(str(current))
        current = parents.get(current)
    lineage.reverse()
    return lineage


async def module_permissions_for_user(
    connection: AsyncConnection,
    user: AccessUser,
    *,
    respect_subscription_write_lock: bool = True,
) -> dict[str, dict[ModuleAction, bool]]:
    if user.role == "superadmin":
        return license_permissions(connection, {
            module_key: default_permissions(user.role) for module_key in MODULE_KEYS
        }, respect_subscription_write_lock=respect_subscription_write_lock)
    department_keys = await _department_ancestry(connection, user.department_id)
    position_subjects = (
        [("position", str(user.position_id))] if user.position_id is not None else []
    )
    subject_pairs = [
        ("role", user.role),
        *(("department", key) for key in department_keys),
        *position_subjects,
        ("user", str(user.id)),
    ]
    rows = (
        (
            await connection.execute(
                select(module_access_rules).where(
                    module_access_rules.c.subject_type.in_({item[0] for item in subject_pairs}),
                    module_access_rules.c.subject_key.in_({item[1] for item in subject_pairs}),
                )
            )
        )
        .mappings()
        .all()
    )
    by_subject = {
        (row["subject_type"], row["subject_key"], row["module_key"]): row["permissions"]
        for row in rows
    }
    result = {module_key: default_permissions(user.role) for module_key in MODULE_KEYS}
    if user.role not in {"admin", "superadmin"}:
        settings = settings_from_connection(connection)
        if settings is not None and settings.saas_enabled:
            result["incoming_letters"] = normalize_permissions({"view": True})
        result["team_overview"] = {action: False for action in MODULE_ACTIONS}
        result["reference"] = {
            "view": True, "create": False, "edit": False,
            "approve": False, "admin": False,
        }
        result["ai_referent"] = {
            "view": True,
            "create": True,
            "edit": True,
            "approve": user.role == "manager",
            "admin": False,
        }
        assigned = await connection.scalar(select(ai_referent_reviewers.c.key).where(
            ai_referent_reviewers.c.user_id == user.id,
            ai_referent_reviewers.c.enabled.is_(True),
        ).limit(1))
        if assigned is not None:
            result["ai_referent"]["approve"] = True
    ordered_subjects = [
        ("role", user.role),
        *(("department", key) for key in department_keys),
        *position_subjects,
        ("user", str(user.id)),
    ]
    for subject_type, subject_key in ordered_subjects:
        for module_key in MODULE_KEYS:
            if user.role == "admin" and module_key != "assistant":
                continue
            rule = by_subject.get((subject_type, subject_key, module_key))
            if isinstance(rule, Mapping):
                result[module_key] = normalize_permissions(rule)
    # An explicit department-level assistant denial cannot be bypassed by a
    # position or personal grant: the launcher and every assistant API agree.
    if any(
        isinstance(rule := by_subject.get(("department", key, "assistant")), Mapping)
        and not normalize_permissions(rule)["view"]
        for key in department_keys
    ):
        result["assistant"] = {action: False for action in MODULE_ACTIONS}
    if user.role not in {"admin", "superadmin"}:
        result["telegram_access"] = {action: False for action in MODULE_ACTIONS}
        result["ai_hisobot"]["approve"] = False
        result["ai_hisobot"]["admin"] = False
    return license_permissions(
        connection, result, respect_subscription_write_lock=respect_subscription_write_lock,
    )


async def can_reopen_completed_tasks(connection: AsyncConnection, user: AccessUser) -> bool:
    if user.role in {"admin", "superadmin"}:
        return True
    if user.position_id is None:
        return False
    return bool(await connection.scalar(select(positions.c.can_reopen_completed_tasks).where(
        positions.c.id == user.position_id,
        positions.c.is_active.is_(True),
    )))


def request_module_action(path: str, method: str) -> tuple[str, ModuleAction] | None:
    normalized = path.removeprefix("/api/v1")
    # The current collection URL reuses the established messenger collection actions.
    if normalized == "/chats":
        normalized = "/messenger/chats"
    upper_method = method.upper()
    if normalized == "/chairman-memos" or normalized.startswith("/chairman-memos/"):
        if upper_method in {"GET", "HEAD", "OPTIONS"}:
            return "home", "view"
        if normalized.endswith((
            "/decision", "/order", "/complete", "/hr-complete", "/start-processing",
        )):
            return "home", "approve"
        action: ModuleAction = (
            "edit" if upper_method == "PUT" or normalized.endswith("/withdraw") else "create"
        )
        return "home", action
    if normalized == "/personnel-dossiers" or normalized.startswith("/personnel-dossiers/"):
        # Own questionnaire is available without access to HR payroll. The dedicated
        # service checks every target, scope and operation, including administrator settings.
        return None
    if normalized in {"/auth/invitations", "/auth/password-resets"}:
        return "employees", "admin"
    if normalized.startswith("/auth/users/") and normalized.endswith("/password"):
        return "employees", "admin"
    if normalized in {"/workspace/bootstrap", "/directory"}:
        return ("employees", "view") if normalized == "/directory" else None
    if normalized.startswith("/directory/"):
        if (normalized.startswith("/directory/employees/")
            and normalized.endswith("/status") and upper_method == "PATCH"):
            # Lifecycle authority is checked in the service; other account
            # mutations still require admin, including block/restore payloads.
            return "employees", "view"
        return "employees", "admin"
    if normalized.startswith("/administration/chats") or normalized.startswith(
        "/administration/chat-inspections"
    ):
        return "messenger", "admin"
    if normalized.startswith("/telegram-access"):
        return "telegram_access", "admin"
    if normalized == "/incoming-letters/employee-sync" or normalized.startswith(
        "/incoming-letters/employee-sync/"
    ):
        return "incoming_letters", "admin"
    if normalized in {
        "/assistant/messages", "/assistant/transcribe", "/assistant/rewrite",
        "/assistant/birthday-greeting",
    }:
        return "assistant", "view"
    if normalized.startswith("/survey-analyses/") and normalized.endswith("/export"):
        return "survey_analytics", "view"
    if normalized == "/monthly-reports" or normalized.startswith("/monthly-reports/"):
        monthly_action: ModuleAction = "view"
        if normalized.endswith("/authorize"):
            monthly_action = "approve"
        elif normalized.endswith("/submit"):
            monthly_action = "create"
        elif upper_method == "PUT":
            monthly_action = "admin"
        return "ai_monthly_reports", monthly_action
    if normalized.startswith("/hisobot") and not normalized.startswith("/hisobot/bridge"):
        return "ai_hisobot", "create" if upper_method in {"POST", "PUT"} else "view"
    if normalized == "/grants/settings" and upper_method != "GET":
        return "grants", "admin"
    if normalized.startswith("/grants/") and normalized.endswith("/reviewers"):
        return "grants", "admin"
    if normalized.startswith("/grants/") and normalized.endswith("/actions"):
        # The service selects edit/approve from the typed action, then checks its named actor.
        return "grants", "view"
    # Read-only search uses a body so private search terms never enter URL logs.
    if normalized in {"/mail/messages/search", "/mail/tasks"}:
        return "mail", "view"
    if normalized.startswith("/home/approval-inbox/"):
        return "team_overview", "view"
    prefixes = (
        (("/mail",), "mail"),
        (("/home",), "home"),
        (("/survey-analyses",), "survey_analytics"),
        (("/messenger/", "/chats/", "/messages/"), "messenger"),
        (("/tasks",), "tasks"),
        (("/grants",), "grants"),
        (("/task-plans",), "tasks"),
        (("/task-proposals",), "tasks"),
        (("/approval-templates",), "payment_requests"),
        (("/approval-requests",), "payment_requests"),
        (("/ai-referent",), "ai_referent"),
        (("/incoming-letters",), "incoming_letters"),
        (("/incoming-documents",), "incoming_letters"),
        (("/projects",), "projects"),
        (("/reference",), "reference"),
        (("/trip-requests",), "trip_approvals"),
        (("/leave-requests",), "leave_approvals"),
        (("/absence-requests",), "absences"),
        (("/zoom-meetings",), "zoom_meetings"),
        (("/members",), "members"),
        (("/hr",), "hr"),
        (("/feed",), "feed"),
        (("/calendar",), "calendar"),
        (("/efficiency",), "team_overview"),
    )
    module_key = next(
        (
            key
            for candidates, key in prefixes
            if any(
                normalized == candidate or normalized.startswith(candidate)
                for candidate in candidates
            )
        ),
        None,
    )
    if module_key is None:
        return None
    if normalized.startswith("/approval-templates"):
        return module_key, "admin"
    if normalized.endswith("/actions"):
        return module_key, "view"
    if normalized.startswith("/task-proposals/") and normalized.endswith("/decision"):
        # Consent/withdrawal is object-scoped; approval additionally requires create.
        return module_key, "view"
    if normalized in {"/ai-referent/telegram-link", "/ai-referent/file-preview"}:
        return module_key, "view"
    if module_key == "tasks" and normalized.endswith(
        ("/accept-result", "/return-for-revision")
    ):
        return module_key, "approve"
    if module_key == "tasks" and normalized.endswith("/reopen"):
        # Object visibility and the dedicated position permission are checked in the repository.
        return module_key, "view"
    if module_key == "leave_approvals" and normalized.endswith(
        ("/hr-review", "/deputy-decision")
    ):
        return module_key, "approve"
    if upper_method == "GET" or (upper_method == "POST" and normalized == "/hr/talent-pool/search"):
        return module_key, "view"
    collection_paths = {
        "/mail/drafts",
        "/survey-analyses",
        "/tasks",
        "/grants",
        "/task-plans",
        "/task-proposals",
        "/task-proposals/import/preview",
        "/task-proposals/import/confirm",
        "/task-plans/import/preview",
        "/task-plans/import/confirm",
        "/approval-requests",
        "/approval-requests/submit",
        "/incoming-documents",
        "/ai-referent/letters",
        "/projects",
        "/reference/partners",
        "/reference/experts",
        "/reference/templates",
        "/trip-requests",
        "/leave-requests",
        "/absence-requests",
        "/zoom-meetings",
        "/feed/posts",
        "/calendar/events",
        "/messenger/chats",
        "/hr/registers/generate",
    }
    if upper_method == "POST" and normalized in collection_paths:
        return module_key, "create"
    return module_key, "edit"


async def ensure_request_module_access(
    connection: AsyncConnection,
    user: AccessUser,
    path: str,
    method: str,
) -> None:
    required = request_module_action(path, method)
    if required is not None:
        ensure_licensed_module(connection, *required)
    if required is None or user.role == "superadmin":
        return
    module_key, action = required
    await ensure_module_action(connection, user, module_key, action)


async def ensure_module_action(
    connection: AsyncConnection,
    user: AccessUser,
    module_key: str,
    action: ModuleAction,
) -> None:
    ensure_licensed_module(connection, module_key, action)
    if user.role == "superadmin":
        return
    permissions = await module_permissions_for_user(connection, user)
    if not permissions.get(module_key, {}).get(action, False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Module permission required: {module_key}.{action}",
        )
