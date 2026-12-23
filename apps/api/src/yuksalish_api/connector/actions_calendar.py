"""Calendar commands reuse native reservations, project links and notifications."""

# ruff: noqa: RUF001 - Russian user-facing messages are intentional.

from datetime import UTC, datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, Field, field_validator, model_validator
from sqlalchemy import func, or_, select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.sql.elements import ColumnElement

from .. import repository
from ..access_control import module_permissions_for_user
from ..errors import WorkspaceRepositoryError
from ..tables import calendar_event_attendees, calendar_events, trip_requests
from ..workspace_schemas import (
    CalendarEventIcon,
    CalendarEventResponse,
    CalendarEventWriteRequest,
    CreateCalendarEventRequest,
    RespondCalendarEventRequest,
    UpdateCalendarEventRequest,
)
from .action_types import ActionContext, ActionInput, ToolInput, tool
from .action_versions import lock_current
from .contracts import JsonDict, obj

MODULE = "calendar"
SCOPE = "workspace.calendar.write"


def _identifiers(values: list[str]) -> list[str]:
    normalized = [str(UUID(value)) for value in values]
    if len(set(normalized)) != len(normalized):
        raise ValueError("Calendar attendees must be unique")
    return normalized


def _project_identifier(value: str | None) -> str | None:
    return str(UUID(value)) if value is not None else None


class EventFields(CalendarEventWriteRequest):
    model_config = ToolInput.model_config
    event_type: Literal["meeting", "general"]
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    # Explicit even for an event without invitees: never infer participants.
    attendee_ids: list[str] = Field(max_length=100)

    _attendee_identifiers = field_validator("attendee_ids")(_identifiers)

    _project_identifiers = field_validator(
        "project_id", "workstream_id", "project_item_id",
    )(_project_identifier)

    @model_validator(mode="after")
    def explicit_audience(self) -> Self:
        if self.audience_scope and self.attendee_ids:
            raise ValueError("Choose explicit attendees or one explicit audience, not both")
        return self


