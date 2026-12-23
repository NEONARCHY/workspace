# ruff: noqa: RUF001 - Russian user-facing messages are intentional.
"""Permission-bound SELECT-only read models. Never call bootstrap or mutation services."""

import base64
import hashlib
import hmac
import json
import re
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from html.parser import HTMLParser
from typing import cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from jsonschema import ValidationError
from sqlalchemy import and_, case, func, or_, select, tuple_
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql.elements import ColumnElement

from ..access_control import module_permissions_for_user
from ..auth import AuthenticatedUser
from ..object_storage import ObjectStorage
from ..repository import _task_access_row, _trip_visibility_condition, _trip_visibility_people
from ..tables import (
    calendar_event_attendees as attendees,
)
from ..tables import (
    calendar_events as events,
)
from ..tables import (
    departments,
    tasks,
    trip_requests,
    users,
)
from ..tables import (
    task_checklist_items as checklist,
)
from ..tables import (
    task_deadline_requests as deadlines,
)
from ..tables import (
    task_efficiency_events as task_events,
)
from ..tables import (
    task_participants as participants,
)
from ..tables import (
    task_proposals as proposals,
)
from ..task_visibility import task_visibility_condition
from ..work_item_files import FILE_MODULES
from .config import ConnectorSettings
from .contracts import (
    FILE_METHOD_SCOPES,
    FILE_OWNER_SCOPES,
    MODULE_TOOLS,
    TOOL_SPECS,
    JsonDict,
    obj,
    validator,
)
from .oauth import ReadToken

LOCAL = ZoneInfo("Asia/Tashkent")
ACTIVE = {"new", "in_progress", "awaiting_review", "overdue"}
KINDS = (
    "task_result_review",
    "task_deadline_request",
    "task_creation_request",
    "calendar_invitation",
)
EXCLUDED = ("payments", "grants", "messenger", "hr", "attendance", "attachments", "correspondence")


class ConnectorError(RuntimeError):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class PlainText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.hidden = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self.hidden += 1
        if tag in {"p", "div", "br", "li"} and not self.hidden:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"}:
            self.hidden = max(0, self.hidden - 1)

    def handle_data(self, data: str) -> None:
        if not self.hidden:
            self.parts.append(data)


def excerpt(value: str | None, limit: int) -> JsonDict:
    content = value or ""
    if re.search(r"</?[A-Za-z][^>]*>", content):
        parser = PlainText()
        parser.feed(content)
        content = "".join(parser.parts).strip()
    return obj(
        {"text": content[:limit], "truncated": len(content) > limit, "totalChars": len(content)}
    )


def stamp(value: datetime | None) -> str | None:
    return value.astimezone(LOCAL).isoformat() if value is not None else None


def parse_timestamp(value: object) -> datetime:
    # RFC 3339 accepts lower-case t/z; JSON Schema deliberately accepts them too.
    return datetime.fromisoformat(str(value).upper())


def task_scope(user: AuthenticatedUser) -> ColumnElement[bool]:
    return task_visibility_condition(user)


def overdue(now: datetime) -> ColumnElement[bool]:
    return and_(
        tasks.c.status.in_(ACTIVE),
        or_(
            tasks.c.due_at < now,
            tasks.c.due_at.is_(None) & (tasks.c.status == "overdue"),
        ),
    )


