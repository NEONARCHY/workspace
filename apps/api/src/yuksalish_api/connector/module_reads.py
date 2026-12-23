"""Bounded projections over the same row visibility used by Workspace."""

from collections.abc import Callable, Sequence
from datetime import date, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import Column, Select, case, func, or_, select, tuple_
from sqlalchemy.engine import RowMapping
from sqlalchemy.sql.elements import ColumnElement

from ..ai_referent_incoming_access import incoming_scope
from ..ai_referent_service import outgoing_visibility_condition
from ..grant_service import grant_participation_condition, grant_visibility_condition
from ..grant_tables import grant_requests
from ..leave_service import LeaveError, _reviewers, leave_visibility_condition
from ..messenger_service import chat_access, message_access_filter
from ..project_hub_service import project_portfolio_condition
from ..repository import (
    _approval_request_number,
    _approval_visibility_condition,
    _message_forward_visible,
    _message_invitation_visible,
    _trip_visibility_condition,
    _trip_visibility_people,
    _workspace_visible_chat_ids,
)
from ..tables import (
    ai_referent_incoming_letters,
    ai_referent_letters,
    approval_requests,
    chat_members,
    chats,
    leave_requests,
    messages,
    project_hub_projects,
    project_hub_workstreams,
    trip_requests,
    users,
)
from .contracts import MODULE_TOOLS, JsonDict, obj
from .read_model import ConnectorError, ReadModel, excerpt, stamp


async def page_records(
    model: ReadModel,
    method: str,
    query: JsonDict,
    statement: Select[tuple[object, ...]],
    id_column: Column[UUID],
    time_column: Column[datetime],
    search: Sequence[ColumnElement[str]],
    serialize: Callable[[RowMapping], JsonDict],
) -> JsonDict:
    cursor = model.decode_cursor(method, query)
    if cursor:
        try:
            before = datetime.fromisoformat(cursor[0]), UUID(cursor[1])
        except ValueError:
            raise ConnectorError(400, "invalid_cursor", "Некорректный курсор.") from None
        statement = statement.where(tuple_(time_column, id_column) < before)
    if (term := str(query.get("q") or "").strip()) and search:
        statement = statement.where(
            or_(*(column.icontains(term, autoescape=True) for column in search))
        )
    limit = int(str(query.get("limit", 20)))
    rows = (
        (
            await model.c.execute(
                statement.add_columns(id_column.label("_id"), time_column.label("_time"))
                .order_by(time_column.desc(), id_column.desc())
                .limit(limit + 1)
            )
        )
        .mappings()
        .all()
    )
    more = len(rows) > limit
    key = [rows[limit - 1]["_time"].isoformat(), str(rows[limit - 1]["_id"])] if more else []
    return obj(
        {
            "data": [serialize(row) for row in rows[:limit]],
            "page": model.page(method, query, more, key),
        }
    )


def dated_record(row: RowMapping, *fields: str) -> JsonDict:
    data = {}
    for field in fields:
        value = row[field]
        if isinstance(value, datetime):
            value = stamp(value)
        elif isinstance(value, date):
            value = value.isoformat()
        head, *parts = field.split("_")
        data[head + "".join(part.capitalize() for part in parts)] = value
    return obj({"id": str(row["_id"]), "updatedAt": stamp(row["_time"]), **data})


