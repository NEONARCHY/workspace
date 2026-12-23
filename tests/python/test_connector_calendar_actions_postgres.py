"""Synthetic calendar changes; every fixture and domain operation is rolled back."""

import asyncio
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import func, insert, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_calendar as calendar
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.project_hub_schemas import (
    ProjectHubWrite,
    ProjectWorkItemWrite,
    ProjectWorkstreamWrite,
)
from yuksalish_api.project_hub_service import (
    publish_event,
    save_item,
    save_project,
    save_workstream,
)
from yuksalish_api.repository import create_trip_request
from yuksalish_api.settings import Settings
from yuksalish_api.tables import (
    calendar_event_attendees,
    calendar_events,
    module_access_rules,
    project_hub_items,
    users,
    workspace_notifications,
)
from yuksalish_api.workspace_schemas import CreateTripRequest

TOOLS = {spec.name: spec for spec in calendar.TOOLS}


def database_url():
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Disposable connector PostgreSQL is not configured")
    parsed = make_url(url)
    assert parsed.host in {"localhost", "127.0.0.1", "::1"}
    assert (parsed.database or "").startswith("yuksalish_test_connector")
    return url


@asynccontextmanager
async def scenario():
    url = database_url()
    engine = create_async_engine(url)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                settings = Settings(_env_file=None, environment="test", database_url=url,
                                    telegram_notifications_mode="off")
                contexts = {}
                now = datetime.now(UTC)
                for name, role in [("host", "employee"), ("guest", "employee"),
                                   ("foreign", "employee"), ("admin", "superadmin")]:
                    user_id = uuid4()
                    username = "synthetic-calendar-" + user_id.hex
                    await connection.execute(insert(users).values(
                        id=user_id, username=username, full_name="Synthetic calendar " + name,
                        role=role, status="active", created_at=now, updated_at=now,
                    ))
                    actor = AuthenticatedUser(
                        user_id, username, "Synthetic calendar " + name, None, None, role,
                    )
                    contexts[name] = ActionContext(
                        connection, actor, settings, InMemoryObjectStorage(),
                    )
                yield connection, contexts
                assert transaction.is_active, "Calendar tools must not commit"
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


async def execute(ctx, name, values):
    spec = TOOLS[name]
    if not spec.read_only:
        values = {"requestId": str(uuid4()), **values}
    return await spec.prepare(values).execute(ctx)


async def context(ctx, event_id, **page):
    return await execute(ctx, "get_calendar_event_action_context", {"eventId": event_id, **page})


def version(state):
    return {"eventId": state["resourceId"], "expectedUpdatedAt": state["expectedUpdatedAt"]}


def fields(start, *attendees):
    return {"eventType": "meeting", "title": "Synthetic calendar meeting",
            "description": "Synthetic description", "location": "Synthetic room",
            "color": "#0091A8", "iconKey": "meeting", "allDay": False,
            "startsAt": start.isoformat(), "endsAt": (start + timedelta(hours=1)).isoformat(),
            "attendeeIds": [str(person.user.id) for person in attendees]}


async def attendance(connection, event_id, ctx):
    return await connection.scalar(select(calendar_event_attendees.c.status).where(
        calendar_event_attendees.c.event_id == UUID(event_id),
        calendar_event_attendees.c.user_id == ctx.user.id,
    ))


