"""Independent project portfolio, work items and approval route."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import func, insert, or_, select, text, true, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql.elements import ColumnElement

from .access_control import ensure_module_action
from .auth import AuthenticatedUser
from .payment_routes import is_payment_deputy
from .position_policy import is_executive_leader
from .project_hub_schemas import (
    PaymentItemOption,
    PaymentProjectOption,
    PaymentProjectTargets,
    PaymentWorkstreamOption,
    ProjectFundingAction,
    ProjectFundingActionResponse,
    ProjectFundingResponse,
    ProjectFundingWrite,
    ProjectHubOverview,
    ProjectHubResponse,
    ProjectHubWrite,
    ProjectWorkActionResponse,
    ProjectWorkCommentWrite,
    ProjectWorkItemResponse,
    ProjectWorkItemWrite,
    ProjectWorkStatusWrite,
    ProjectWorkstreamResponse,
    ProjectWorkstreamWrite,
)
from .repository import (
    WorkspaceRepositoryError,
    _attachment,
    _sync_context_chat,
    _upsert_notification,
    create_calendar_event,
)
from .tables import (
    attachments,
    audit_events,
    calendar_events,
    chat_members,
    chats,
    project_hub_item_actions,
    project_hub_item_assignees,
    project_hub_items,
    project_hub_people,
    project_hub_portfolio_viewers,
    project_hub_projects,
    project_hub_request_actions,
    project_hub_requests,
    project_hub_workstreams,
    project_payment_expenses,
    users,
    workspace_notifications,
)
from .workspace_schemas import ChatAvatarIconKey, CreateCalendarEventRequest

TZ = ZoneInfo("Asia/Tashkent")


def _admin(user: AuthenticatedUser) -> bool:
    return user.role in {"admin", "superadmin"}


async def _active_people(connection: AsyncConnection, values: list[str]) -> list[UUID]:
    try:
        ids = [UUID(value) for value in values]
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid employee identifier") from error
    if len(set(ids)) != len(ids):
        raise WorkspaceRepositoryError(422, "Employees must be unique")
    if not ids:
        return []
    found = set(
        (
            await connection.execute(
                select(users.c.id).where(users.c.id.in_(ids), users.c.status == "active")
            )
        ).scalars()
    )
    if found != set(ids):
        raise WorkspaceRepositoryError(422, "Every selected employee must be active")
    return ids


async def _project_people(
    connection: AsyncConnection, project_id: UUID
) -> tuple[list[UUID], list[UUID]]:
    rows = (
        (
            await connection.execute(
                select(project_hub_people)
                .where(project_hub_people.c.project_id == project_id)
                .order_by(project_hub_people.c.sort_order)
            )
        )
        .mappings()
        .all()
    )
    return (
        [row["user_id"] for row in rows if row["kind"] == "responsible"],
        [row["user_id"] for row in rows if row["kind"] == "approver"],
    )


async def _project_row(
    connection: AsyncConnection, project_id: UUID, *, lock: bool = False
) -> RowMapping:
    statement = select(project_hub_projects).where(project_hub_projects.c.id == project_id)
    if lock:
        statement = statement.with_for_update()
    row = (await connection.execute(statement)).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Project was not found")
    return row


def _can_view_all_projects(user: AuthenticatedUser) -> bool:
    return (
        _admin(user)
        or is_executive_leader(user.job_title)
        or (user.job_title or "").strip().casefold() == "bosh hisobchi"
    )


def project_portfolio_condition(user: AuthenticatedUser) -> ColumnElement[bool]:
    if _can_view_all_projects(user):
        return true()
    responsible = select(project_hub_people.c.user_id).where(
        project_hub_people.c.project_id == project_hub_projects.c.id,
        project_hub_people.c.user_id == user.id,
        project_hub_people.c.kind == "responsible",
    ).correlate(project_hub_projects).exists()
    viewer = select(project_hub_portfolio_viewers.c.user_id).where(
        project_hub_portfolio_viewers.c.user_id == user.id,
    ).exists()
    return or_(project_hub_projects.c.manager_user_id == user.id, responsible, viewer)


async def grant_project_portfolio_access(
    connection: AsyncConnection,
    actor: AuthenticatedUser,
    user_ids: set[UUID],
    *,
    expected_new: int | None = None,
) -> list[UUID]:
    """Preview or grant named viewing of the project portfolio."""
    if not _admin(actor):
        raise WorkspaceRepositoryError(403, "Доступ к портфелю настраивает администратор")
    await ensure_module_action(connection, actor, "project_hub", "view")
    await _active_people(connection, [str(user_id) for user_id in sorted(user_ids)])
    if expected_new is not None:
        await connection.execute(text(
            "LOCK TABLE project_hub_portfolio_viewers IN SHARE ROW EXCLUSIVE MODE",
        ))
    existing = (await connection.scalars(select(project_hub_portfolio_viewers.c.user_id).where(
        project_hub_portfolio_viewers.c.user_id.in_(user_ids),
    ))).all()
    missing = sorted(user_ids.difference(existing))
    if expected_new is None:
        return missing
    if len(missing) != expected_new:
        raise WorkspaceRepositoryError(
            409, f"Ожидалось новых разрешений: {expected_new}. Найдено: {len(missing)}.",
        )
    if missing:
        now = datetime.now(UTC)
        await connection.execute(insert(project_hub_portfolio_viewers), [
            {"user_id": user_id, "granted_by_user_id": actor.id, "granted_at": now}
            for user_id in missing
        ])
        await connection.execute(insert(audit_events), [
            {
                "id": uuid4(), "actor_user_id": actor.id,
                "action": "project_hub.portfolio_view_access", "target_type": "user",
                "target_id": user_id, "created_at": now, "details": {"permission": "view"},
            }
            for user_id in missing
        ])
    return missing


async def _can_view_project_portfolio(
    connection: AsyncConnection, user: AuthenticatedUser, row: RowMapping
) -> bool:
    if _can_view_all_projects(user) or user.id == row["manager_user_id"]:
        return True
    return await connection.scalar(select(project_hub_projects.c.id).where(
        project_hub_projects.c.id == row["id"], project_portfolio_condition(user)
    )) is not None


def project_can_edit(user: AuthenticatedUser, row: RowMapping) -> bool:
    return _admin(user) or user.id == row["manager_user_id"]


async def require_portfolio_project(
    connection: AsyncConnection, user: AuthenticatedUser, project_id: UUID, *,
    edit: bool = False, lock: bool = False,
) -> RowMapping:
    row = await _project_row(connection, project_id, lock=lock)
    if not await _can_view_project_portfolio(connection, user, row):
        raise WorkspaceRepositoryError(404, "Project was not found")
    if edit and not project_can_edit(user, row):
        raise WorkspaceRepositoryError(403, "Only the project manager may change this project")
    return row


async def _can_view_project(
    connection: AsyncConnection, user: AuthenticatedUser, row: RowMapping
) -> bool:
    if _admin(user) or row["access_status"] == "open":
        return True
    if user.id in {row["manager_user_id"], row["created_by_user_id"]}:
        return True
    person = await connection.scalar(
        select(project_hub_people.c.user_id)
        .where(
            project_hub_people.c.project_id == row["id"],
            project_hub_people.c.user_id == user.id,
        )
        .limit(1)
    )
    if person is not None:
        return True
    assigned = await connection.scalar(
        select(project_hub_item_assignees.c.user_id)
        .select_from(
            project_hub_item_assignees.join(
                project_hub_items, project_hub_items.c.id == project_hub_item_assignees.c.item_id
            )
        )
        .where(
            project_hub_items.c.project_id == row["id"],
            project_hub_item_assignees.c.user_id == user.id,
        )
        .limit(1)
    )
    if assigned is not None:
        return True
    return bool(
        await connection.scalar(
            select(project_hub_requests.c.id)
            .where(
                project_hub_requests.c.project_id == row["id"],
                or_(
                    project_hub_requests.c.requester_user_id == user.id,
                    project_hub_requests.c.approver_ids.contains([str(user.id)]),
                ),
            )
            .limit(1)
        )
    )


async def _can_link_payment_project(
    connection: AsyncConnection, user: AuthenticatedUser, row: RowMapping,
) -> bool:
    return _can_view_all_projects(user) or await _can_view_project(connection, user, row)


async def load_payment_project_targets(
    connection: AsyncConnection, user: AuthenticatedUser, *, include_completed: bool = True,
) -> PaymentProjectTargets:
    """Return linkable projects, including completed ones for final payments."""
    project_query = select(project_hub_projects).order_by(
        project_hub_projects.c.lifecycle_status, project_hub_projects.c.updated_at.desc(),
    )
    if not include_completed:
        project_query = project_query.where(project_hub_projects.c.lifecycle_status == "active")
    can_view = _can_link_payment_project if include_completed else _can_view_project
    projects = [
        row for row in (await connection.execute(project_query)).mappings()
        if await can_view(connection, user, row)
    ]
    if not projects:
        return PaymentProjectTargets(projects=[], workstreams=[], items=[])
    project_ids = [row["id"] for row in projects]
    workstreams = (await connection.execute(select(project_hub_workstreams)
        .where(project_hub_workstreams.c.project_id.in_(project_ids))
        .order_by(project_hub_workstreams.c.sort_order, project_hub_workstreams.c.created_at)
    )).mappings().all()
    items = (await connection.execute(select(project_hub_items).where(
        project_hub_items.c.workstream_id.in_([row["id"] for row in workstreams]),
        project_hub_items.c.project_id.in_(project_ids),
        project_hub_items.c.status != "cancelled",
    ).order_by(project_hub_items.c.due_at.nulls_last()))).mappings().all()
    from .project_budget_service import article_choices

    return PaymentProjectTargets(
        budget_articles=await article_choices(connection, project_ids),
        projects=[
            PaymentProjectOption(
                id=str(row["id"]), code=row["code"], title=row["title"],
                lifecycle_status=row["lifecycle_status"], access_status=row["access_status"],
                payment_approver_user_ids=row["payment_approver_user_ids"],
            )
            for row in projects
        ],
        workstreams=[
            PaymentWorkstreamOption(
                id=str(row["id"]), project_id=str(row["project_id"]), title=row["title"],
            )
            for row in workstreams
        ],
        items=[
            PaymentItemOption(
                id=str(row["id"]), project_id=str(row["project_id"]),
                workstream_id=str(row["workstream_id"]), kind=row["kind"], title=row["title"],
            )
            for row in items
        ],
    )


async def validate_payment_project_link(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: str | None,
    workstream_id: str | None,
    item_id: str | None,
    *,
    retaining_link: bool = False,
) -> tuple[str, str]:
    """Validate the hierarchy and return authoritative project title and code."""
    if not project_id:
        if workstream_id or item_id:
            raise WorkspaceRepositoryError(422, "A project is required for the selected direction")
        return "", ""
    try:
        project_uuid = UUID(project_id)
        workstream_uuid = UUID(workstream_id) if workstream_id else None
        item_uuid = UUID(item_id) if item_id else None
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid project link identifier") from error
    project = await _project_row(connection, project_uuid)
    if not await _can_link_payment_project(connection, user, project):
        raise WorkspaceRepositoryError(403, "Project is not accessible")
    if workstream_uuid is None:
        has_directions = await connection.scalar(
            select(project_hub_workstreams.c.id)
            .where(project_hub_workstreams.c.project_id == project_uuid)
            .limit(1)
        )
        if item_uuid or (
            not retaining_link and (has_directions or project["lifecycle_status"] != "completed")
        ):
            raise WorkspaceRepositoryError(422, "Выберите направление проекта")
        return str(project["title"]), str(project["code"])
    workstream = await connection.scalar(
        select(project_hub_workstreams.c.id).where(
            project_hub_workstreams.c.id == workstream_uuid,
            project_hub_workstreams.c.project_id == project_uuid,
        )
    )
    if workstream is None:
        raise WorkspaceRepositoryError(422, "Direction does not belong to the project")
    if item_uuid is not None:
        item_query = select(project_hub_items.c.id).where(
            project_hub_items.c.id == item_uuid,
            project_hub_items.c.project_id == project_uuid,
            project_hub_items.c.workstream_id == workstream_uuid,
        )
        if not retaining_link:
            item_query = item_query.where(project_hub_items.c.status != "cancelled")
        item = await connection.scalar(item_query)
        if item is None:
            raise WorkspaceRepositoryError(422, "Work does not belong to the direction")
    return str(project["title"]), str(project["code"])


async def visible_employee_project_summaries(
    connection: AsyncConnection,
    viewer: AuthenticatedUser,
    employee_id: UUID,
) -> list[tuple[str, str, tuple[str, ...]]]:
    """Active project roles for one employee, filtered by the viewer's object access."""
    member_rows = (
        await connection.execute(
            select(project_hub_people.c.project_id, project_hub_people.c.kind)
            .where(project_hub_people.c.user_id == employee_id)
        )
    ).all()
    roles_by_project: dict[UUID, set[str]] = {}
    for project_id, kind in member_rows:
        label = {"responsible": "ответственный", "approver": "согласующий"}.get(
            kind, "участник"
        )
        roles_by_project.setdefault(project_id, set()).add(label)
    assigned_ids = set(
        (
            await connection.execute(
                select(project_hub_items.c.project_id)
                .select_from(
                    project_hub_items.join(
                        project_hub_item_assignees,
                        project_hub_items.c.id == project_hub_item_assignees.c.item_id,
                    )
                )
                .where(project_hub_item_assignees.c.user_id == employee_id)
                .distinct()
            )
        ).scalars()
    )
    project_ids = set(roles_by_project) | assigned_ids
    project_rows = (
        (
            await connection.execute(
                select(
                    project_hub_projects.c.id,
                    project_hub_projects.c.code,
                    project_hub_projects.c.title,
                    project_hub_projects.c.manager_user_id,
                    project_hub_projects.c.created_by_user_id,
                    project_hub_projects.c.access_status,
                )
                .where(
                    project_hub_projects.c.lifecycle_status == "active",
                    or_(
                        project_hub_projects.c.manager_user_id == employee_id,
                        project_hub_projects.c.id.in_(project_ids),
                    ),
                )
                .order_by(project_hub_projects.c.updated_at.desc())
                .limit(100)
            )
        )
        .mappings()
        .all()
    )
    visible: list[tuple[str, str, tuple[str, ...]]] = []
    for row in project_rows:
        if not await _can_view_project_portfolio(connection, viewer, row):
            continue
        roles = roles_by_project.get(row["id"], set()).copy()
        if row["manager_user_id"] == employee_id:
            roles.add("руководитель")
        if row["id"] in assigned_ids:
            roles.add("исполнитель задач")
        visible.append((row["code"], row["title"], tuple(sorted(roles))))
        if len(visible) == 8:
            break
    return visible