class ReadModel:
    def __init__(
        self,
        c: AsyncConnection,
        user: AuthenticatedUser,
        token: ReadToken,
        settings: ConnectorSettings,
        now: datetime | None = None,
    ) -> None:
        self.c, self.user, self.token, self.settings = c, user, token, settings
        self.scopes = frozenset(token.scopes)
        self.now = now or datetime.now(UTC)
        self.anchor = self.now
        self.rights: dict[str, dict[str, bool]] = {}

    async def initialize(self) -> None:
        self.rights = cast(
            dict[str, dict[str, bool]], await module_permissions_for_user(self.c, self.user)
        )

    def can(self, module: str, action: str = "view") -> bool:
        return self.rights.get(module, {}).get(action, False)

    def demand(self, scopes: Sequence[str], module: str | None = None) -> None:
        if not set(scopes) <= self.scopes:
            raise ConnectorError(
                403, "insufficient_scope", "Для этого чтения нужно отдельное согласие."
            )
        if module and not self.can(module):
            raise ConnectorError(403, "permission_denied", "Просмотр раздела недоступен.")

    def category(self, kind: str) -> str:
        module, child = (
            ("calendar", "calendar") if kind == "calendar_invitation" else ("tasks", "tasks")
        )
        if not {"workspace.decisions.read", f"workspace.{child}.read"} <= self.scopes:
            return "scope_missing"
        action = {
            "task_result_review": "approve",
            "task_deadline_request": "edit",
            "calendar_invitation": "edit",
        }.get(kind, "view")
        return "available" if self.can(module) and self.can(module, action) else "permission_denied"

    def available_tools(self) -> list[str]:
        result = []
        if "workspace.tasks.read" in self.scopes and self.can("tasks"):
            result.extend(["list_tasks", "get_task"])
            if (
                "workspace.overview.read" in self.scopes
                and self.can("team_overview")
                and self.user.role in {"manager", "admin", "superadmin"}
            ):
                result.append("get_overview")
        if "workspace.calendar.read" in self.scopes and self.can("calendar"):
            result.append("get_upcoming_meetings")
        if any(self.category(kind) == "available" for kind in KINDS):
            result.append("get_decision_queue")
        result.extend(
            name for name, _, _, method in TOOL_SPECS
            if method in MODULE_TOOLS
            and MODULE_TOOLS[method][0] in self.scopes
            and self.can(MODULE_TOOLS[method][1])
        )
        result.extend(
            name for name, _, _, method in TOOL_SPECS
            if method in FILE_METHOD_SCOPES and FILE_METHOD_SCOPES[method] in self.scopes
            and any(
                scope in self.scopes and self.can(FILE_MODULES[kind])
                and (method != "open_file_upload" or self.can(FILE_MODULES[kind], "edit"))
                for kind, scope in FILE_OWNER_SCOPES.items()
            )
        )
        return sorted(result)

    def cursor_context(self, method: str, query: Mapping[str, object]) -> str:
        payload = {
            "method": method,
            "query": {k: v for k, v in query.items() if k != "cursor"},
            "subject": str(self.user.id),
            "grant": str(self.token.grant_id),
            "scopes": sorted(self.scopes),
            "rights": self.rights,
            "role": self.user.role,
            "position": str(self.user.position_id),
            "jobTitle": self.user.job_title,
        }
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()

    def decode_cursor(self, method: str, query: Mapping[str, object]) -> list[str] | None:
        token = query.get("cursor")
        if token is None:
            return None
        try:
            payload, signature = str(token).split(".")
            key = self.settings.connector_cursor_key.get_secret_value().encode()
            expected = hmac.new(key, payload.encode(), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(signature, expected):
                raise ValueError("signature")
            data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
            if (
                data["context"] != self.cursor_context(method, query)
                or not self.now.timestamp() < data["expires"]
                or not isinstance(data["key"], list)
                or len(data["key"]) != 2
                or not all(isinstance(x, str) for x in data["key"])
            ):
                raise ValueError("context")
            self.anchor = datetime.fromisoformat(data["anchor"])
            return cast(list[str], data["key"])
        except (ValueError, KeyError, TypeError, UnicodeError):
            raise ConnectorError(
                400, "invalid_cursor", "Курсор недействителен. Обновите список."
            ) from None

    def page(
        self, method: str, query: Mapping[str, object], more: bool, key: list[str]
    ) -> JsonDict:
        cursor = None
        if more:
            payload = (
                base64.urlsafe_b64encode(
                    json.dumps(
                        {
                            "context": self.cursor_context(method, query),
                            "key": key,
                            "expires": (self.now + timedelta(minutes=10)).timestamp(),
                            "anchor": self.anchor.isoformat(),
                        },
                        sort_keys=True,
                    ).encode()
                )
                .decode()
                .rstrip("=")
            )
            signature = hmac.new(
                self.settings.connector_cursor_key.get_secret_value().encode(),
                payload.encode(),
                hashlib.sha256,
            ).hexdigest()
            cursor = payload + "." + signature
        return obj({"limit": query.get("limit", 20), "nextCursor": cursor, "hasMore": more})

    async def people(self, ids: Sequence[UUID]) -> dict[UUID, JsonDict]:
        rows = (
            (
                await self.c.execute(
                    select(users.c.id, users.c.full_name).where(
                        users.c.id.in_(set(ids)),
                    )
                )
            ).all()
            if ids
            else []
        )
        return {row.id: obj({"id": str(row.id), "name": row.full_name}) for row in rows}

    async def task_summaries(self, rows: Sequence[RowMapping]) -> list[JsonDict]:
        people = await self.people(
            [r[field] for r in rows for field in ("author_user_id", "primary_assignee_user_id")]
        )
        totals = (
            {
                row.task_id: (row.total, row.done)
                for row in (
                    await self.c.execute(
                        select(
                            checklist.c.task_id,
                            func.count().label("total"),
                            func.count().filter(checklist.c.is_completed.is_(True)).label("done"),
                        )
                        .where(checklist.c.task_id.in_([row["id"] for row in rows]))
                        .group_by(checklist.c.task_id)
                    )
                ).all()
            }
            if rows
            else {}
        )
        result = []
        for row in rows:
            total, done = totals.get(row["id"], (0, 0))
            is_overdue = row["status"] in ACTIVE and (
                row["due_at"] < self.now if row["due_at"] else row["status"] == "overdue"
            )
            result.append(
                obj(
                    {
                        "id": str(row["id"]),
                        "title": row["title"],
                        "status": row["status"],
                        "priority": row["priority"],
                        "author": people[row["author_user_id"]],
                        "assignee": people[row["primary_assignee_user_id"]],
                        "startsAt": stamp(row["starts_at"]),
                        "dueAt": stamp(row["due_at"]),
                        "isOverdue": is_overdue,
                        "checklistDone": done,
                        "checklistTotal": total,
                        "updatedAt": stamp(row["updated_at"]),
                        "webUrl": None,
                    }
                )
            )
        return result

    async def task_list(self, query: Mapping[str, object]) -> JsonDict:
        self.demand(["workspace.tasks.read"], "tasks")
        statement = select(tasks).where(task_scope(self.user))
        for field, column in (
            ("status", tasks.c.status),
            ("authorId", tasks.c.author_user_id),
            ("assigneeId", tasks.c.primary_assignee_user_id),
        ):
            if field in query:
                value = UUID(str(query[field])) if field.endswith("Id") else query[field]
                statement = statement.where(column == value)
        if "q" in query:
            statement = statement.where(tasks.c.title.icontains(str(query["q"]), autoescape=True))
        if "overdue" in query:
            statement = statement.where(
                overdue(self.now) if query["overdue"] else ~overdue(self.now)
            )
        for field, comparison in (
            ("dueAfter", tasks.c.due_at.__ge__),
            ("dueBefore", tasks.c.due_at.__le__),
        ):
            if field in query:
                statement = statement.where(comparison(parse_timestamp(query[field])))
        cursor = self.decode_cursor("tasks", query)
        if cursor:
            try:
                statement = statement.where(
                    tuple_(tasks.c.created_at, tasks.c.id)
                    < (datetime.fromisoformat(cursor[0]), UUID(cursor[1]))
                )
            except ValueError:
                raise ConnectorError(400, "invalid_cursor", "Некорректный курсор.") from None
        limit = int(str(query.get("limit", 20)))
        rows = (
            (
                await self.c.execute(
                    statement.order_by(tasks.c.created_at.desc(), tasks.c.id.desc()).limit(
                        limit + 1
                    )
                )
            )
            .mappings()
            .all()
        )
        visible = rows[:limit]
        return obj(
            {
                "data": await self.task_summaries(visible),
                "page": self.page(
                    "tasks",
                    query,
                    len(rows) > limit,
                    [visible[-1]["created_at"].isoformat(), str(visible[-1]["id"])]
                    if visible
                    else [],
                ),
            }
        )

    async def task_detail(self, task_id: UUID) -> JsonDict:
        self.demand(["workspace.tasks.read"], "tasks")
        row = await _task_access_row(self.c, self.user, task_id)
        item = (await self.task_summaries([cast(RowMapping, row)]))[0]
        others = (
            (
                await self.c.execute(
                    select(participants)
                    .where(participants.c.task_id == task_id)
                    .order_by(participants.c.user_id)
                    .limit(20)
                )
            )
            .mappings()
            .all()
        )
        people = await self.people([r["user_id"] for r in others])
        participant_count = int(
            await self.c.scalar(
                select(func.count())
                .select_from(participants)
                .where(participants.c.task_id == task_id)
            )
            or 0
        )
        checklist_count = int(str(item["checklistTotal"]))
        checks = (
            (
                await self.c.execute(
                    select(checklist)
                    .where(checklist.c.task_id == task_id)
                    .order_by(checklist.c.sort_order, checklist.c.id)
                    .limit(50)
                )
            )
            .mappings()
            .all()
        )
        pending = (
            (
                await self.c.execute(
                    select(deadlines)
                    .where(
                        deadlines.c.task_id == task_id,
                        deadlines.c.status == "pending",
                        deadlines.c.old_due_at == row["due_at"],
                    )
                    .order_by(deadlines.c.created_at.desc(), deadlines.c.id)
                    .limit(1)
                )
            )
            .mappings()
            .first()
        )
        extra_fields: dict[str, object] = {
            "description": excerpt(row["description"], 4000),
            "resultText": excerpt(row["result_text"], 3000)
            if row["result_text"] is not None
            else None,
            "participants": {
                "items": [
                    {"user": people[r["user_id"]], "role": r["participant_role"]}
                    for r in others[:20]
                ],
                "totalCount": participant_count,
                "truncated": participant_count > 20,
            },
            "checklist": {
                "items": [
                    {
                        "id": str(r["id"]),
                        "title": r["title"],
                        "isCompleted": r["is_completed"],
                    }
                    for r in checks[:50]
                ],
                "totalCount": checklist_count,
                "truncated": checklist_count > 50,
            },
            "pendingDeadlineRequest": {
                "id": str(pending["id"]),
                "requestedAt": stamp(pending["created_at"]),
                "currentDueAt": stamp(pending["old_due_at"]),
                "proposedDueAt": stamp(pending["proposed_due_at"]),
                "reason": excerpt(pending["reason"], 800),
            }
            if pending and row["status"] in ACTIVE
            else None,
        }
        item.update(obj(extra_fields))
        return obj({"data": item})

    async def calendar_events(
        self, query: Mapping[str, object], *, shared: bool = False
    ) -> JsonDict:
        method = "calendar_history" if shared else "calendar"
        scope = "workspace.calendar.events.read" if shared else "workspace.calendar.read"
        self.demand([scope], "calendar")
        # Anchor the default time window to the first page, carried inside its signed key.
        cursor = self.decode_cursor(method, query)
        start = parse_timestamp(query["from"]) if "from" in query else self.anchor
        end = parse_timestamp(query["to"]) if "to" in query else start + timedelta(days=7)
        if not timedelta(0) < end - start <= timedelta(days=31):
            raise ConnectorError(422, "validation_error", "Диапазон календаря — не больше 31 дня.")
        my_status = (
            select(attendees.c.status)
            .where(
                attendees.c.event_id == events.c.id,
                attendees.c.user_id == self.user.id,
            )
            .scalar_subquery()
        )
        statement = select(events, my_status.label("my_status")).where(
            events.c.status == "scheduled",
            events.c.starts_at < end,
            events.c.ends_at > start,
        )
        if shared:
            trip_scope: ColumnElement[bool] = events.c.trip_request_id.is_(None)
            if self.can("trip_approvals"):
                trip_people = await _trip_visibility_people(self.c)
                trip_scope = or_(
                    trip_scope, events.c.trip_request_id.in_(select(trip_requests.c.id).where(
                        _trip_visibility_condition(self.user, *trip_people)
                    )),
                )
            statement = statement.where(trip_scope)
        else:
            statement = statement.where(
                events.c.ends_at > self.now,
                or_(events.c.organizer_user_id == self.user.id, my_status.is_not(None)),
            )
        if "attendanceStatus" in query:
            statement = statement.where(my_status == query["attendanceStatus"])
        else:
            statement = statement.where(or_(my_status.is_(None), my_status != "declined"))
        if cursor:
            try:
                statement = statement.where(
                    tuple_(events.c.starts_at, events.c.id)
                    > (datetime.fromisoformat(cursor[0]), UUID(cursor[1]))
                )
            except ValueError:
                raise ConnectorError(400, "invalid_cursor", "Некорректный курсор.") from None
        limit = int(str(query.get("limit", 20)))
        rows = (
            (
                await self.c.execute(
                    statement.order_by(events.c.starts_at, events.c.id).limit(limit + 1)
                )
            )
            .mappings()
            .all()
        )
        people = await self.people([r["organizer_user_id"] for r in rows[:limit]])
        items = [
            obj(
                {
                    "id": str(r["id"]),
                    "title": r["title"],
                    "eventType": r["event_type"],
                    "organizer": people[r["organizer_user_id"]],
                    "startsAt": stamp(r["starts_at"]),
                    "endsAt": stamp(r["ends_at"]),
                    "allDay": r["all_day"],
                    "location": r["location"] or "",
                    "myAttendanceStatus": r["my_status"],
                    "webUrl": None,
                }
            )
            for r in rows[:limit]
        ]
        return obj(
            {
                "data": items,
                "page": self.page(
                    method,
                    query,
                    len(rows) > limit,
                    [rows[limit - 1]["starts_at"].isoformat(), str(rows[limit - 1]["id"])]
                    if len(rows) > limit
                    else [],
                ),
            }
        )

    async def decisions(self, query: Mapping[str, object], *, all_items: bool = False) -> JsonDict:
        self.demand(["workspace.decisions.read"])
        if not {"workspace.tasks.read", "workspace.calendar.read"} & self.scopes:
            raise ConnectorError(
                403, "insufficient_scope", "Нужно разрешение на задачи или календарь."
            )
        coverage = {kind: self.category(kind) for kind in KINDS}
        requested = str(query.get("type", ""))
        if requested and coverage[requested] != "available":
            code = (
                "insufficient_scope"
                if coverage[requested] == "scope_missing"
                else "permission_denied"
            )
            raise ConnectorError(403, code, "Этот тип решений недоступен.")
        result: list[JsonDict] = []
        for kind in KINDS:
            if coverage[kind] != "available" or (requested and requested != kind):
                continue
            result.extend(await self.decision_items(kind))

        def key(item: JsonDict) -> tuple[str, str]:
            return (
                str(item["waitingSince"] or "9999"),
                str(item["id"]),
            )

        result.sort(key=key)
        if all_items:
            return obj({"items": result, "coverage": coverage})
        cursor = self.decode_cursor("decisions", query)
        if cursor:
            result = [item for item in result if key(item) > tuple(cursor)]
        limit = int(str(query.get("limit", 20)))
        items = result[:limit]
        return obj(
            {
                "data": {"items": items, "coverage": coverage},
                "page": self.page(
                    "decisions", query, len(result) > limit, list(key(items[-1])) if items else []
                ),
            }
        )

    async def bounded(self, statement: object) -> Sequence[RowMapping]:
        # Pending personal queues are bounded in this test pilot. Overflow is an
        # explicit 503, never silently incomplete counters. No bootstrap/N+1 reads.
        from sqlalchemy.sql import Select

        if not isinstance(statement, Select):
            raise TypeError("Expected SELECT")
        rows = (await self.c.execute(statement.limit(2001))).mappings().all()
        if len(rows) > 2000:
            raise ConnectorError(503, "temporarily_unavailable", "Очередь превышает лимит пилота.")
        return rows

    async def decision_items(self, kind: str) -> list[JsonDict]:
        rows: Sequence[RowMapping]
        if kind == "task_result_review":
            submitted_at = (
                select(func.max(task_events.c.occurred_at))
                .where(
                    task_events.c.task_id == tasks.c.id,
                    task_events.c.event_type == "result_submitted_for_review",
                )
                .scalar_subquery()
            )
            rows = await self.bounded(
                select(tasks, submitted_at.label("waiting")).where(
                    tasks.c.author_user_id == self.user.id, tasks.c.status == "awaiting_review"
                )
            )
        elif kind == "task_deadline_request":
            rows = await self.bounded(
                select(
                    deadlines,
                    tasks.c.title,
                    tasks.c.primary_assignee_user_id,
                )
                .join(tasks, tasks.c.id == deadlines.c.task_id)
                .where(
                    tasks.c.author_user_id == self.user.id,
                    tasks.c.status.in_(ACTIVE),
                    deadlines.c.status == "pending",
                    deadlines.c.old_due_at == tasks.c.due_at,
                )
            )
        elif kind == "task_creation_request":
            rows = await self.bounded(
                select(proposals).where(
                    proposals.c.author_user_id == self.user.id, proposals.c.status == "pending"
                )
            )
        else:
            rows = await self.bounded(
                select(events)
                .join(attendees, attendees.c.event_id == events.c.id)
                .where(
                    attendees.c.user_id == self.user.id,
                    attendees.c.status == "pending",
                    events.c.organizer_user_id != self.user.id,
                    events.c.status == "scheduled",
                    events.c.ends_at > self.now,
                    events.c.trip_request_id.is_(None),
                )
            )
        ids = {self.user.id}
        for row in rows:
            if kind == "task_result_review":
                ids.add(row["primary_assignee_user_id"])
            elif kind == "task_deadline_request":
                ids.update([row["requester_user_id"], row["primary_assignee_user_id"]])
            elif kind == "task_creation_request":
                ids.update([row["creator_user_id"], UUID(row["payload"]["assigneeId"])])
            else:
                ids.add(row["organizer_user_id"])
        people = await self.people(list(ids))
        result = []
        for row in rows:
            summary: JsonDict
            assignee: JsonDict | None
            if kind == "task_result_review":
                target, target_id = "task", row["id"]
                initiator = assignee = people[row["primary_assignee_user_id"]]
                waiting, deadline, title = row["waiting"], row["due_at"], row["title"]
                summary = obj(
                    {"taskStatus": "awaiting_review", "hasResult": bool(row["result_text"])}
                )
                options = ["accept", "return"]
            elif kind == "task_deadline_request":
                target, target_id = "task", row["task_id"]
                initiator, assignee = (
                    people[row["requester_user_id"]],
                    people[row["primary_assignee_user_id"]],
                )
                waiting, deadline, title = row["created_at"], row["old_due_at"], row["title"]
                summary = obj(
                    {
                        "currentDueAt": stamp(row["old_due_at"]),
                        "proposedDueAt": stamp(row["proposed_due_at"]),
                        "reason": excerpt(row["reason"], 800),
                    }
                )
                options = ["approve", "reject"]
            elif kind == "task_creation_request":
                target, target_id = "task_proposal", row["id"]
                initiator, assignee = (
                    people[row["creator_user_id"]],
                    people[UUID(row["payload"]["assigneeId"])],
                )
                waiting, title = row["created_at"], row["payload"]["title"]
                deadline = (
                    datetime.fromisoformat(row["payload"]["dueAt"])
                    if row["payload"].get("dueAt")
                    else None
                )
                summary = obj({"proposedDueAt": stamp(deadline), "proposedAssignee": assignee})
                options = ["approve", "reject"] if self.can("tasks", "create") else ["reject"]
            else:
                target, target_id = "calendar_event", row["id"]
                initiator, assignee = people[row["organizer_user_id"]], None
                waiting, deadline, title = None, row["starts_at"], row["title"]
                summary = obj(
                    {
                        "startsAt": stamp(row["starts_at"]),
                        "endsAt": stamp(row["ends_at"]),
                        "myAttendanceStatus": "pending",
                    }
                )
                options = ["accepted", "declined"]
            result.append(
                obj(
                    {
                        "id": f"{kind}:{row['id']}",
                        "type": kind,
                        "target": {"type": target, "id": str(target_id)},
                        "title": title,
                        "initiator": initiator,
                        "assignee": assignee,
                        "deadline": stamp(deadline),
                        "waitingSince": stamp(waiting),
                        "summary": summary,
                        "possibleDecisions": options,
                        "executionAllowed": False,
                        "webUrl": None,
                    }
                )
            )
        return result

    async def overview(self) -> JsonDict:
        self.demand(["workspace.overview.read", "workspace.tasks.read"], "team_overview")
        self.demand([], "tasks")
        if self.user.role not in {"manager", "admin", "superadmin"}:
            raise ConnectorError(403, "permission_denied", "Обзор команды недоступен.")
        today = self.now.astimezone(LOCAL).replace(hour=0, minute=0, second=0, microsecond=0)
        day_end, week_end = today + timedelta(days=1), today + timedelta(days=8)
        counts = (
            await self.c.execute(
                select(
                    func.count().label("active"),
                    func.count().filter(overdue(self.now)).label("overdue"),
                    func.count()
                    .filter(tasks.c.due_at >= today, tasks.c.due_at < day_end)
                    .label("today"),
                    func.count()
                    .filter(tasks.c.due_at > self.now, tasks.c.due_at < week_end)
                    .label("week"),
                    func.count().filter(tasks.c.status == "awaiting_review").label("review"),
                ).where(task_scope(self.user), tasks.c.status.in_(ACTIVE))
            )
        ).one()
        if "workspace.decisions.read" in self.scopes:
            queue = await self.decisions({}, all_items=True)
            coverage = cast(dict[str, str], queue["coverage"])
            items = cast(list[JsonDict], queue["items"])
        else:
            coverage, items = dict.fromkeys(KINDS, "scope_missing"), []
        counters = {
            kind: {
                "state": coverage[kind],
                "value": sum(item["type"] == kind for item in items)
                if coverage[kind] == "available"
                else None,
            }
            for kind in KINDS
        }
        score = case(
            (overdue(self.now), 1000 + case((tasks.c.priority == "urgent", 80), else_=0)),
            (tasks.c.status == "awaiting_review", 900),
            (tasks.c.due_at < day_end, 800),
            (tasks.c.priority == "urgent", 700),
            (tasks.c.priority == "high", 600),
            (
                tasks.c.due_at < week_end,
                500 - func.floor(func.extract("epoch", tasks.c.due_at - self.now) / 86400),
            ),
            else_=0,
        )
        attention = (
            (
                await self.c.execute(
                    select(tasks)
                    .where(
                        task_scope(self.user),
                        tasks.c.status.in_(ACTIVE),
                        score > 0,
                        or_(
                            tasks.c.status != "awaiting_review",
                            tasks.c.author_user_id == self.user.id,
                        ),
                    )
                    .order_by(score.desc(), tasks.c.updated_at.desc(), tasks.c.id)
                    .limit(8)
                )
            )
            .mappings()
            .all()
        )

        def reason(row: RowMapping) -> str:
            if row["due_at"] < self.now if row["due_at"] else row["status"] == "overdue":
                return "overdue"
            if row["status"] == "awaiting_review":
                return "awaiting_my_review"
            if row["due_at"] and row["due_at"] < day_end:
                return "due_today"
            return {"urgent": "urgent_priority", "high": "high_priority"}.get(
                row["priority"], "due_soon"
            )

        return obj(
            {
                "data": {
                    "taskCounters": {
                        "active": counts.active,
                        "overdue": counts.overdue,
                        "dueToday": counts.today,
                        "dueNextSevenDays": counts.week,
                        "awaitingReviewInTeam": counts.review,
                    },
                    "decisionCounters": counters,
                    "attentionItems": [
                        {
                            "taskId": str(r["id"]),
                            "title": r["title"],
                            "reason": reason(r),
                            "dueAt": stamp(r["due_at"]),
                            "webUrl": None,
                        }
                        for r in attention
                    ],
                    "coverage": dict.fromkeys(EXCLUDED, "excluded"),
                }
            }
        )

    async def query(
        self, method: str, query: JsonDict, storage: ObjectStorage | None = None,
    ) -> JsonDict:
        schemas = {item[3]: (item[1], item[2]) for item in TOOL_SPECS}
        schemas["me"] = ("MeResponse", "EmptyInput")
        output, input_name = schemas[method]
        try:
            validator(input_name).validate(query)
            if "q" in query and not str(query["q"]).strip():
                raise ValueError("Blank search")
            if (
                "dueAfter" in query
                and "dueBefore" in query
                and (parse_timestamp(query["dueAfter"]) > parse_timestamp(query["dueBefore"]))
            ):
                raise ValueError("Reversed due dates")
        except (ValidationError, ValueError):
            raise ConnectorError(422, "validation_error", "Проверьте параметры запроса.") from None
        if method == "me":
            self.demand(["workspace.identity.read"])
            department = await self.c.execute(
                select(departments.c.id, departments.c.name).where(
                    departments.c.id == self.user.department_id
                )
            )
            row = department.first()
            result = obj(
                {
                    "data": {
                        "user": {
                            "id": str(self.user.id),
                            "name": self.user.full_name,
                            "role": self.user.role,
                            "jobTitle": self.user.job_title,
                            "department": {"id": str(row.id), "name": row.name} if row else None,
                        },
                        "connection": {
                            "id": str(self.token.grant_id),
                            "applicationName": "Workspace test inspector",
                            "grantedScopes": sorted(self.scopes),
                        },
                        "availableTools": self.available_tools(),
                        "accessMode": "read_only",
                    }
                }
            )
        elif method == "tasks":
            result = await self.task_list(query)
        elif method == "task":
            result = await self.task_detail(UUID(str(query["taskId"])))
        elif method == "calendar":
            result = await self.calendar_events(query)
        elif method == "calendar_history":
            result = await self.calendar_events(query, shared=True)
        elif method == "decisions":
            result = await self.decisions(query)
        elif method in FILE_METHOD_SCOPES:
            from .file_tools import query_files

            result = await query_files(self, method, query, storage)
        elif method in MODULE_TOOLS:
            from .module_reads import query_module

            result = await query_module(self, method, query)
        else:
            result = await self.overview()
        result["meta"] = obj(
            {
                "schemaVersion": "1.0",
                "requestId": str(uuid4()),
                "generatedAt": stamp(self.now),
                "timezone": "Asia/Tashkent",
                "readOnly": True,
            }
        )
        try:
            validator(output).validate(result)
        except ValidationError:
            raise ConnectorError(
                503, "temporarily_unavailable", "Не удалось проверить результат чтения."
            ) from None
        return result