async def query_module(model: ReadModel, method: str, query: JsonDict) -> JsonDict:
    scope, module = MODULE_TOOLS[method]
    model.demand([scope], module)
    if method == "payments":
        table = approval_requests
        payload = table.c.payload
        number = _approval_request_number()
        project = func.coalesce(payload["project_name"].astext, "")
        statement = select(
            table.c.title,
            table.c.status,
            number.label("number"),
            project.label("project"),
            func.coalesce(payload["amount"].astext, "0").label("amount"),
            func.coalesce(payload["currency"].astext, "UZS").label("currency"),
            table.c.active_node_keys.label("active_stages"),
        ).where(await _approval_visibility_condition(model.c, model.user))
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (table.c.title, number, project),
            lambda r: dated_record(
                r,
                "title",
                "status",
                "number",
                "project",
                "amount",
                "currency",
                "active_stages",
            ),
        )
    if method == "projects":
        table = project_hub_projects
        statement = select(
            table.c.title,
            table.c.code,
            table.c.lifecycle_status,
            table.c.start_date,
            table.c.end_date,
            table.c.description,
        ).where(project_portfolio_condition(model.user))
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (table.c.title, table.c.code),
            lambda r: obj(
                {
                    **dated_record(
                        r, "title", "code", "lifecycle_status", "start_date", "end_date"
                    ),
                    "description": excerpt(r["description"], 1000),
                }
            ),
        )
    if method == "project_workstreams":
        table = project_hub_workstreams
        project_id = UUID(str(query["projectId"]))
        visible_project = select(project_hub_projects.c.id).where(
            project_hub_projects.c.id == project_id, project_portfolio_condition(model.user)
        )
        if await model.c.scalar(visible_project) is None:
            raise ConnectorError(404, "not_found", "Проект недоступен.")
        statement = select(
            table.c.title, table.c.start_date, table.c.end_date, table.c.description
        ).where(table.c.project_id == project_id)
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (table.c.title,),
            lambda r: obj(
                {
                    **dated_record(r, "title", "start_date", "end_date"),
                    "description": excerpt(r["description"], 1000),
                }
            ),
        )
    if method == "referent_letters":
        table = ai_referent_letters
        statement = select(
            table.c.subject,
            table.c.recipient_organization,
            table.c.status,
            table.c.sent_at,
            table.c.outgoing_number,
            table.c.year_suffix,
        )
        visibility = outgoing_visibility_condition(
            model.user, may_operate=model.can("ai_referent", "admin")
        )
        if visibility is not None:
            statement = statement.where(visibility)
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (table.c.subject, table.c.recipient_organization),
            lambda r: obj(
                {
                    **dated_record(r, "subject", "recipient_organization", "status", "sent_at"),
                    "number": f"{r['outgoing_number']:04d}/{r['year_suffix']}-AI"
                    if r["outgoing_number"] is not None and r["year_suffix"]
                    else None,
                }
            ),
        )
    if method == "referent_incoming":
        table = ai_referent_incoming_letters
        try:
            _, visibility = await incoming_scope(model.c, model.user)
        except HTTPException as error:
            if error.status_code != 403:
                raise
            raise ConnectorError(403, "permission_denied", "Входящие письма недоступны.") from None
        statement = select(
            table.c.subject,
            table.c.sender_organization,
            table.c.status,
            table.c.received_at,
            table.c.platform_incoming_number,
        )
        if visibility is not None:
            statement = statement.where(visibility)
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (table.c.subject, table.c.sender_organization, table.c.platform_incoming_number),
            lambda r: dated_record(
                r,
                "subject",
                "sender_organization",
                "status",
                "received_at",
                "platform_incoming_number",
            ),
        )
    if method == "chats":
        table = chats
        allow_grant_chats = model.can("grants") and "workspace.grants.read" in model.scopes
        visible = _workspace_visible_chat_ids(
            model.user,
            can_view_grants=allow_grant_chats,
        )
        peer_name = (
            select(users.c.full_name)
            .join(chat_members, chat_members.c.user_id == users.c.id)
            .where(chat_members.c.chat_id == table.c.id, chat_members.c.user_id != model.user.id)
            .order_by(chat_members.c.joined_at, chat_members.c.user_id)
            .limit(1)
            .scalar_subquery()
        )
        title = case(
            (table.c.kind == "direct", func.coalesce(peer_name, "Сотрудник")),
            else_=func.coalesce(table.c.title, "Чат"),
        )
        statement = select(title.label("title"), table.c.kind, table.c.context_type).where(
            table.c.id.in_(visible),
            # Grant chats are verified against the grant link before direct reads. This
            # list folds in the same current participation condition at SQL level.
            or_(
                table.c.context_type.is_distinct_from("grant"),
                table.c.context_id.in_(
                    select(grant_requests.c.id).where(grant_participation_condition(model.user))
                ),
            ),
        )
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (title,),
            lambda r: dated_record(r, "title", "kind", "context_type"),
        )
    if method == "chat_messages":
        chat_id = UUID(str(query["chatId"]))
        allow_grant_chats = model.can("grants") and "workspace.grants.read" in model.scopes
        visible = _workspace_visible_chat_ids(
            model.user,
            can_view_grants=allow_grant_chats,
        )
        if await model.c.scalar(visible.where(chats.c.id == chat_id)) is None:
            raise ConnectorError(404, "not_found", "Чат недоступен.")
        _, member = await chat_access(model.c, model.user, chat_id)
        table = messages
        statement = (
            select(table.c.body, users.c.full_name.label("author"))
            .select_from(table.outerjoin(users, users.c.id == table.c.author_user_id))
            .where(
                table.c.chat_id == chat_id,
                table.c.deleted_at.is_(None),
                table.c.system_kind.is_(None),
                message_access_filter(member, model.user.id),
                _message_forward_visible(False),
                _message_invitation_visible(model.user.id),
            )
        )
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.created_at,
            (table.c.body,),
            lambda r: obj(
                {
                    "id": str(r["_id"]),
                    "sentAt": stamp(r["_time"]),
                    "author": r["author"],
                    "text": excerpt(r["body"], 1200),
                }
            ),
        )
    if method == "trips":
        table = trip_requests
        trip_people = await _trip_visibility_people(model.c)
        statement = (
            select(
                table.c.destination,
                table.c.start_date,
                table.c.end_date,
                table.c.status,
                table.c.stage,
                users.c.full_name.label("requester"),
            )
            .select_from(table.outerjoin(users, users.c.id == table.c.requester_user_id))
            .where(_trip_visibility_condition(model.user, *trip_people))
        )
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (table.c.destination, users.c.full_name),
            lambda r: dated_record(
                r,
                "destination",
                "start_date",
                "end_date",
                "status",
                "stage",
                "requester",
            ),
        )
    if method == "leaves":
        table = leave_requests
        try:
            reviewers = await _reviewers(model.c)
        except LeaveError:
            raise ConnectorError(503, "temporarily_unavailable", "Отпуска недоступны.") from None
        statement = (
            select(
                table.c.status,
                table.c.starts_on,
                table.c.ends_on,
                table.c.requested_starts_on,
                table.c.requested_ends_on,
                users.c.full_name.label("requester"),
            )
            .select_from(table.outerjoin(users, users.c.id == table.c.requester_user_id))
            .where(leave_visibility_condition(model.user, *reviewers))
        )
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (users.c.full_name,),
            lambda r: dated_record(
                r,
                "status",
                "starts_on",
                "ends_on",
                "requested_starts_on",
                "requested_ends_on",
                "requester",
            ),
        )
    if method == "grants":
        table = grant_requests
        statement = select(
            table.c.title,
            table.c.status,
            table.c.due_at,
            table.c.description,
        ).where(grant_visibility_condition(model.user))
        return await page_records(
            model,
            method,
            query,
            statement,
            table.c.id,
            table.c.updated_at,
            (table.c.title,),
            lambda r: obj(
                {
                    **dated_record(r, "title", "status", "due_at"),
                    "description": excerpt(r["description"], 1000),
                }
            ),
        )
    raise ConnectorError(404, "not_found", "Раздел недоступен.")