async def _require_project(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: UUID,
    *,
    edit: bool = False,
    lock: bool = False,
) -> RowMapping:
    row = await _project_row(connection, project_id, lock=lock)
    if not await _can_view_project(connection, user, row):
        raise WorkspaceRepositoryError(404, "Project was not found")
    if edit and not project_can_edit(user, row):
        raise WorkspaceRepositoryError(403, "Only the project manager may change this project")
    return row


async def _replace_people(
    connection: AsyncConnection, project_id: UUID, kind: str, ids: list[UUID]
) -> None:
    await connection.execute(
        project_hub_people.delete().where(
            project_hub_people.c.project_id == project_id,
            project_hub_people.c.kind == kind,
        )
    )
    if ids:
        await connection.execute(
            insert(project_hub_people),
            [
                {"project_id": project_id, "user_id": user_id, "kind": kind, "sort_order": index}
                for index, user_id in enumerate(ids)
            ],
        )


async def _sync_project_chat(
    connection: AsyncConnection, row: RowMapping,
    avatar_icon_key: ChatAvatarIconKey | None = None,
) -> UUID:
    responsible, approvers = await _project_people(connection, row["id"])
    assignees = (await connection.execute(
        select(project_hub_item_assignees.c.user_id).select_from(
            project_hub_item_assignees.join(
                project_hub_items, project_hub_items.c.id == project_hub_item_assignees.c.item_id
            )
        ).where(project_hub_items.c.project_id == row["id"])
    )).scalars().all()
    return await _sync_context_chat(
        connection, context_type="project_hub", context_id=row["id"],
        title=row["title"], description=row["description"],
        owner_user_id=row["created_by_user_id"],
        member_user_ids=[row["manager_user_id"], *responsible, *approvers, *assignees],
        avatar_icon_key=avatar_icon_key,
    )


