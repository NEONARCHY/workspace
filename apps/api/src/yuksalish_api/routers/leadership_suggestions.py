from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import StringConstraints
from sqlalchemy import Select, delete, func, insert, select, text, tuple_
from sqlalchemy.ext.asyncio import AsyncConnection

from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.events import WorkspaceEventBus
from yuksalish_api.leadership_suggestion_tables import (
    leadership_suggestions,
    suggestion_deliveries,
    suggestion_recipients,
)
from yuksalish_api.repository import _notification_values
from yuksalish_api.tables import users, workspace_notifications
from yuksalish_api.workspace_schemas import ApiModel


def _require_internal_workspace(request: Request) -> None:
    if request.app.state.settings.saas_enabled:
        raise HTTPException(404, "Раздел недоступен.")


router = APIRouter(
    prefix="/leadership-suggestions", tags=["leadership suggestions"],
    dependencies=[Depends(_require_internal_workspace)],
)
_INBOX_PAGE_SIZE = 20

Connection = Annotated[AsyncConnection, Depends(get_connection)]
Actor = Annotated[AuthenticatedUser, Depends(require_user)]


class SuggestionCreate(ApiModel):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    anonymous: bool = True


class RecipientsUpdate(ApiModel):
    recipient_ids: set[UUID]


class SuggestionAccess(ApiModel):
    can_send: bool
    can_read_inbox: bool
    recipient_ids: list[UUID] | None = None


class Suggestion(ApiModel):
    id: UUID
    body: str
    author_name: str | None
    author_position: str | None
    created_at: datetime


class SuggestionPage(ApiModel):
    items: list[Suggestion]
    next_before: UUID | None


def _active_recipients() -> Select[tuple[UUID]]:
    return (
        select(suggestion_recipients.c.user_id)
        .join(users, users.c.id == suggestion_recipients.c.user_id)
        .where(users.c.status == "active")
        .order_by(suggestion_recipients.c.user_id)
    )


def _inbox(recipient_id: UUID) -> Select[Any]:
    return (
        select(leadership_suggestions)
        .join(
            suggestion_deliveries,
            suggestion_deliveries.c.suggestion_id == leadership_suggestions.c.id,
        )
        .where(suggestion_deliveries.c.recipient_id == recipient_id)
    )


@router.get("", response_model=SuggestionAccess)
async def get_access(connection: Connection, actor: Actor) -> SuggestionAccess:
    active = _active_recipients()
    recipients = None
    if actor.role in {"admin", "superadmin"}:
        recipients = list((await connection.execute(active)).scalars())
    has_deliveries = select(suggestion_deliveries.c.recipient_id).where(
        suggestion_deliveries.c.recipient_id == actor.id,
    ).exists()
    flags = (await connection.execute(select(
        active.exists().label("can_send"),
        (active.where(suggestion_recipients.c.user_id == actor.id).exists() | has_deliveries)
        .label("can_read_inbox"),
    ))).one()
    return SuggestionAccess(
        can_send=flags.can_send, can_read_inbox=flags.can_read_inbox, recipient_ids=recipients,
    )


@router.put("/recipients", response_model=list[UUID])
async def put_recipients(
    payload: RecipientsUpdate, connection: Connection, actor: Actor,
) -> list[UUID]:
    if actor.role not in {"admin", "superadmin"}:
        raise HTTPException(403, "Назначать получателей может администратор.")
    # Serialize two concurrent replacements, including when the list is empty.
    await connection.execute(text(
        "LOCK TABLE workspace_suggestion_recipients IN SHARE ROW EXCLUSIVE MODE",
    ))
    recipients = sorted(payload.recipient_ids)
    if recipients:
        active_count = await connection.scalar(
            select(func.count()).select_from(users).where(
                users.c.id.in_(recipients), users.c.status == "active",
            )
        )
        if active_count != len(recipients):
            raise HTTPException(422, "Выберите активных сотрудников.")
    await connection.execute(delete(suggestion_recipients))
    if recipients:
        await connection.execute(insert(suggestion_recipients), [
            {"user_id": recipient} for recipient in recipients
        ])
    return recipients


@router.post("", status_code=204)
async def post_suggestion(
    payload: SuggestionCreate, request: Request, background_tasks: BackgroundTasks,
    connection: Connection, actor: Actor,
) -> Response:
    recipients = list((await connection.execute(_active_recipients())).scalars())
    if not recipients:
        raise HTTPException(409, "Получатели ещё не назначены.")
    suggestion_id, now = uuid4(), datetime.now(UTC)
    await connection.execute(insert(leadership_suggestions).values(
        id=suggestion_id, body=payload.body, created_at=now,
        author_name=None if payload.anonymous else actor.full_name,
        author_position=None if payload.anonymous else actor.job_title,
    ))
    await connection.execute(insert(suggestion_deliveries), [
        {"recipient_id": recipient, "suggestion_id": suggestion_id, "created_at": now}
        for recipient in recipients
    ])
    await connection.execute(insert(workspace_notifications), [
        _notification_values({
            "user_id": recipient, "event_key": f"leadership-suggestion:{suggestion_id}",
            "kind": "leadership_suggestion", "priority": "attention", "requires_action": False,
            "title": "Новое предложение руководству",
            "body": "Предложение доступно во входящих.",
            "section": "notifications", "entity_id": suggestion_id, "occurred_at": now,
        })
        for recipient in recipients
    ])
    await connection.commit()
    bus: WorkspaceEventBus = request.app.state.event_bus
    for recipient in recipients:
        background_tasks.add_task(
            bus.publish, {"type": "leadership-suggestion.received"}, recipient_id=recipient,
        )
    return Response(status_code=204)


@router.get("/inbox", response_model=SuggestionPage)
async def get_inbox(
    connection: Connection, actor: Actor, before: UUID | None = None,
) -> SuggestionPage:
    query = _inbox(actor.id)
    if before is not None:
        cursor = (await connection.execute(
            query.where(leadership_suggestions.c.id == before),
        )).mappings().one_or_none()
        if cursor is None:
            raise HTTPException(404, "Предложение не найдено.")
        query = query.where(
            tuple_(suggestion_deliveries.c.created_at, suggestion_deliveries.c.suggestion_id)
            < (cursor["created_at"], before),
        )
    rows = (await connection.execute(query.order_by(
        suggestion_deliveries.c.created_at.desc(), suggestion_deliveries.c.suggestion_id.desc(),
    ).limit(_INBOX_PAGE_SIZE + 1))).mappings().all()
    items = [Suggestion.model_validate(row) for row in rows[:_INBOX_PAGE_SIZE]]
    next_before = items[-1].id if len(rows) > _INBOX_PAGE_SIZE else None
    return SuggestionPage(items=items, next_before=next_before)


@router.get("/inbox/{suggestion_id}", response_model=Suggestion)
async def get_suggestion(suggestion_id: UUID, connection: Connection, actor: Actor) -> Suggestion:
    row = (await connection.execute(
        _inbox(actor.id).where(leadership_suggestions.c.id == suggestion_id),
    )).mappings().one_or_none()
    if row is None:
        raise HTTPException(404, "Предложение не найдено.")
    return Suggestion.model_validate(row)
