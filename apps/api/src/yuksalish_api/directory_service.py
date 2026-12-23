from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import and_, delete, exists, func, insert, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from .access_control import MODULE_KEYS, normalize_permissions
from .administration_schemas import EmployeeStatusUpdateRequest
from .auth import AuthenticatedUser
from .catalog import MODULE_CATALOG
from .directory_schemas import (
    DepartmentCreateRequest,
    DepartmentMembersUpdateRequest,
    DepartmentResponse,
    DepartmentUpdateRequest,
    DirectoryBootstrapResponse,
    DirectoryEmployeeResponse,
    EmployeeAccessUpdateRequest,
    ModuleAccessDescriptorResponse,
    ModuleAccessRuleResponse,
    ModuleAccessRuleUpdateRequest,
    PositionCreateRequest,
    PositionResponse,
    PositionUpdateRequest,
    RoleDescriptorResponse,
    SelfSuperadminOrganizationUpdateRequest,
)
from .position_policy import (
    is_employee_lifecycle_leader,
    is_executive_leader,
    is_human_resources_position,
)
from .saas_access import ensure_licensed_module, settings_from_connection
from .saas_policy import tenant_module_enabled
from .tables import (
    audit_events,
    auth_invitations,
    auth_sessions,
    chat_members,
    chats,
    departments,
    hisobot_unit_reports,
    hr_employee_profiles,
    hr_settings,
    messages,
    module_access_rules,
    positions,
    users,
)
from .workspace_schemas import ModulePermissionSet


class DirectoryServiceError(ValueError):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


async def can_terminate_employees(connection: AsyncConnection, actor: AuthenticatedUser) -> bool:
    if (actor.role in {"admin", "superadmin", "manager"}
        or is_employee_lifecycle_leader(actor.job_title)
        or is_human_resources_position(actor.job_title)):
        return True
    return bool(await connection.scalar(select(or_(
        exists(select(hr_settings.c.id).where(hr_settings.c.hr_user_id == actor.id)),
        exists(select(departments.c.id).where(departments.c.lead_user_id == actor.id)),
    ))))


ROLE_DESCRIPTORS = [
    RoleDescriptorResponse(
        key="employee",
        label="Сотрудник",
        description="Работает со своими задачами, чатами и заявками.",  # noqa: RUF001
    ),
    RoleDescriptorResponse(
        key="manager",
        label="Руководитель",
        description="Управляет задачами команды и принимает решения по заявкам.",
    ),
    RoleDescriptorResponse(
        key="admin",
        label="Администратор",
        description="Управляет сотрудниками, должностями и доступом к Workspace.",
    ),
]


def _require_admin(user: AuthenticatedUser) -> None:
    if user.role not in {"admin", "superadmin"}:
        raise DirectoryServiceError(403, "Administrator role required")


def _require_department_manager(user: AuthenticatedUser) -> None:
    if not (
        user.role in {"admin", "superadmin", "manager"}
        or is_executive_leader(user.job_title)
        or is_human_resources_position(user.job_title)
    ):
        raise DirectoryServiceError(403, "Department management permission required")


async def _audit(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    action: str,
    target_type: str,
    target_id: UUID,
    details: dict[str, Any],
) -> None:
    await connection.execute(
        insert(audit_events).values(
            id=uuid4(),
            actor_user_id=actor.id,
            action=action,
            target_type=target_type,
            target_id=target_id,
            details=details,
            created_at=datetime.now(UTC),
        )
    )