@pytest.mark.postgres
def test_calendar_authorization_versions_reservations_and_notifications():
    async def run():
        async with scenario() as (connection, actors):
            host, guest, foreign = (actors[key] for key in ("host", "guest", "foreign"))
            start = datetime.now(UTC) + timedelta(days=90)
            receipt = await execute(host, "create_calendar_event", {"event": fields(start, guest)})
            event_id = receipt["resourceId"]
            assert set(receipt) == {"resourceType", "resourceId", "status", "updatedAt"}
            assert host.events == [{"type": "calendar.created", "entityId": event_id}]
            state = await context(host, event_id)
            assert state["allowedActions"] == ["edit", "cancel"]
            assert (await context(guest, event_id))["allowedActions"] == ["accept", "decline"]
            assert (await context(foreign, event_id))["allowedActions"] == []
            notice_filter = (
                workspace_notifications.c.user_id == guest.user.id,
                workspace_notifications.c.event_key == f"calendar:invitation:{event_id}",
            )
            notice = (await connection.execute(select(workspace_notifications).where(
                *notice_filter,
            ))).mappings().one()
            assert notice["requires_action"] and notice["resolved_at"] is None
            for command, extra in [
                ("cancel_calendar_event", {}),
                ("update_calendar_event", {"changes": {"title": "Forbidden"}}),
                ("respond_to_calendar_invitation", {"status": "accepted"}),
            ]:
                with pytest.raises(WorkspaceRepositoryError) as denied:
                    await execute(foreign, command, {**version(state), **extra})
                assert denied.value.status_code == 403
                assert foreign.events == []
            assert await attendance(connection, event_id, guest) == "pending"
            unchanged = await context(host, event_id)
            assert unchanged["expectedUpdatedAt"] == state["expectedUpdatedAt"]

            response = await execute(guest, "respond_to_calendar_invitation", {
                **version(state), "status": "accepted",
            })
            assert response["updatedAt"] != state["expectedUpdatedAt"]
            assert await attendance(connection, event_id, guest) == "accepted"
            assert await connection.scalar(select(workspace_notifications.c.resolved_at).where(
                *notice_filter,
            )) is not None
            assert await connection.scalar(select(func.count()).select_from(
                workspace_notifications,
            ).where(workspace_notifications.c.user_id == host.user.id,
                    workspace_notifications.c.event_key ==
                    f"calendar:response:{event_id}:{guest.user.id}:accepted")) == 1
            events = list(guest.events)
            with pytest.raises(WorkspaceRepositoryError) as stale:
                await execute(guest, "respond_to_calendar_invitation", {
                    **version(state), "status": "declined",
                })
            assert stale.value.status_code == 409 and guest.events == events
            assert await attendance(connection, event_id, guest) == "accepted"

            state = await context(host, event_id)
            await execute(host, "update_calendar_event", {
                **version(state), "changes": {"title": "Synthetic renamed"},
            })
            changed = await context(host, event_id)
            assert changed["description"] == "Synthetic description"
            assert changed["location"] == "Synthetic room" and changed["color"] == "#0091A8"
            assert await attendance(connection, event_id, guest) == "accepted"
            assert changed["attendees"]["totalCount"] == 2
            with pytest.raises(WorkspaceRepositoryError) as stale:
                await execute(host, "cancel_calendar_event", version(state))
            assert stale.value.status_code == 409

            shifted = start + timedelta(days=1)
            await execute(host, "update_calendar_event", {
                **version(changed), "changes": {
                    "startsAt": shifted.isoformat(),
                    "endsAt": (shifted + timedelta(hours=1)).isoformat(),
                },
            })
            assert await attendance(connection, event_id, guest) == "pending"
            notice = (await connection.execute(select(workspace_notifications).where(
                *notice_filter,
            ))).mappings().one()
            assert notice["resolved_at"] is None and notice["read_at"] is None
            busy = await execute(guest, "create_calendar_event", {"event": fields(shifted)})
            state = await context(guest, event_id)
            with pytest.raises(WorkspaceRepositoryError) as busy_error:
                await execute(guest, "respond_to_calendar_invitation", {
                    **version(state), "status": "accepted",
                })
            assert busy_error.value.status_code == 409
            assert await attendance(connection, event_id, guest) == "pending"
            await execute(guest, "cancel_calendar_event", version(
                await context(guest, busy["resourceId"]),
            ))
            await execute(guest, "respond_to_calendar_invitation", {
                **version(state), "status": "accepted",
            })
            state = await context(guest, event_id)
            await execute(guest, "respond_to_calendar_invitation", {
                **version(state), "status": "declined",
            })
            state = await context(host, event_id)
            cancelled = await execute(host, "cancel_calendar_event", version(state))
            assert cancelled["status"] == "cancelled"
            assert (await context(guest, event_id))["allowedActions"] == []
            assert await connection.scalar(select(workspace_notifications.c.resolved_at).where(
                *notice_filter,
            )) is not None
            with pytest.raises(WorkspaceRepositoryError) as past:
                await execute(host, "create_calendar_event", {
                    "event": fields(datetime.now(UTC) - timedelta(days=2)),
                })
            assert past.value.status_code == 422

    asyncio.run(run())


@pytest.mark.postgres
def test_calendar_keeps_published_project_links_and_trip_visibility():
    async def run():
        async with scenario() as (connection, actors):
            admin, foreign = actors["admin"], actors["foreign"]
            start = datetime.now(UTC) + timedelta(days=95)
            project = await save_project(connection, admin.user, ProjectHubWrite(
                code=uuid4().hex[:12], title="Synthetic calendar project",
                manager_user_id=str(admin.user.id), access_status="open",
            ))
            stream = await save_workstream(connection, admin.user, UUID(project.id),
                                          ProjectWorkstreamWrite(title="Synthetic direction"))
            item = await save_item(connection, admin.user, UUID(project.id), ProjectWorkItemWrite(
                kind="event", title="Synthetic published event", workstream_id=stream.id,
                starts_at=start, due_at=start + timedelta(hours=1),
            ))
            published = await publish_event(connection, admin.user, UUID(project.id), UUID(item.id))
            event_id = published.calendar_event_id
            state = await context(admin, event_id)
            with pytest.raises(WorkspaceRepositoryError) as relink:
                await execute(admin, "update_calendar_event", {
                    **version(state), "changes": {
                        "projectId": None, "workstreamId": None, "projectItemId": None,
                    },
                })
            assert relink.value.status_code == 409
            await execute(admin, "update_calendar_event", {
                **version(state), "changes": {"title": "Synthetic project rename"},
            })
            assert await connection.scalar(select(project_hub_items.c.title).where(
                project_hub_items.c.id == UUID(item.id),
            )) == "Synthetic project rename"
            state = await context(admin, event_id)
            assert state["projectId"] == project.id and state["projectItemId"] == item.id
            await execute(admin, "cancel_calendar_event", version(state))
            assert await connection.scalar(select(project_hub_items.c.status).where(
                project_hub_items.c.id == UUID(item.id),
            )) == "cancelled"

            host = actors["host"]
            trip = await create_trip_request(connection, host.user, CreateTripRequest(
                destination="Synthetic destination", purpose="Synthetic test trip",
                start_date=start.date(), end_date=start.date(), employee_ids=[str(host.user.id)],
            ))
            created = await execute(host, "create_calendar_event", {
                "event": fields(start + timedelta(days=2), foreign),
            })
            event_id = created["resourceId"]
            await connection.execute(update(calendar_events).where(
                calendar_events.c.id == UUID(event_id),
            ).values(trip_request_id=UUID(trip.id)))
            state = await context(host, event_id)
            assert state["linkedTrip"] and state["allowedActions"] == []
            # An invitation is insufficient to reveal a private trip's calendar record.
            with pytest.raises(WorkspaceRepositoryError) as hidden:
                await context(foreign, event_id)
            assert hidden.value.status_code == 404
            for name, extra in [
                ("cancel_calendar_event", {}),
                ("update_calendar_event", {"changes": {"title": "Not allowed"}}),
            ]:
                with pytest.raises(WorkspaceRepositoryError) as official:
                    await execute(host, name, {**version(state), **extra})
                assert official.value.status_code == 409
            assert await connection.scalar(select(calendar_events.c.status).where(
                calendar_events.c.id == UUID(event_id),
            )) == "scheduled"

    asyncio.run(run())