class EventChanges(ToolInput):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = Field(default=None, max_length=20_000)
    event_type: Literal["meeting", "general"] | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    icon_key: CalendarEventIcon | None = None
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    all_day: bool | None = None
    location: str | None = Field(default=None, max_length=240)
    attendee_ids: list[str] | None = Field(default=None, max_length=100)
    project_id: str | None = None
    workstream_id: str | None = None
    project_item_id: str | None = None

    @field_validator("attendee_ids")
    @classmethod
    def attendee_identifiers(cls, values: list[str] | None) -> list[str] | None:
        return _identifiers(values) if values is not None else None

    _project_identifiers = field_validator(
        "project_id", "workstream_id", "project_item_id",
    )(_project_identifier)

    @model_validator(mode="after")
    def meaningful_changes(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("Specify at least one calendar change")
        nullable = {"color", "icon_key", "project_id", "workstream_id", "project_item_id"}
        for name in self.model_fields_set - nullable:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        if self.title is not None:
            self.title = self.title.strip()
            if not self.title:
                raise ValueError("Calendar event title must not be blank")
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValueError("Calendar event end must be after start")
        return self


class CreateEvent(ActionInput):
    event: EventFields


class EventTarget(ToolInput):
    event_id: UUID
    attendee_offset: int = Field(default=0, ge=0, le=10_000)
    attendee_limit: int = Field(default=20, ge=1, le=30)


class VersionedEvent(ActionInput):
    event_id: UUID
    expected_updated_at: AwareDatetime


class EditEvent(VersionedEvent):
    changes: EventChanges


class RespondEvent(VersionedEvent):
    status: Literal["accepted", "declined"]


async def _accessible_event(ctx: ActionContext, event_id: UUID) -> RowMapping:
    await ctx.require(MODULE, "view")
    rights = await module_permissions_for_user(ctx.connection, ctx.user)
    visible: ColumnElement[bool] = calendar_events.c.trip_request_id.is_(None)
    if rights.get("trip_approvals", {}).get("view", False):
        people = await repository._trip_visibility_people(ctx.connection)
        visible = or_(visible, calendar_events.c.trip_request_id.in_(
            select(trip_requests.c.id).where(
                repository._trip_visibility_condition(ctx.user, *people),
            ),
        ))
    my_status = select(calendar_event_attendees.c.status).where(
        calendar_event_attendees.c.event_id == calendar_events.c.id,
        calendar_event_attendees.c.user_id == ctx.user.id,
    ).scalar_subquery()
    row = (await ctx.connection.execute(select(
        calendar_events, my_status.label("my_status"),
    ).where(calendar_events.c.id == event_id, visible).limit(1))).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Calendar event was not found")
    return row


def _can_manage(ctx: ActionContext, row: RowMapping) -> bool:
    return row["organizer_user_id"] == ctx.user.id or repository._is_privileged(ctx.user)


def _receipt(result: CalendarEventResponse) -> JsonDict:
    return {
        "resourceType": "calendar_event", "resourceId": result.id,
        "status": result.status, "updatedAt": result.updated_at.isoformat(),
    }


async def event_context(ctx: ActionContext, params: EventTarget) -> JsonDict:
    row = await _accessible_event(ctx, params.event_id)
    rights = (await module_permissions_for_user(ctx.connection, ctx.user))[MODULE]
    actions: list[str] = []
    if rights["edit"] and row["status"] == "scheduled" and row["trip_request_id"] is None:
        if _can_manage(ctx, row):
            actions.extend(["edit", "cancel"])
        if row["my_status"] is not None and row["organizer_user_id"] != ctx.user.id:
            actions.extend(["accept", "decline"])
    attendees = (await ctx.connection.execute(select(
        calendar_event_attendees.c.user_id, calendar_event_attendees.c.status,
    ).where(calendar_event_attendees.c.event_id == params.event_id)
      .order_by(calendar_event_attendees.c.user_id)
      .offset(params.attendee_offset).limit(params.attendee_limit))).mappings().all()
    count = await ctx.connection.scalar(select(func.count()).select_from(
        calendar_event_attendees,
    ).where(calendar_event_attendees.c.event_id == params.event_id)) or 0
    return obj({
        "resourceType": "calendar_event", "resourceId": str(row["id"]),
        "title": row["title"], "description": row["description"] or "",
        "eventType": row["event_type"], "status": row["status"],
        "organizerUserId": str(row["organizer_user_id"]),
        "startsAt": row["starts_at"].isoformat(), "endsAt": row["ends_at"].isoformat(),
        "allDay": row["all_day"], "location": row["location"] or "",
        "color": row["color"], "iconKey": row["icon_key"],
        "projectId": str(row["project_id"]) if row["project_id"] else None,
        "workstreamId": str(row["workstream_id"]) if row["workstream_id"] else None,
        "projectItemId": str(row["project_item_id"]) if row["project_item_id"] else None,
        "linkedTrip": row["trip_request_id"] is not None,
        "currentUserAttendanceStatus": row["my_status"],
        "expectedUpdatedAt": row["updated_at"].isoformat(), "allowedActions": actions,
        "attendees": {
            "items": [{"userId": str(a["user_id"]), "status": a["status"]} for a in attendees],
            "offset": params.attendee_offset, "totalCount": count,
            "truncated": params.attendee_offset + len(attendees) < count,
        },
    })


async def create_event(ctx: ActionContext, params: CreateEvent) -> JsonDict:
    await ctx.require(MODULE, "create")
    result = await repository.create_calendar_event(
        ctx.connection, ctx.user,
        CreateCalendarEventRequest.model_validate(params.event.model_dump(by_alias=True)),
    )
    ctx.emit("calendar.created", result.id)
    return _receipt(result)


async def _lock_event(ctx: ActionContext, params: VersionedEvent) -> RowMapping:
    await _accessible_event(ctx, params.event_id)
    return await lock_current(
        ctx.connection, calendar_events, params.event_id, params.expected_updated_at,
    )


async def edit_event(ctx: ActionContext, params: EditEvent) -> JsonDict:
    await ctx.require(MODULE, "edit")
    row = await _lock_event(ctx, params)
    if not _can_manage(ctx, row):
        raise WorkspaceRepositoryError(403, "Calendar event cannot be changed by this user")
    values = {key: row[key] for key in CalendarEventWriteRequest.model_fields if key in row}
    for key in ("project_id", "workstream_id", "project_item_id"):
        values[key] = str(row[key]) if row[key] else None
    if "attendee_ids" not in params.changes.model_fields_set:
        # Exclude the organizer, whom the native service always retains itself.
        values["attendee_ids"] = [str(value) for value in (await ctx.connection.execute(
            select(calendar_event_attendees.c.user_id).where(
                calendar_event_attendees.c.event_id == params.event_id,
                calendar_event_attendees.c.user_id != row["organizer_user_id"],
            ).order_by(calendar_event_attendees.c.user_id).limit(101),
        )).scalars()]
        if len(values["attendee_ids"]) > 100:
            raise WorkspaceRepositoryError(
                409, "Для правки события с массовой аудиторией используйте календарь Workspace",
            )
    values.update(params.changes.model_dump(exclude_unset=True))
    payload = UpdateCalendarEventRequest.model_validate({
        # The native model uses camelCase aliases, including fields retained above.
        CalendarEventWriteRequest.model_fields[key].alias or key: value
        for key, value in values.items()
    })
    result = await repository.update_calendar_event(
        ctx.connection, ctx.user, params.event_id, payload,
    )
    ctx.emit("calendar.updated", result.id)
    return _receipt(result)


async def cancel_event(ctx: ActionContext, params: VersionedEvent) -> JsonDict:
    await ctx.require(MODULE, "edit")
    row = await _lock_event(ctx, params)
    if row["status"] != "scheduled":
        raise WorkspaceRepositoryError(409, "Calendar event is already cancelled")
    result = await repository.cancel_calendar_event(ctx.connection, ctx.user, params.event_id)
    ctx.emit("calendar.updated", result.id)
    return _receipt(result)


async def respond_event(ctx: ActionContext, params: RespondEvent) -> JsonDict:
    await ctx.require(MODULE, "edit")
    await _lock_event(ctx, params)
    result = await repository.respond_to_calendar_event(
        ctx.connection, ctx.user, params.event_id,
        RespondCalendarEventRequest(status=params.status),
    )
    # Native RSVP changes attendance only. Advance this locked event's revision too,
    # so a different command cannot overwrite an answer using the previous context.
    now = datetime.now(UTC)
    await ctx.connection.execute(update(calendar_events).where(
        calendar_events.c.id == params.event_id,
    ).values(updated_at=now))
    result.updated_at = now
    ctx.emit("calendar.updated", result.id)
    return _receipt(result)


TOOLS = (
    tool("create_calendar_event", SCOPE, MODULE, CreateEvent, create_event,
         "По прямому указанию создать встречу/мероприятие с точными датами с часовым поясом "
         "и явно указанными участниками или аудиторией. Не угадывать даты и людей. "
         "Сохраняет штатную проверку занятости и приглашения. Не создаёт Zoom."),
    tool("get_calendar_event_action_context", SCOPE, MODULE, EventTarget, event_context,
         "Получить доступное событие, текущий expectedUpdatedAt и точные разрешённые действия. "
         "Участники выдаются страницами до 30. Связанные поездки меняются через маршрут поездки.",
         read_only=True),
    tool("update_calendar_event", SCOPE, MODULE, EditEvent, edit_event,
         "По прямому указанию изменить только явно переданные поля события. Сначала получить "
         "get_calendar_event_action_context. Остальные поля, участники и связи сохраняются; "
         "перенос времени требует повторного подтверждения приглашённых.", destructive=True,
         preserve_unset=True),
    tool("cancel_calendar_event", SCOPE, MODULE, VersionedEvent, cancel_event,
         "По прямому указанию отменить мероприятие организатора или администратора. "
         "Сначала получить get_calendar_event_action_context; история остаётся.", destructive=True),
    tool("respond_to_calendar_invitation", SCOPE, MODULE, RespondEvent, respond_event,
         "По прямому указанию принять (accepted) или отклонить (declined) собственное приглашение. "
         "Сначала получить get_calendar_event_action_context. Занятость проверяется повторно; "
         "невозможно отвечать за другого сотрудника или менять участников приказа поездки.",
         destructive=True),
)