async def _position_response(
    connection: AsyncConnection,
    position_id: UUID,
) -> PositionResponse:
    row = (
        (
            await connection.execute(
                select(
                    positions,
                    func.count(users.c.id).label("assigned_users_count"),
                )
                .outerjoin(users, and_(
                    users.c.position_id == positions.c.id, users.c.status != "archived",
                ))
                .where(positions.c.id == position_id)
                .group_by(positions.c.id)
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise DirectoryServiceError(404, "Position was not found")
    return PositionResponse(
        id=str(row["id"]),
        name=row["name"],
        is_active=row["is_active"],
        sort_order=row["sort_order"],
        source=row["source"],
        assigned_users_count=row["assigned_users_count"],
        can_reopen_completed_tasks=row["can_reopen_completed_tasks"],
    )


async def _department_response(
    connection: AsyncConnection,
    department_id: UUID,
) -> DepartmentResponse:
    row = (
        (
            await connection.execute(
                select(
                    departments,
                    func.count(users.c.id).label("assigned_users_count"),
                )
                .outerjoin(users, and_(
                    users.c.department_id == departments.c.id, users.c.status != "archived",
                ))
                .where(departments.c.id == department_id)
                .group_by(departments.c.id)
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise DirectoryServiceError(404, "Department was not found")
    member_ids = list((await connection.execute(
        select(users.c.id).where(
            users.c.department_id == department_id, users.c.status != "archived",
        ).order_by(users.c.full_name)
    )).scalars().all())
    chat_id = await connection.scalar(select(chats.c.id).where(
        chats.c.context_type == "department", chats.c.context_id == department_id,
        chats.c.deleted_at.is_(None),
    ))
    return DepartmentResponse(
        id=str(row["id"]),
        code=row["code"],
        name=row["name"],
        icon_key=row["icon_key"] or "building",
        scope=row["scope"],
        parent_id=str(row["parent_id"]) if row["parent_id"] else None,
        lead_user_id=str(row["lead_user_id"]) if row["lead_user_id"] else None,
        assigned_users_count=row["assigned_users_count"],
        member_ids=[str(value) for value in member_ids],
        chat_id=str(chat_id) if chat_id else None,
    )


def _module_access_rule(row: Any) -> ModuleAccessRuleResponse:
    return ModuleAccessRuleResponse(
        id=str(row["id"]),
        subject_type=row["subject_type"],
        subject_key=row["subject_key"],
        module_key=row["module_key"],
        permissions=ModulePermissionSet.model_validate(
            normalize_permissions(row["permissions"] or {})
        ),
    )


async def load_directory(
    connection: AsyncConnection,
    actor: AuthenticatedUser | None = None,
) -> DirectoryBootstrapResponse:
    can_terminate = await can_terminate_employees(connection, actor) if actor else False
    department_rows = (
        (
            await connection.execute(
                select(
                    departments,
                    func.count(users.c.id).label("assigned_users_count"),
                )
                .outerjoin(users, and_(
                    users.c.department_id == departments.c.id, users.c.status != "archived",
                ))
                .group_by(departments.c.id)
                .order_by(departments.c.name)
            )
        )
        .mappings()
        .all()
    )
    position_rows = (
        (
            await connection.execute(
                select(
                    positions,
                    func.count(users.c.id).label("assigned_users_count"),
                )
                .outerjoin(users, and_(
                    users.c.position_id == positions.c.id, users.c.status != "archived",
                ))
                .group_by(positions.c.id)
                .order_by(positions.c.is_active.desc(), positions.c.sort_order, positions.c.name)
            )
        )
        .mappings()
        .all()
    )
    employee_rows = (
        (
            await connection.execute(
                select(
                    users.c.id,
                    users.c.username,
                    users.c.full_name,
                    users.c.role,
                    users.c.department_id,
                    users.c.position_id,
                    users.c.direct_manager_user_id,
                    func.coalesce(positions.c.name, users.c.job_title).label("job_title"),
                    users.c.status,
                    users.c.avatar_updated_at,
                )
                .outerjoin(positions, positions.c.id == users.c.position_id)
                .order_by(users.c.full_name)
            )
        )
        .mappings()
        .all()
    )
    access_rule_rows: list[RowMapping] = []
    if actor is None or actor.role in {"admin", "superadmin"}:
        access_rule_rows = list(
            (
                await connection.execute(
                    select(module_access_rules).order_by(
                        module_access_rules.c.subject_type,
                        module_access_rules.c.subject_key,
                        module_access_rules.c.module_key,
                    )
                )
            )
            .mappings()
            .all()
        )
    return DirectoryBootstrapResponse(
        can_terminate_employees=can_terminate,
        roles=ROLE_DESCRIPTORS,
        departments=[await _department_response(connection, row["id"]) for row in department_rows],
        positions=[
            PositionResponse(
                id=str(row["id"]),
                name=row["name"],
                is_active=row["is_active"],
                sort_order=row["sort_order"],
                source=row["source"],
                assigned_users_count=row["assigned_users_count"],
                can_reopen_completed_tasks=row["can_reopen_completed_tasks"],
            )
            for row in position_rows
        ],
        employees=[
            DirectoryEmployeeResponse(
                id=str(row["id"]),
                username=row["username"],
                name=row["full_name"],
                role=row["role"],
                department_id=(str(row["department_id"]) if row["department_id"] else None),
                position_id=str(row["position_id"]) if row["position_id"] else None,
                job_title=row["job_title"],
                status=row["status"],
                avatar_version=(
                    row["avatar_updated_at"].isoformat() if row.get("avatar_updated_at") else None
                ),
                direct_manager_user_id=(
                    str(row["direct_manager_user_id"]) if row["direct_manager_user_id"] else None
                ),
            )
            for row in employee_rows
            if row["status"] != "archived" or can_terminate or actor is None
        ],
        modules=[
            ModuleAccessDescriptorResponse(
                key=module.key,
                label=module.label.ru,
                status=module.status,
            )
            for module in MODULE_CATALOG
            if (runtime := settings_from_connection(connection)) is None
            or tenant_module_enabled(runtime, module.key)
        ],
        access_rules=[_module_access_rule(row) for row in access_rule_rows],
    )


async def create_department(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    payload: DepartmentCreateRequest,
) -> DepartmentResponse:
    _require_department_manager(actor)
    duplicate = await connection.scalar(
        select(departments.c.id).where(func.lower(departments.c.code) == payload.code.lower())
    )
    if duplicate is not None:
        raise DirectoryServiceError(409, "Department code already exists")
    if payload.parent_id is not None:
        parent_exists = await connection.scalar(
            select(departments.c.id).where(departments.c.id == payload.parent_id)
        )
        if parent_exists is None:
            raise DirectoryServiceError(422, "Parent department does not exist")
    department_id = uuid4()
    await connection.execute(
        insert(departments).values(
            id=department_id,
            code=payload.code,
            name=payload.name,
            icon_key=payload.icon_key,
            scope=payload.scope,
            parent_id=payload.parent_id,
            created_at=datetime.now(UTC),
        )
    )
    now = datetime.now(UTC)
    chat_id = uuid4()
    await connection.execute(insert(chats).values(
        id=chat_id, kind="group", direct_key=None,
        description="Служебная группа подразделения. Состав обновляется автоматически.",
        title=payload.name, context_type="department", context_id=department_id,
        created_by_user_id=actor.id, created_at=now, updated_at=now,
        deleted_at=None, deleted_by_user_id=None,
    ))
    await _audit(
        connection,
        actor,
        "department.created",
        "department",
        department_id,
        {
            "code": payload.code,
            "name": payload.name,
            "iconKey": payload.icon_key,
            "scope": payload.scope,
            "parentId": str(payload.parent_id) if payload.parent_id else None,
        },
    )
    return await _department_response(connection, department_id)


async def update_department(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    department_id: UUID,
    payload: DepartmentUpdateRequest,
) -> DepartmentResponse:
    _require_department_manager(actor)
    existing = (
        (
            await connection.execute(
                select(departments).where(departments.c.id == department_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise DirectoryServiceError(404, "Department was not found")
    values: dict[str, Any] = {}
    if payload.code is not None and payload.code.lower() != existing["code"].lower():
        duplicate = await connection.scalar(
            select(departments.c.id).where(
                func.lower(departments.c.code) == payload.code.lower(),
                departments.c.id != department_id,
            )
        )
        if duplicate is not None:
            raise DirectoryServiceError(409, "Department code already exists")
        values["code"] = payload.code
    if payload.name is not None:
        values["name"] = payload.name
    if payload.icon_key is not None:
        values["icon_key"] = payload.icon_key
    if payload.scope is not None:
        values["scope"] = payload.scope
    if "parent_id" in payload.model_fields_set:
        parent_id = payload.parent_id
        current = parent_id
        visited: set[UUID] = set()
        while current is not None:
            if current == department_id:
                raise DirectoryServiceError(409, "Department hierarchy cannot contain a cycle")
            if current in visited:
                raise DirectoryServiceError(409, "Department hierarchy already contains a cycle")
            visited.add(current)
            parent = (
                await connection.execute(
                    select(departments.c.parent_id).where(departments.c.id == current)
                )
            ).scalar_one_or_none()
            if parent is None:
                exists = await connection.scalar(
                    select(departments.c.id).where(departments.c.id == current)
                )
                if exists is None:
                    raise DirectoryServiceError(422, "Parent department does not exist")
            current = parent
        values["parent_id"] = parent_id
    if "lead_user_id" in payload.model_fields_set:
        if payload.lead_user_id is not None:
            valid_lead = await connection.scalar(select(users.c.id).where(
                users.c.id == payload.lead_user_id,
                users.c.department_id == department_id,
                users.c.status == "active",
            ))
            if valid_lead is None:
                raise DirectoryServiceError(
                    422, "Главное лицо должно быть активным сотрудником этого отдела"
                )
        values["lead_user_id"] = payload.lead_user_id
    if values:
        await connection.execute(
            update(departments).where(departments.c.id == department_id).values(**values)
        )
        if "name" in values:
            await connection.execute(update(chats).where(
                chats.c.context_type == "department", chats.c.context_id == department_id,
                chats.c.deleted_at.is_(None),
            ).values(title=values["name"], updated_at=datetime.now(UTC)))
    await _audit(
        connection,
        actor,
        "department.updated",
        "department",
        department_id,
        {
            "before": {
                "code": existing["code"],
                "name": existing["name"],
                "iconKey": existing["icon_key"],
                "scope": existing["scope"],
                "parentId": (str(existing["parent_id"]) if existing["parent_id"] else None),
                "leadUserId": (str(existing["lead_user_id"]) if existing["lead_user_id"] else None),
            },
            "after": {
                "code": values.get("code", existing["code"]),
                "name": values.get("name", existing["name"]),
                "iconKey": values.get("icon_key", existing["icon_key"]),
                "scope": values.get("scope", existing["scope"]),
                "parentId": (
                    str(values.get("parent_id", existing["parent_id"]))
                    if values.get("parent_id", existing["parent_id"])
                    else None
                ),
                "leadUserId": (
                    str(values.get("lead_user_id", existing["lead_user_id"]))
                    if values.get("lead_user_id", existing["lead_user_id"]) else None
                ),
            },
        },
    )
    return await _department_response(connection, department_id)


async def delete_department(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    department_id: UUID,
) -> None:
    """Remove an unused department without orphaning people or Hisobot reports."""
    _require_department_manager(actor)
    existing = (await connection.execute(
        select(departments).where(departments.c.id == department_id).with_for_update()
    )).mappings().first()
    if existing is None:
        raise DirectoryServiceError(404, "Подразделение не найдено")
    if await connection.scalar(
        select(users.c.id).where(users.c.department_id == department_id).limit(1)
    ):
        raise DirectoryServiceError(409, "Сначала переведите сотрудников в другое подразделение")
    if await connection.scalar(
        select(departments.c.id).where(departments.c.parent_id == department_id).limit(1)
    ):
        raise DirectoryServiceError(409, "Сначала перенесите вложенные подразделения")
    if await connection.scalar(select(hisobot_unit_reports.c.id).where(
        hisobot_unit_reports.c.department_id == department_id
    ).limit(1)):
        raise DirectoryServiceError(
            409, "Удаление невозможно: сохранены отчёты этого подразделения"
        )
    chat_ids = select(chats.c.id).where(
        chats.c.context_type == "department", chats.c.context_id == department_id,
    )
    if await connection.scalar(
        select(messages.c.id).where(messages.c.chat_id.in_(chat_ids)).limit(1)
    ):
        raise DirectoryServiceError(409, "Удаление невозможно: сохранена переписка подразделения")
    now = datetime.now(UTC)
    await connection.execute(update(chats).where(
        chats.c.context_type == "department", chats.c.context_id == department_id,
    ).values(context_type=None, context_id=None, deleted_at=now, deleted_by_user_id=actor.id))
    await connection.execute(delete(module_access_rules).where(
        module_access_rules.c.subject_type == "department",
        module_access_rules.c.subject_key == str(department_id),
    ))
    await connection.execute(delete(departments).where(departments.c.id == department_id))
    await _audit(connection, actor, "department.deleted", "department", department_id, {
        "code": existing["code"], "name": existing["name"],
    })


async def update_department_members(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    department_id: UUID,
    payload: DepartmentMembersUpdateRequest,
) -> DepartmentResponse:
    _require_department_manager(actor)
    department = (await connection.execute(
        select(departments).where(departments.c.id == department_id).with_for_update()
    )).mappings().first()
    if department is None:
        raise DirectoryServiceError(404, "Department was not found")
    requested = set(payload.member_ids)
    if requested:
        active_ids = set((await connection.execute(select(users.c.id).where(
            users.c.id.in_(requested), users.c.status == "active"
        ))).scalars().all())
        if active_ids != requested:
            raise DirectoryServiceError(422, "Only active employees can join a department")
    previous = set((await connection.execute(
        select(users.c.id).where(users.c.department_id == department_id)
    )).scalars().all())
    removed = previous - requested
    if department["lead_user_id"] in removed:
        await connection.execute(update(departments).where(
            departments.c.id == department_id
        ).values(lead_user_id=None))
    if removed:
        await connection.execute(update(users).where(users.c.id.in_(removed)).values(
            department_id=None, updated_at=datetime.now(UTC)
        ))
    if requested:
        await connection.execute(update(departments).where(
            departments.c.id != department_id,
            departments.c.lead_user_id.in_(requested),
        ).values(lead_user_id=None))
        await connection.execute(update(users).where(users.c.id.in_(requested)).values(
            department_id=department_id, updated_at=datetime.now(UTC)
        ))
        other_department_chat_ids = select(chats.c.id).where(
            chats.c.context_type == "department",
            chats.c.context_id != department_id,
            chats.c.deleted_at.is_(None),
        )
        await connection.execute(delete(chat_members).where(
            chat_members.c.chat_id.in_(other_department_chat_ids),
            chat_members.c.user_id.in_(requested),
        ))
    now = datetime.now(UTC)
    chat_id = await connection.scalar(select(chats.c.id).where(
        chats.c.context_type == "department", chats.c.context_id == department_id,
        chats.c.deleted_at.is_(None),
    ))
    if chat_id is None:
        chat_id = uuid4()
        await connection.execute(insert(chats).values(
            id=chat_id, kind="group", direct_key=None,
            description="Служебная группа подразделения. Состав обновляется автоматически.",
            title=department["name"], context_type="department", context_id=department_id,
            created_by_user_id=actor.id, created_at=now, updated_at=now,
            deleted_at=None, deleted_by_user_id=None,
        ))
    await connection.execute(delete(chat_members).where(chat_members.c.chat_id == chat_id))
    if requested:
        await connection.execute(insert(chat_members).values([{
            "chat_id": chat_id, "user_id": member_id, "member_role": "member",
            "permissions": {
                "send_messages": True,
                "upload_files": True,
                "add_members": False,
                "remove_members": False,
                "manage_messages": False,
                "manage_chat": False,
            },
            "joined_at": now, "muted_until": None,
        } for member_id in requested]))
    await _audit(connection, actor, "department.members_updated", "department", department_id, {
        "before": [str(value) for value in sorted(previous)],
        "after": [str(value) for value in sorted(requested)],
    })
    return await _department_response(connection, department_id)


async def _validate_access_subject(
    connection: AsyncConnection,
    subject_type: str,
    subject_key: str,
) -> None:
    if subject_type == "role":
        if subject_key not in {"admin", "manager", "employee"}:
            raise DirectoryServiceError(422, "Role cannot be configured")
        return
    try:
        subject_id = UUID(subject_key)
    except ValueError as error:
        raise DirectoryServiceError(422, "Access subject is invalid") from error
    table = (
        departments
        if subject_type == "department"
        else positions
        if subject_type == "position"
        else users
    )
    if await connection.scalar(select(table.c.id).where(table.c.id == subject_id)) is None:
        raise DirectoryServiceError(404, "Access subject was not found")


async def set_module_access_rule(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    subject_type: str,
    subject_key: str,
    module_key: str,
    payload: ModuleAccessRuleUpdateRequest,
) -> ModuleAccessRuleResponse:
    _require_admin(actor)
    if subject_type not in {"role", "department", "position", "user"}:
        raise DirectoryServiceError(422, "Access subject type is invalid")
    if module_key not in MODULE_KEYS:
        raise DirectoryServiceError(422, "Module is invalid")
    ensure_licensed_module(connection, module_key, "view")
    await _validate_access_subject(connection, subject_type, subject_key)
    now = datetime.now(UTC)
    values = {
        "permissions": normalize_permissions(payload.permissions.model_dump()),
        "created_by_user_id": actor.id,
        "updated_at": now,
    }
    row = (
        (
            await connection.execute(
                pg_insert(module_access_rules)
                .values(
                    id=uuid4(),
                    subject_type=subject_type,
                    subject_key=subject_key,
                    module_key=module_key,
                    created_at=now,
                    **values,
                )
                .on_conflict_do_update(
                    constraint="uq_core_module_access_rule_subject_module",
                    set_=values,
                )
                .returning(module_access_rules)
            )
        )
        .mappings()
        .one()
    )
    await _audit(
        connection,
        actor,
        "module_access_rule.updated",
        "module_access_rule",
        row["id"],
        {
            "subjectType": subject_type,
            "subjectKey": subject_key,
            "moduleKey": module_key,
            "permissions": values["permissions"],
        },
    )
    return _module_access_rule(row)


async def set_regional_assistant_access(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    enabled: bool,
) -> list[ModuleAccessRuleResponse]:
    """Update all verified regional departments in the request transaction."""
    _require_admin(actor)
    scope_column = departments.c.get("scope")
    if scope_column is None:
        raise DirectoryServiceError(409, "Department scope migration is not available")
    regional_ids = (
        await connection.execute(select(departments.c.id).where(scope_column == "regional"))
    ).scalars().all()
    if not regional_ids:
        raise DirectoryServiceError(409, "No regional departments are configured")
    permissions = ModulePermissionSet(
        view=enabled, create=enabled, edit=enabled, approve=enabled, admin=False
    )
    payload = ModuleAccessRuleUpdateRequest(permissions=permissions)
    return [
        await set_module_access_rule(
            connection, actor, "department", str(department_id), "assistant", payload
        )
        for department_id in regional_ids
    ]


async def delete_module_access_rule(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    subject_type: str,
    subject_key: str,
    module_key: str,
) -> None:
    _require_admin(actor)
    existing = (
        (
            await connection.execute(
                select(module_access_rules).where(
                    module_access_rules.c.subject_type == subject_type,
                    module_access_rules.c.subject_key == subject_key,
                    module_access_rules.c.module_key == module_key,
                )
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        return
    await connection.execute(
        delete(module_access_rules).where(module_access_rules.c.id == existing["id"])
    )
    await _audit(
        connection,
        actor,
        "module_access_rule.deleted",
        "module_access_rule",
        existing["id"],
        {"subjectType": subject_type, "subjectKey": subject_key, "moduleKey": module_key},
    )


async def create_position(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    payload: PositionCreateRequest,
) -> PositionResponse:
    _require_admin(actor)
    duplicate = await connection.scalar(
        select(positions.c.id).where(func.lower(positions.c.name) == payload.name.lower())
    )
    if duplicate is not None:
        raise DirectoryServiceError(409, "Position name already exists")
    position_id = uuid4()
    now = datetime.now(UTC)
    await connection.execute(
        insert(positions).values(
            id=position_id,
            name=payload.name,
            is_active=True,
            sort_order=payload.sort_order,
            source="workspace",
            aliases=[],
            created_at=now,
            updated_at=now,
        )
    )
    await _audit(
        connection,
        actor,
        "position.created",
        "position",
        position_id,
        {"name": payload.name, "sortOrder": payload.sort_order},
    )
    return await _position_response(connection, position_id)


async def update_position(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    position_id: UUID,
    payload: PositionUpdateRequest,
) -> PositionResponse:
    _require_admin(actor)
    existing = (
        (
            await connection.execute(
                select(positions).where(positions.c.id == position_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise DirectoryServiceError(404, "Position was not found")
    values: dict[str, Any] = {"updated_at": datetime.now(UTC)}
    if payload.name is not None and payload.name != existing["name"]:
        duplicate = await connection.scalar(
            select(positions.c.id).where(
                func.lower(positions.c.name) == payload.name.lower(),
                positions.c.id != position_id,
            )
        )
        if duplicate is not None:
            raise DirectoryServiceError(409, "Position name already exists")
        values["name"] = payload.name
    if payload.is_active is not None:
        values["is_active"] = payload.is_active
    if payload.can_reopen_completed_tasks is not None:
        values["can_reopen_completed_tasks"] = payload.can_reopen_completed_tasks
    if payload.sort_order is not None:
        values["sort_order"] = payload.sort_order
    await connection.execute(
        update(positions).where(positions.c.id == position_id).values(**values)
    )
    if "name" in values:
        await connection.execute(
            update(users)
            .where(users.c.position_id == position_id)
            .values(job_title=values["name"], updated_at=values["updated_at"])
        )
    await _audit(
        connection,
        actor,
        "position.updated",
        "position",
        position_id,
        {
            "before": {
                "name": existing["name"],
                "isActive": existing["is_active"],
                "sortOrder": existing["sort_order"],
                "canReopenCompletedTasks": existing["can_reopen_completed_tasks"],
            },
            "after": {
                "name": values.get("name", existing["name"]),
                "isActive": values.get("is_active", existing["is_active"]),
                "sortOrder": values.get("sort_order", existing["sort_order"]),
                "canReopenCompletedTasks": values.get(
                    "can_reopen_completed_tasks", existing["can_reopen_completed_tasks"],
                ),
            },
        },
    )
    return await _position_response(connection, position_id)


async def delete_position(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    position_id: UUID,
) -> int:
    """Remove a position and clear its assignment from every employee."""
    _require_admin(actor)
    existing = (
        (
            await connection.execute(
                select(positions).where(positions.c.id == position_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise DirectoryServiceError(404, "Position was not found")

    now = datetime.now(UTC)
    detached = await connection.execute(
        update(users)
        .where(users.c.position_id == position_id)
        .values(position_id=None, job_title=None, updated_at=now)
    )
    detached_count = detached.rowcount or 0
    await connection.execute(delete(positions).where(positions.c.id == position_id))
    await _audit(
        connection,
        actor,
        "position.deleted",
        "position",
        position_id,
        {"name": existing["name"], "detachedUsersCount": detached_count},
    )
    return detached_count


async def _validated_position_name(
    connection: AsyncConnection, position_id: UUID | None,
) -> str | None:
    if position_id is None:
        return None
    position = (
        (await connection.execute(
            select(positions.c.name).where(
                positions.c.id == position_id, positions.c.is_active.is_(True),
            )
        )).mappings().first()
    )
    if position is None:
        raise DirectoryServiceError(422, "Position is not active or does not exist")
    return str(position["name"])


async def _validate_department(
    connection: AsyncConnection, department_id: UUID | None,
) -> None:
    if department_id is not None and await connection.scalar(
        select(departments.c.id).where(departments.c.id == department_id)
    ) is None:
        raise DirectoryServiceError(422, "Department does not exist")


async def update_employee_access(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    employee_id: UUID,
    payload: EmployeeAccessUpdateRequest,
) -> DirectoryEmployeeResponse:
    _require_admin(actor)
    employee = (
        (await connection.execute(select(users).where(users.c.id == employee_id).with_for_update()))
        .mappings()
        .first()
    )
    if employee is None:
        raise DirectoryServiceError(404, "Employee was not found")
    if employee["role"] == "superadmin" and actor.role != "superadmin":
        raise DirectoryServiceError(403, "Only a superadmin can edit a superadmin")
    if employee_id == actor.id and payload.role != actor.role:
        raise DirectoryServiceError(409, "You cannot change your own role")
    if payload.direct_manager_user_id == employee_id:
        raise DirectoryServiceError(422, "Employee cannot be their own direct manager")
    if payload.direct_manager_user_id is not None:
        manager = (
            (
                await connection.execute(
                    select(users.c.id, users.c.status).where(
                        users.c.id == payload.direct_manager_user_id
                    )
                )
            )
            .mappings()
            .first()
        )
        if manager is None or manager["status"] != "active":
            raise DirectoryServiceError(422, "Direct manager must be an active employee")

    position_name = await _validated_position_name(connection, payload.position_id)
    await _validate_department(connection, payload.department_id)
    now = datetime.now(UTC)
    if employee["department_id"] != payload.department_id:
        await connection.execute(update(departments).where(
            departments.c.lead_user_id == employee_id
        ).values(lead_user_id=None))
    await connection.execute(
        update(users)
        .where(users.c.id == employee_id)
        .values(
            role=payload.role,
            department_id=payload.department_id,
            position_id=payload.position_id,
            job_title=position_name,
            direct_manager_user_id=payload.direct_manager_user_id,
            updated_at=now,
        )
    )
    await _audit(
        connection,
        actor,
        "employee.access_updated",
        "user",
        employee_id,
        {
            "before": {
                "role": employee["role"],
                "departmentId": (
                    str(employee["department_id"]) if employee["department_id"] else None
                ),
                "positionId": str(employee["position_id"]) if employee["position_id"] else None,
            },
            "after": {
                "role": payload.role,
                "departmentId": (str(payload.department_id) if payload.department_id else None),
                "positionId": str(payload.position_id) if payload.position_id else None,
                "directManagerUserId": str(payload.direct_manager_user_id)
                if payload.direct_manager_user_id
                else None,
            },
        },
    )
    return DirectoryEmployeeResponse(
        id=str(employee_id),
        username=employee["username"],
        name=employee["full_name"],
        role=payload.role,
        department_id=str(payload.department_id) if payload.department_id else None,
        position_id=str(payload.position_id) if payload.position_id else None,
        job_title=position_name,
        status=employee["status"],
        avatar_version=(
            employee["avatar_updated_at"].isoformat() if employee.get("avatar_updated_at") else None
        ),
        direct_manager_user_id=(
            str(payload.direct_manager_user_id) if payload.direct_manager_user_id else None
        ),
    )


async def update_own_superadmin_organization(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    payload: SelfSuperadminOrganizationUpdateRequest,
) -> DirectoryEmployeeResponse:
    if actor.role != "superadmin":
        raise DirectoryServiceError(403, "Superadmin role required")
    employee = (
        (await connection.execute(select(users).where(users.c.id == actor.id).with_for_update()))
        .mappings()
        .first()
    )
    if employee is None:
        raise DirectoryServiceError(404, "Employee was not found")
    if employee["role"] != "superadmin":
        raise DirectoryServiceError(403, "Superadmin role required")

    position_name = await _validated_position_name(connection, payload.position_id)
    await _validate_department(connection, payload.department_id)
    changed = (
        employee["position_id"] != payload.position_id
        or employee["department_id"] != payload.department_id
        or employee["job_title"] != position_name
    )
    if changed:
        if employee["department_id"] != payload.department_id:
            await connection.execute(
                update(departments).where(departments.c.lead_user_id == actor.id)
                .values(lead_user_id=None)
            )
        await connection.execute(
            update(users).where(users.c.id == actor.id).values(
                position_id=payload.position_id,
                department_id=payload.department_id,
                job_title=position_name,
                updated_at=datetime.now(UTC),
            )
        )
        await _audit(
            connection, actor, "employee.own_organization_updated", "user", actor.id,
            {
                "before": {
                    "positionId": str(employee["position_id"]) if employee["position_id"] else None,
                    "departmentId": (
                        str(employee["department_id"]) if employee["department_id"] else None
                    ),
                },
                "after": {
                    "positionId": str(payload.position_id) if payload.position_id else None,
                    "departmentId": str(payload.department_id) if payload.department_id else None,
                },
            },
        )
    return DirectoryEmployeeResponse(
        id=str(actor.id),
        username=employee["username"],
        name=employee["full_name"],
        role="superadmin",
        department_id=str(payload.department_id) if payload.department_id else None,
        position_id=str(payload.position_id) if payload.position_id else None,
        job_title=position_name,
        status=employee["status"],
        avatar_version=(
            employee["avatar_updated_at"].isoformat() if employee.get("avatar_updated_at") else None
        ),
        direct_manager_user_id=(
            str(employee["direct_manager_user_id"])
            if employee["direct_manager_user_id"] else None
        ),
    )


async def update_employee_status(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    employee_id: UUID,
    payload: EmployeeStatusUpdateRequest,
) -> DirectoryEmployeeResponse:
    if payload.status == "archived":
        if not await can_terminate_employees(connection, actor):
            raise DirectoryServiceError(403, "Employee termination permission required")
    else:
        _require_admin(actor)
    employee = (
        (await connection.execute(select(users).where(users.c.id == employee_id).with_for_update()))
        .mappings()
        .first()
    )
    if employee is None:
        raise DirectoryServiceError(404, "Employee was not found")
    if employee_id == actor.id:
        raise DirectoryServiceError(409, "You cannot change your own account status")
    if employee["role"] == "superadmin" and actor.role != "superadmin":
        raise DirectoryServiceError(403, "Only a superadmin can manage a superadmin")
    if employee["role"] == "admin" and actor.role != "superadmin":
        raise DirectoryServiceError(403, "Only a superadmin can manage an administrator")
    if employee["role"] == "superadmin" and payload.status != "active":
        active_superadmins = int(
            await connection.scalar(
                select(func.count(users.c.id)).where(
                    users.c.role == "superadmin",
                    users.c.status == "active",
                )
            )
            or 0
        )
        if active_superadmins <= 1:
            raise DirectoryServiceError(409, "The last active superadmin cannot be disabled")
    if payload.status == "active" and not employee["password_hash"]:
        raise DirectoryServiceError(
            409,
            "An account without an activated password cannot be restored; send a new invitation",
        )
    if employee["status"] == payload.status:
        raise DirectoryServiceError(409, "Employee already has this status")

    now = datetime.now(UTC)
    await connection.execute(
        update(users)
        .where(users.c.id == employee_id)
        .values(
            status=payload.status,
            failed_login_count=0,
            locked_until=None,
            updated_at=now,
        )
    )
    if payload.status != "active":
        if payload.status == "archived":
            await connection.execute(update(hr_employee_profiles).where(
                hr_employee_profiles.c.user_id == employee_id,
                hr_employee_profiles.c.employment_status == "active",
            ).values(
                employment_status="terminated",
                terminated_on=now.astimezone(ZoneInfo("Asia/Tashkent")).date(),
                termination_reason=payload.reason, updated_at=now,
            ))
        await connection.execute(update(departments).where(
            departments.c.lead_user_id == employee_id
        ).values(lead_user_id=None))
        await connection.execute(
            update(auth_sessions)
            .where(
                auth_sessions.c.user_id == employee_id,
                auth_sessions.c.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        await connection.execute(
            update(auth_invitations)
            .where(
                auth_invitations.c.user_id == employee_id,
                auth_invitations.c.accepted_at.is_(None),
                auth_invitations.c.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
    await _audit(
        connection,
        actor,
        "employee.status_updated",
        "user",
        employee_id,
        {
            "before": employee["status"],
            "after": payload.status,
            "reason": payload.reason,
            "sessionsRevoked": payload.status != "active",
        },
    )
    return DirectoryEmployeeResponse(
        id=str(employee_id),
        username=employee["username"],
        name=employee["full_name"],
        role=employee["role"],
        department_id=str(employee["department_id"]) if employee["department_id"] else None,
        position_id=str(employee["position_id"]) if employee["position_id"] else None,
        job_title=employee["job_title"],
        status=payload.status,
        avatar_version=(
            employee["avatar_updated_at"].isoformat() if employee.get("avatar_updated_at") else None
        ),
    )