async def _project_response(
    connection: AsyncConnection, user: AuthenticatedUser, row: RowMapping
) -> ProjectHubResponse:
    responsible, approvers = await _project_people(connection, row["id"])
    chat_query = select(chats.c.id).where(
        chats.c.context_type == "project_hub", chats.c.context_id == row["id"],
        chats.c.deleted_at.is_(None),
    )
    if not (_admin(user) or is_executive_leader(user.job_title)):
        chat_query = chat_query.where(chats.c.id.in_(
            select(chat_members.c.chat_id).where(chat_members.c.user_id == user.id)
        ))
    chat_id = await connection.scalar(chat_query)
    approved = await connection.scalar(
        select(func.coalesce(func.sum(project_hub_requests.c.amount), 0)).where(
            project_hub_requests.c.project_id == row["id"],
            project_hub_requests.c.status == "approved",
        )
    )
    return ProjectHubResponse(
        id=str(row["id"]),
        chat_id=str(chat_id) if chat_id else None,
        code=row["code"],
        title=row["title"],
        description=row["description"],
        manager_user_id=str(row["manager_user_id"]),
        responsible_user_ids=[str(value) for value in responsible],
        approver_user_ids=[str(value) for value in approvers],
        payment_approver_user_ids=row["payment_approver_user_ids"],
        start_date=row["start_date"],
        end_date=row["end_date"],
        budget=row["budget"],
        currency=row["currency"],
        access_status=row["access_status"],
        lifecycle_status=row["lifecycle_status"],
        created_by_user_id=str(row["created_by_user_id"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        approved_amount=int(approved or 0),
        can_edit=project_can_edit(user, row),
    )


async def change_project_budget(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project: RowMapping,
    budget: int,
    currency: str,
) -> None:
    # Callers hold the project row lock for the update and audit insert.
    previous_budget, previous_currency = project["budget"], project["currency"]
    if (budget, currency) == (previous_budget, previous_currency):
        return
    if user.id != project["manager_user_id"]:
        raise WorkspaceRepositoryError(403, "Бюджет может изменить только руководитель проекта")
    project_id = project["id"]
    approved_total = await connection.scalar(
        select(func.coalesce(func.sum(project_hub_requests.c.amount), 0)).where(
            project_hub_requests.c.project_id == project_id,
            project_hub_requests.c.status == "approved",
        )
    )
    if int(approved_total or 0) > budget:
        raise WorkspaceRepositoryError(409, "Бюджет не может быть ниже согласованной суммы")
    if currency != previous_currency:
        has_expenses = await connection.scalar(
            select(project_payment_expenses.c.id)
            .where(project_payment_expenses.c.project_id == project_id)
            .limit(1)
        )
        if approved_total or has_expenses:
            raise WorkspaceRepositoryError(
                409, "Валюту нельзя изменить после согласования или учёта оплат",
            )
    now = datetime.now(UTC)
    await connection.execute(update(project_hub_projects)
        .where(project_hub_projects.c.id == project_id)
        .values(budget=budget, currency=currency, updated_at=now))
    await connection.execute(insert(audit_events).values(
        id=uuid4(), actor_user_id=user.id, action="project_budget.plan_updated",
        target_type="project_hub", target_id=project_id, created_at=now,
        details={
            "actorName": user.full_name,
            "before": {"budget": previous_budget, "currency": previous_currency},
            "after": {"budget": budget, "currency": currency},
        },
    ))


async def save_project(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    payload: ProjectHubWrite,
    project_id: UUID | None = None,
) -> ProjectHubResponse:
    if project_id is None and user.role not in {"manager", "admin", "superadmin"}:
        raise WorkspaceRepositoryError(403, "Only managers can create projects")
    existing = None
    if project_id is not None:
        existing = await _require_project(connection, user, project_id, edit=True, lock=True)
    manager = (await _active_people(connection, [payload.manager_user_id]))[0]
    responsible = await _active_people(connection, payload.responsible_user_ids)
    approvers = await _active_people(connection, payload.approver_user_ids)
    payment_approvers = (
        payload.payment_approver_user_ids
        if "payment_approver_user_ids" in payload.model_fields_set or existing is None
        else existing["payment_approver_user_ids"]
    )
    if payment_approvers:
        ids = await _active_people(connection, payment_approvers)
        payment_approvers = [str(value) for value in ids]
        titles = (await connection.execute(
            select(users.c.job_title).where(users.c.id.in_(ids))
        )).scalars().all()
        if not all(is_payment_deputy(title) for title in titles):
            raise WorkspaceRepositoryError(422, "Выберите заместителей председателя")
    duplicate_query = select(project_hub_projects.c.id).where(
        func.lower(project_hub_projects.c.code) == payload.code.lower()
    )
    if project_id is not None:
        duplicate_query = duplicate_query.where(project_hub_projects.c.id != project_id)
    duplicate = await connection.scalar(duplicate_query)
    if duplicate is not None:
        raise WorkspaceRepositoryError(409, "Project code is already used")
    if existing is not None:
        # Older clients still send the plan with other project fields.
        await change_project_budget(
            connection, user, existing,
            payload.budget if "budget" in payload.model_fields_set else existing["budget"],
            payload.currency if "currency" in payload.model_fields_set else existing["currency"],
        )
    now = datetime.now(UTC)
    fields = dict(
        payment_approver_user_ids=payment_approvers,
        code=payload.code,
        title=payload.title,
        description=payload.description,
        manager_user_id=manager,
        start_date=payload.start_date,
        end_date=payload.end_date,
        access_status=payload.access_status,
        lifecycle_status=payload.lifecycle_status,
        updated_at=now,
    )
    if project_id is None:
        project_id = uuid4()
        await connection.execute(
            insert(project_hub_projects).values(
                id=project_id, created_by_user_id=user.id, created_at=now,
                budget=payload.budget, currency=payload.currency, **fields,
            )
        )
    else:
        await connection.execute(
            update(project_hub_projects)
            .where(project_hub_projects.c.id == project_id)
            .values(**fields)
        )
    await _replace_people(connection, project_id, "responsible", responsible)
    await _replace_people(connection, project_id, "approver", approvers)
    row = await _project_row(connection, project_id)
    await _sync_project_chat(connection, row, payload.chat_icon_key if existing is None else None)
    return await _project_response(connection, user, row)


def _workstream_response(row: RowMapping) -> ProjectWorkstreamResponse:
    return ProjectWorkstreamResponse(
        id=str(row["id"]),
        project_id=str(row["project_id"]),
        title=row["title"],
        description=row["description"],
        start_date=row["start_date"],
        end_date=row["end_date"],
        sort_order=row["sort_order"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


async def save_workstream(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: UUID,
    payload: ProjectWorkstreamWrite,
    workstream_id: UUID | None = None,
) -> ProjectWorkstreamResponse:
    project = await _require_project(connection, user, project_id, edit=True, lock=True)
    if project["lifecycle_status"] != "active":
        raise WorkspaceRepositoryError(409, "Completed projects cannot accept changes")
    if workstream_id is not None:
        existing = await connection.scalar(
            select(project_hub_workstreams.c.id).where(
                project_hub_workstreams.c.id == workstream_id,
                project_hub_workstreams.c.project_id == project_id,
            )
        )
        if existing is None:
            raise WorkspaceRepositoryError(404, "Workstream was not found")
    duplicate = select(project_hub_workstreams.c.id).where(
        project_hub_workstreams.c.project_id == project_id,
        func.lower(project_hub_workstreams.c.title) == payload.title.lower(),
    )
    if workstream_id is not None:
        duplicate = duplicate.where(project_hub_workstreams.c.id != workstream_id)
    if await connection.scalar(duplicate) is not None:
        raise WorkspaceRepositoryError(409, "Workstream name is already used")
    now = datetime.now(UTC)
    if workstream_id is None:
        workstream_id = uuid4()
        order = await connection.scalar(
            select(func.coalesce(func.max(project_hub_workstreams.c.sort_order), -1) + 1).where(
                project_hub_workstreams.c.project_id == project_id
            )
        )
        await connection.execute(
            insert(project_hub_workstreams).values(
                id=workstream_id,
                project_id=project_id,
                title=payload.title,
                description=payload.description,
                start_date=payload.start_date,
                end_date=payload.end_date,
                sort_order=order,
                created_by_user_id=user.id,
                created_at=now,
                updated_at=now,
            )
        )
    else:
        changes: dict[str, object] = {
            "title": payload.title,
            "description": payload.description,
            "updated_at": now,
        }
        # Older desktop builds do not send dates; editing a title must not erase them.
        if "start_date" in payload.model_fields_set:
            changes["start_date"] = payload.start_date
        if "end_date" in payload.model_fields_set:
            changes["end_date"] = payload.end_date
        await connection.execute(
            update(project_hub_workstreams)
            .where(project_hub_workstreams.c.id == workstream_id)
            .values(**changes)
        )
    row = (
        (
            await connection.execute(
                select(project_hub_workstreams).where(project_hub_workstreams.c.id == workstream_id)
            )
        )
        .mappings()
        .one()
    )
    return _workstream_response(row)


async def _item_response(
    connection: AsyncConnection, row: RowMapping, *, include_actions: bool = True
) -> ProjectWorkItemResponse:
    assignees = list(
        (
            await connection.execute(
                select(project_hub_item_assignees.c.user_id).where(
                    project_hub_item_assignees.c.item_id == row["id"]
                )
            )
        ).scalars()
    )
    counts = (
        await connection.execute(
            select(
                func.count(project_hub_requests.c.id),
                func.count(project_hub_requests.c.id).filter(
                    project_hub_requests.c.status == "approved"
                ),
            ).where(project_hub_requests.c.item_id == row["id"])
        )
    ).one()
    action_rows: list[RowMapping] = []
    if include_actions:
        action_rows = list(
            (
                await connection.execute(
                    select(project_hub_item_actions)
                    .where(project_hub_item_actions.c.item_id == row["id"])
                    .order_by(project_hub_item_actions.c.created_at, project_hub_item_actions.c.id)
                )
            ).mappings().all()
        )
    return ProjectWorkItemResponse(
        id=str(row["id"]),
        project_id=str(row["project_id"]),
        workstream_id=str(row["workstream_id"]),
        kind=row["kind"],
        schedule_pending=row["schedule_pending"],
        title=row["title"],
        description=row["description"],
        starts_at=row["starts_at"],
        due_at=row["due_at"],
        budget=row["budget"],
        status=row["status"],
        calendar_event_id=str(row["calendar_event_id"]) if row["calendar_event_id"] else None,
        assignee_user_ids=[str(value) for value in assignees],
        created_by_user_id=str(row["created_by_user_id"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        request_count=int(counts[0]),
        approved_request_count=int(counts[1]),
        actions=[
            ProjectWorkActionResponse(
                actor_user_id=str(action["actor_user_id"]),
                action=action["action"],
                from_status=action["from_status"],
                to_status=action["to_status"],
                comment=action["comment"],
                created_at=action["created_at"],
            )
            for action in action_rows
        ],
    )


async def save_item(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: UUID,
    payload: ProjectWorkItemWrite,
    item_id: UUID | None = None,
) -> ProjectWorkItemResponse:
    project = await _require_project(connection, user, project_id, edit=True, lock=True)
    if project["lifecycle_status"] != "active":
        raise WorkspaceRepositoryError(409, "Completed projects cannot accept new work")
    row = None
    if item_id is not None:
        row = (
            (
                await connection.execute(
                    select(project_hub_items).where(
                        project_hub_items.c.id == item_id,
                        project_hub_items.c.project_id == project_id,
                    )
                )
            )
            .mappings()
            .first()
        )
        if row is None:
            raise WorkspaceRepositoryError(404, "Work item was not found")
        if row["calendar_event_id"]:
            raise WorkspaceRepositoryError(409, "Published events must be edited in the calendar")
    if payload.workstream_id:
        try:
            workstream_id = UUID(payload.workstream_id)
        except ValueError as error:
            raise WorkspaceRepositoryError(422, "Invalid workstream") from error
        if (
            await connection.scalar(
                select(project_hub_workstreams.c.id).where(
                    project_hub_workstreams.c.id == workstream_id,
                    project_hub_workstreams.c.project_id == project_id,
                )
            )
            is None
        ):
            raise WorkspaceRepositoryError(404, "Project workstream was not found")
    elif row is not None:
        workstream_id = row["workstream_id"]
    else:
        legacy = (
            (
                await connection.execute(
                    select(project_hub_workstreams).where(
                        project_hub_workstreams.c.project_id == project_id,
                        project_hub_workstreams.c.title == "Ранее добавленные работы",
                    )
                )
            )
            .mappings()
            .first()
        )
        if legacy is None:
            created_legacy = await save_workstream(
                connection,
                user,
                project_id,
                ProjectWorkstreamWrite(title="Ранее добавленные работы"),
            )
            workstream_id = UUID(created_legacy.id)
        else:
            workstream_id = legacy["id"]
    assignees = await _active_people(connection, payload.assignee_user_ids)
    now = datetime.now(UTC)
    fields = dict(
        workstream_id=workstream_id,
        title=payload.title,
        description=payload.description,
        kind=payload.kind,
        schedule_pending=payload.schedule_pending,
        starts_at=payload.starts_at,
        due_at=payload.due_at,
        budget=payload.budget,
        updated_at=now,
    )
    if item_id is None:
        item_id = uuid4()
        await connection.execute(
            insert(project_hub_items).values(
                id=item_id,
                project_id=project_id,
                status="planned",
                calendar_event_id=None,
                created_by_user_id=user.id,
                created_at=now,
                **fields,
            )
        )
    else:
        await connection.execute(
            update(project_hub_items).where(project_hub_items.c.id == item_id).values(**fields)
        )
    await connection.execute(
        project_hub_item_assignees.delete().where(project_hub_item_assignees.c.item_id == item_id)
    )
    if assignees:
        await connection.execute(
            insert(project_hub_item_assignees),
            [{"item_id": item_id, "user_id": value} for value in assignees],
        )
    await _sync_project_chat(connection, project)
    row = (
        (
            await connection.execute(
                select(project_hub_items).where(project_hub_items.c.id == item_id)
            )
        )
        .mappings()
        .one()
    )
    return await _item_response(connection, row)


async def set_item_status(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: UUID,
    item_id: UUID,
    payload: ProjectWorkStatusWrite,
) -> ProjectWorkItemResponse:
    project = await _require_project(connection, user, project_id, edit=True, lock=True)
    if project["lifecycle_status"] != "active":
        raise WorkspaceRepositoryError(409, "Completed projects cannot change work status")
    row = (
        (
            await connection.execute(
                select(project_hub_items)
                .where(
                    project_hub_items.c.id == item_id,
                    project_hub_items.c.project_id == project_id,
                )
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Work item was not found")
    if payload.expected_status is not None and row["status"] != payload.expected_status:
        raise WorkspaceRepositoryError(409, "Work status changed. Refresh before trying again")
    if row["status"] == payload.status:
        return await _item_response(connection, row)
    comment = payload.comment.strip()
    if payload.status in {"cancelled", "rejected"} and not comment:
        raise WorkspaceRepositoryError(422, "Cancellation or rejection requires a reason")
    if payload.status == "rejected" and row["kind"] != "task":
        raise WorkspaceRepositoryError(422, "Only project tasks may be rejected")
    if payload.status == "cancelled" and row["calendar_event_id"]:
        await connection.execute(
            update(calendar_events)
            .where(calendar_events.c.id == row["calendar_event_id"])
            .values(status="cancelled", updated_at=datetime.now(UTC))
        )
        await connection.execute(
            update(workspace_notifications)
            .where(
                workspace_notifications.c.section == "calendar",
                workspace_notifications.c.entity_id == row["calendar_event_id"],
                workspace_notifications.c.resolved_at.is_(None),
            )
            .values(resolved_at=datetime.now(UTC))
        )
    if row["status"] == "cancelled" and row["calendar_event_id"] and payload.status != "cancelled":
        raise WorkspaceRepositoryError(409, "Cancelled calendar events cannot be reopened")
    now = datetime.now(UTC)
    await connection.execute(
        update(project_hub_items)
        .where(project_hub_items.c.id == item_id)
        .values(status=payload.status, updated_at=now)
    )
    await connection.execute(
        insert(project_hub_item_actions).values(
            id=uuid4(),
            item_id=item_id,
            actor_user_id=user.id,
            action="status",
            from_status=row["status"],
            to_status=payload.status,
            comment=comment or None,
            created_at=now,
        )
    )
    new_row = (
        (
            await connection.execute(
                select(project_hub_items).where(project_hub_items.c.id == item_id)
            )
        )
        .mappings()
        .one()
    )
    return await _item_response(connection, new_row)


async def add_item_comment(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: UUID,
    item_id: UUID,
    payload: ProjectWorkCommentWrite,
) -> ProjectWorkItemResponse:
    project = await _require_project(connection, user, project_id)
    row = (
        (
            await connection.execute(
                select(project_hub_items).where(
                    project_hub_items.c.id == item_id,
                    project_hub_items.c.project_id == project_id,
                )
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Work item was not found")
    responsible = await connection.scalar(
        select(project_hub_people.c.user_id).where(
            project_hub_people.c.project_id == project_id,
            project_hub_people.c.user_id == user.id,
            project_hub_people.c.kind == "responsible",
        )
    )
    assignee = await connection.scalar(
        select(project_hub_item_assignees.c.user_id).where(
            project_hub_item_assignees.c.item_id == item_id,
            project_hub_item_assignees.c.user_id == user.id,
        )
    )
    if not (_admin(user) or user.id == project["manager_user_id"] or responsible or assignee):
        raise WorkspaceRepositoryError(403, "Only work participants may comment")
    comment = payload.comment.strip()
    if not comment:
        raise WorkspaceRepositoryError(422, "Comment cannot be empty")
    await connection.execute(
        insert(project_hub_item_actions).values(
            id=uuid4(),
            item_id=item_id,
            actor_user_id=user.id,
            action="comment",
            from_status=None,
            to_status=None,
            comment=comment,
            created_at=datetime.now(UTC),
        )
    )
    return await _item_response(connection, row)


async def publish_event(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: UUID,
    item_id: UUID,
) -> ProjectWorkItemResponse:
    await _require_project(connection, user, project_id, edit=True)
    row = (
        (
            await connection.execute(
                select(project_hub_items)
                .where(
                    project_hub_items.c.id == item_id,
                    project_hub_items.c.project_id == project_id,
                )
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None or row["kind"] != "event":
        raise WorkspaceRepositoryError(404, "Project event was not found")
    if row["calendar_event_id"]:
        return await _item_response(connection, row)
    if row["status"] == "cancelled":
        raise WorkspaceRepositoryError(409, "Cancelled events cannot be published")
    if row["schedule_pending"] or row["starts_at"] is None or row["due_at"] is None:
        raise WorkspaceRepositoryError(409, "Set exact start and end times before publishing")
    assignees = list(
        (
            await connection.execute(
                select(project_hub_item_assignees.c.user_id).where(
                    project_hub_item_assignees.c.item_id == item_id
                )
            )
        ).scalars()
    )
    event = await create_calendar_event(
        connection,
        user,
        CreateCalendarEventRequest(
            title=row["title"],
            description=row["description"],
            event_type="general",
            project_id=str(row["project_id"]),
            workstream_id=str(row["workstream_id"]),
            project_item_id=str(item_id),
            starts_at=row["starts_at"],
            ends_at=row["due_at"],
            all_day=False,
            location="",
            attendee_ids=[str(value) for value in assignees],
        ),
    )
    await connection.execute(
        update(project_hub_items)
        .where(project_hub_items.c.id == item_id)
        .values(calendar_event_id=UUID(event.id), updated_at=datetime.now(UTC))
    )
    new_row = (
        (
            await connection.execute(
                select(project_hub_items).where(project_hub_items.c.id == item_id)
            )
        )
        .mappings()
        .one()
    )
    return await _item_response(connection, new_row)


async def _request_response(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    row: RowMapping,
) -> ProjectFundingResponse:
    actions = (
        (
            await connection.execute(
                select(project_hub_request_actions)
                .where(project_hub_request_actions.c.request_id == row["id"])
                .order_by(project_hub_request_actions.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    approvers = list(row["approver_ids"])
    names = (
        await connection.execute(
            select(
                project_hub_projects.c.title,
                project_hub_items.c.title,
            )
            .select_from(
                project_hub_requests.join(
                    project_hub_projects,
                    project_hub_projects.c.id == project_hub_requests.c.project_id,
                ).join(project_hub_items, project_hub_items.c.id == project_hub_requests.c.item_id)
            )
            .where(project_hub_requests.c.id == row["id"])
        )
    ).one()
    files = (
        (
            await connection.execute(
                select(attachments)
                .where(
                    attachments.c.owner_type == "project_funding_request",
                    attachments.c.owner_id == row["id"],
                )
                .order_by(attachments.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    return ProjectFundingResponse(
        id=str(row["id"]),
        project_id=str(row["project_id"]),
        item_id=str(row["item_id"]),
        project_title=names[0],
        item_title=names[1],
        title=row["title"],
        purpose=row["purpose"],
        amount=row["amount"],
        currency=row["currency"],
        status=row["status"],
        approver_user_ids=approvers,
        current_step=row["current_step"],
        approval_due_at=row["approval_due_at"],
        requester_user_id=str(row["requester_user_id"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        can_decide=(
            row["status"] == "pending"
            and row["current_step"] < len(approvers)
            and str(user.id) == approvers[row["current_step"]]
        ),
        actions=[
            ProjectFundingActionResponse(
                actor_user_id=str(action["actor_user_id"]),
                action=action["action"],
                step=action["step"],
                comment=action["comment"],
                created_at=action["created_at"],
            )
            for action in actions
        ],
        attachments=[_attachment(file) for file in files],
    )


async def _may_create_request(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project: RowMapping,
    item_id: UUID,
) -> bool:
    if _admin(user) or user.id == project["manager_user_id"]:
        return True
    if await connection.scalar(
        select(project_hub_people.c.user_id)
        .where(
            project_hub_people.c.project_id == project["id"],
            project_hub_people.c.user_id == user.id,
            project_hub_people.c.kind == "responsible",
        )
        .limit(1)
    ):
        return True
    return bool(
        await connection.scalar(
            select(project_hub_item_assignees.c.user_id)
            .where(
                project_hub_item_assignees.c.item_id == item_id,
                project_hub_item_assignees.c.user_id == user.id,
            )
            .limit(1)
        )
    )


async def create_funding_request(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    project_id: UUID,
    payload: ProjectFundingWrite,
    *,
    draft: bool = False,
) -> ProjectFundingResponse:
    project = await _require_project(connection, user, project_id, lock=True)
    if project["lifecycle_status"] != "active":
        raise WorkspaceRepositoryError(409, "Completed projects cannot accept requests")
    try:
        item_id = UUID(payload.item_id)
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid work item") from error
    item = (
        (
            await connection.execute(
                select(project_hub_items).where(
                    project_hub_items.c.id == item_id,
                    project_hub_items.c.project_id == project_id,
                )
            )
        )
        .mappings()
        .first()
    )
    if item is None:
        raise WorkspaceRepositoryError(404, "Project work item was not found")
    if item["status"] == "cancelled":
        raise WorkspaceRepositoryError(409, "Cancelled work cannot receive requests")
    if not await _may_create_request(connection, user, project, item_id):
        raise WorkspaceRepositoryError(403, "Not responsible for this project work")
    _, approvers = await _project_people(connection, project_id)
    if not approvers:
        raise WorkspaceRepositoryError(409, "Set the project's approval route first")
    now = datetime.now(UTC)
    if payload.approval_due_at is not None and payload.approval_due_at <= now:
        raise WorkspaceRepositoryError(422, "Approval deadline must be in the future")
    request_id = uuid4()
    await connection.execute(
        insert(project_hub_requests).values(
            id=request_id,
            project_id=project_id,
            item_id=item_id,
            title=payload.title.strip(),
            purpose=payload.purpose,
            amount=payload.amount,
            currency=project["currency"],
            status="draft" if draft else "pending",
            approver_ids=[str(value) for value in approvers],
            current_step=0,
            approval_due_at=payload.approval_due_at,
            requester_user_id=user.id,
            created_at=now,
            updated_at=now,
        )
    )
    if not draft:
        await connection.execute(
            insert(project_hub_request_actions).values(
                id=uuid4(), request_id=request_id, actor_user_id=user.id,
                action="submit", step=0, comment=None, created_at=now,
            )
        )
        await _upsert_notification(
            connection,
            user_id=approvers[0],
            event_key=f"project-funding:{request_id}:step:0",
            kind="approval",
            priority="attention",
            title="Проектная заявка ждёт решения",
            body=f"{project['title']} · {payload.title}",
            section="project_funding",
            entity_id=request_id,
            requires_action=True,
            occurred_at=now,
        )
    row = (
        (
            await connection.execute(
                select(project_hub_requests).where(project_hub_requests.c.id == request_id)
            )
        )
        .mappings()
        .one()
    )
    return await _request_response(connection, user, row)


async def submit_funding_request(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    request_id: UUID,
) -> ProjectFundingResponse:
    row = (
        (await connection.execute(
            select(project_hub_requests)
            .where(project_hub_requests.c.id == request_id)
            .with_for_update()
        )).mappings().first()
    )
    if row is None or row["requester_user_id"] != user.id:
        raise WorkspaceRepositoryError(404, "Project request was not found")
    project = await _require_project(connection, user, row["project_id"])
    if row["status"] == "pending":
        return await _request_response(connection, user, row)
    if row["status"] != "draft":
        raise WorkspaceRepositoryError(409, "This request is already decided")
    if project["lifecycle_status"] != "active":
        raise WorkspaceRepositoryError(409, "Completed projects cannot accept requests")
    item_status = await connection.scalar(
        select(project_hub_items.c.status).where(project_hub_items.c.id == row["item_id"])
    )
    if item_status == "cancelled":
        raise WorkspaceRepositoryError(409, "Cancelled work cannot receive requests")
    now = datetime.now(UTC)
    if row["approval_due_at"] is not None and row["approval_due_at"] <= now:
        raise WorkspaceRepositoryError(422, "Approval deadline must be in the future")
    approvers = list(row["approver_ids"])
    if not approvers:
        raise WorkspaceRepositoryError(409, "Set the project's approval route first")
    await connection.execute(
        update(project_hub_requests)
        .where(project_hub_requests.c.id == request_id)
        .values(status="pending", updated_at=now)
    )
    await connection.execute(
        insert(project_hub_request_actions).values(
            id=uuid4(), request_id=request_id, actor_user_id=user.id,
            action="submit", step=0, comment=None, created_at=now,
        )
    )
    await _upsert_notification(
        connection,
        user_id=UUID(approvers[0]),
        event_key=f"project-funding:{request_id}:step:0",
        kind="approval", priority="attention",
        title="Проектная заявка ждёт решения",
        body=f"{project['title']} · {row['title']}",
        section="project_funding", entity_id=request_id,
        requires_action=True, occurred_at=now,
    )
    updated = (
        (await connection.execute(
            select(project_hub_requests).where(project_hub_requests.c.id == request_id)
        )).mappings().one()
    )
    return await _request_response(connection, user, updated)


async def decide_funding_request(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    request_id: UUID,
    payload: ProjectFundingAction,
) -> ProjectFundingResponse:
    row = (
        (
            await connection.execute(
                select(project_hub_requests)
                .where(project_hub_requests.c.id == request_id)
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Project request was not found")
    await _require_project(connection, user, row["project_id"])
    approvers = list(row["approver_ids"])
    step = row["current_step"]
    if row["status"] != "pending" or step >= len(approvers):
        raise WorkspaceRepositoryError(409, "This request is already decided")
    if approvers[step] != str(user.id):
        raise WorkspaceRepositoryError(403, "This approval step belongs to another employee")
    if payload.action == "reject" and not payload.comment.strip():
        raise WorkspaceRepositoryError(422, "A rejection requires a reason")
    now = datetime.now(UTC)
    next_step = step + 1 if payload.action == "approve" else step
    status = (
        ("approved" if next_step == len(approvers) else "pending")
        if payload.action == "approve"
        else "rejected"
    )
    if status == "approved":
        project = await _project_row(connection, row["project_id"], lock=True)
        approved = await connection.scalar(
            select(func.coalesce(func.sum(project_hub_requests.c.amount), 0)).where(
                project_hub_requests.c.project_id == row["project_id"],
                project_hub_requests.c.status == "approved",
            )
        )
        if int(approved or 0) + row["amount"] > project["budget"]:
            raise WorkspaceRepositoryError(409, "Approved requests would exceed the project budget")
    await connection.execute(
        update(project_hub_requests)
        .where(project_hub_requests.c.id == request_id)
        .values(status=status, current_step=next_step, updated_at=now)
    )
    await connection.execute(
        insert(project_hub_request_actions).values(
            id=uuid4(),
            request_id=request_id,
            actor_user_id=user.id,
            action=payload.action,
            step=step,
            comment=payload.comment.strip() or None,
            created_at=now,
        )
    )
    recipient = UUID(approvers[next_step]) if status == "pending" else row["requester_user_id"]
    await _upsert_notification(
        connection,
        user_id=recipient,
        event_key=f"project-funding:{request_id}:{status}:{next_step}",
        kind="approval",
        priority="attention" if status == "pending" else "normal",
        title="Проектная заявка ждёт решения"
        if status == "pending"
        else (
            "Проектная заявка согласована" if status == "approved" else "Проектная заявка отклонена"
        ),
        body=row["title"],
        section="project_funding",
        entity_id=request_id,
        requires_action=status == "pending",
        occurred_at=now,
    )
    new_row = (
        (
            await connection.execute(
                select(project_hub_requests).where(project_hub_requests.c.id == request_id)
            )
        )
        .mappings()
        .one()
    )
    return await _request_response(connection, user, new_row)


async def load_hub(
    connection: AsyncConnection,
    user: AuthenticatedUser,
) -> ProjectHubOverview:
    visible = (await connection.execute(
        select(project_hub_projects).where(project_portfolio_condition(user))
        .order_by(project_hub_projects.c.updated_at.desc())
    )).mappings().all()
    if not visible:
        return ProjectHubOverview(projects=[], workstreams=[], items=[], requests=[])
    project_ids = [row["id"] for row in visible]
    workstream_rows = (
        (
            await connection.execute(
                select(project_hub_workstreams)
                .where(project_hub_workstreams.c.project_id.in_(project_ids))
                .order_by(
                    project_hub_workstreams.c.sort_order,
                    project_hub_workstreams.c.created_at,
                )
            )
        )
        .mappings()
        .all()
    )
    item_rows = (
        (
            await connection.execute(
                select(project_hub_items)
                .where(project_hub_items.c.project_id.in_(project_ids))
                .order_by(project_hub_items.c.due_at.nulls_last())
            )
        )
        .mappings()
        .all()
    )
    return ProjectHubOverview(
        projects=[await _project_response(connection, user, row) for row in visible],
        workstreams=[_workstream_response(row) for row in workstream_rows],
        items=[await _item_response(connection, row) for row in item_rows],
        requests=[],
    )


async def load_request_targets(
    connection: AsyncConnection,
    user: AuthenticatedUser,
) -> ProjectHubOverview:
    """Return only project work where this user may create a funding request."""
    projects = (
        (
            await connection.execute(
                select(project_hub_projects)
                .where(project_hub_projects.c.lifecycle_status == "active")
                .order_by(project_hub_projects.c.title)
            )
        )
        .mappings()
        .all()
    )
    visible_projects: list[RowMapping] = []
    visible_items: list[RowMapping] = []
    for project in projects:
        if not await _can_view_project(connection, user, project):
            continue
        rows = (
            (
                await connection.execute(
                    select(project_hub_items)
                    .where(
                        project_hub_items.c.project_id == project["id"],
                        project_hub_items.c.status != "cancelled",
                    )
                    .order_by(project_hub_items.c.title)
                )
            )
            .mappings()
            .all()
        )
        allowed = [
            row for row in rows if await _may_create_request(connection, user, project, row["id"])
        ]
        if allowed:
            visible_projects.append(project)
            visible_items.extend(allowed)
    if not visible_items:
        return ProjectHubOverview(projects=[], workstreams=[], items=[], requests=[])
    workstream_ids = {row["workstream_id"] for row in visible_items}
    workstreams = (
        (
            await connection.execute(
                select(project_hub_workstreams)
                .where(project_hub_workstreams.c.id.in_(workstream_ids))
                .order_by(project_hub_workstreams.c.sort_order)
            )
        )
        .mappings()
        .all()
    )
    return ProjectHubOverview(
        projects=[await _project_response(connection, user, row) for row in visible_projects],
        workstreams=[_workstream_response(row) for row in workstreams],
        items=[await _item_response(connection, row, include_actions=False)
               for row in visible_items],
        requests=[],
    )


async def load_funding_requests(
    connection: AsyncConnection,
    user: AuthenticatedUser,
) -> list[ProjectFundingResponse]:
    rows = (
        (
            await connection.execute(
                select(project_hub_requests).order_by(project_hub_requests.c.created_at.desc())
            )
        )
        .mappings()
        .all()
    )
    visible: list[ProjectFundingResponse] = []
    for row in rows:
        if row["status"] == "draft" and row["requester_user_id"] != user.id:
            continue
        project = await _project_row(connection, row["project_id"])
        if not await _can_view_project(connection, user, project):
            continue
        if not (
            _admin(user)
            or user.id in {project["manager_user_id"], row["requester_user_id"]}
            or str(user.id) in row["approver_ids"]
        ):
            continue
        visible.append(await _request_response(connection, user, row))
    return visible


async def materialize_project_reminders(connection: AsyncConnection) -> int:
    """Notify manager and assignees once when an active deadline enters 20 days."""
    now = datetime.now(UTC)
    rows = (
        (
            await connection.execute(
                select(
                    project_hub_items,
                    project_hub_projects.c.title.label("project_title"),
                    project_hub_projects.c.manager_user_id,
                )
                .join(
                    project_hub_projects,
                    project_hub_projects.c.id == project_hub_items.c.project_id,
                )
                .where(
                    project_hub_items.c.status.in_(("planned", "active")),
                    project_hub_projects.c.lifecycle_status == "active",
                    project_hub_items.c.due_at > now,
                    project_hub_items.c.due_at <= now + timedelta(days=20),
                )
            )
        )
        .mappings()
        .all()
    )
    delivered = 0
    for row in rows:
        remaining = row["due_at"] - now
        threshold = (
            1 if remaining <= timedelta(days=1) else 7 if remaining <= timedelta(days=7) else 20
        )
        assignees = list(
            (
                await connection.execute(
                    select(project_hub_item_assignees.c.user_id).where(
                        project_hub_item_assignees.c.item_id == row["id"]
                    )
                )
            ).scalars()
        )
        for recipient in set([row["manager_user_id"], *assignees]):
            event_key = f"project-hub:due:{row['id']}:{row['due_at'].isoformat()}:{threshold}d"
            due_label = row["due_at"].astimezone(TZ).strftime("%d.%m.%Y")
            result = await connection.execute(
                pg_insert(workspace_notifications)
                .values(
                    id=uuid4(),
                    user_id=recipient,
                    event_key=event_key,
                    kind="task",
                    priority="attention",
                    title="Срок проектной работы приближается",
                    body=f"{row['project_title']} · {row['title']} · {due_label}",
                    section="project_hub",
                    entity_id=row["project_id"],
                    requires_action=False,
                    is_reminder=True,
                    occurred_at=now,
                    read_at=None,
                    resolved_at=None,
                    desktop_delivered_at=None,
                )
                .on_conflict_do_nothing(
                    index_elements=[
                        workspace_notifications.c.user_id,
                        workspace_notifications.c.event_key,
                    ]
                )
            )
            delivered += result.rowcount or 0
    return delivered