@pytest.mark.postgres
def test_calendar_context_pagination_and_live_module_rights():
    async def run():
        async with scenario() as (connection, actors):
            host = actors["host"]
            created = await execute(host, "create_calendar_event", {
                "event": fields(datetime.now(UTC) + timedelta(days=100), actors["guest"]),
            })
            state = await context(host, created["resourceId"], attendeeLimit=1)
            second = await context(host, created["resourceId"], attendeeLimit=1, attendeeOffset=1)
            assert state["attendees"]["truncated"] and not second["attendees"]["truncated"]
            assert state["attendees"]["items"] != second["attendees"]["items"]
            assert len(state["attendees"]["items"]) == 1
            now = datetime.now(UTC)
            # Model an existing mass-audience event without notifying anyone.
            extra_ids = [uuid4() for _ in range(101)]
            await connection.execute(insert(users), [{
                "id": user_id, "username": "synthetic-audience-" + user_id.hex,
                "full_name": "Synthetic audience", "role": "employee", "status": "active",
                "created_at": now, "updated_at": now,
            } for user_id in extra_ids])
            await connection.execute(insert(calendar_event_attendees), [{
                "event_id": UUID(created["resourceId"]), "user_id": user_id, "status": "pending",
                "responded_at": None,
            } for user_id in extra_ids])
            page = await context(host, created["resourceId"], attendeeLimit=30)
            assert len(page["attendees"]["items"]) == 30
            assert page["attendees"]["totalCount"] == 103
            with pytest.raises(WorkspaceRepositoryError) as mass_audience:
                await execute(host, "update_calendar_event", {
                    **version(page), "changes": {"title": "Must preserve all invitees"},
                })
            assert mass_audience.value.status_code == 409
            assert (await context(host, created["resourceId"]))["title"] == state["title"]
            assert (await context(host, created["resourceId"]))["attendees"]["totalCount"] == 103
            rule = uuid4()
            await connection.execute(insert(module_access_rules).values(
                id=rule, subject_type="user", subject_key=str(host.user.id), module_key="calendar",
                permissions={"view": True, "edit": False, "create": False},
                created_by_user_id=actors["admin"].user.id, created_at=now, updated_at=now,
            ))
            assert (await context(host, created["resourceId"]))["allowedActions"] == []
            with pytest.raises(HTTPException) as denied:
                await execute(host, "cancel_calendar_event", version(state))
            assert denied.value.status_code == 403
            await connection.execute(update(module_access_rules).where(
                module_access_rules.c.id == rule,
            ).values(permissions={"view": False}))
            with pytest.raises(HTTPException):
                await context(host, created["resourceId"])

    asyncio.run(run())


@pytest.mark.postgres
def test_calendar_missing_context_is_safe_in_real_readonly_transaction():
    async def run():
        engine = create_async_engine(database_url())
        try:
            async with engine.connect() as connection:
                transaction = await connection.begin()
                try:
                    await connection.execute(text("SET TRANSACTION READ ONLY"))
                    actor = AuthenticatedUser(
                        uuid4(), "synthetic-readonly", "Synthetic", None, None, "superadmin",
                    )
                    ctx = ActionContext(connection, actor, Settings(_env_file=None),
                                        InMemoryObjectStorage())
                    with pytest.raises(WorkspaceRepositoryError) as missing:
                        await context(ctx, str(uuid4()))
                    assert missing.value.status_code == 404 and ctx.events == []
                    assert await connection.scalar(text("SHOW transaction_read_only")) == "on"
                finally:
                    await transaction.rollback()
        finally:
            await engine.dispose()

    asyncio.run(run())
