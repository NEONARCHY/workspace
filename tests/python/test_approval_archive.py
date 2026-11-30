import os
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from typing import Any
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.repository import (
    WorkspaceRepositoryError,
    _sync_trip_calendar_event,
    load_payment_archive,
    load_payment_archive_counts,
    load_trip_archive,
    load_trip_archive_counts,
    load_trip_map,
    load_workspace,
    read_trip_request,
)
from yuksalish_api.routers import workspace as workspace_router
from yuksalish_api.seed import seed_demo_data
from yuksalish_api.tables import (
    approval_requests,
    approval_templates,
    calendar_events,
    trip_request_employees,
    trip_requests,
    users,
)
from yuksalish_api.workspace_schemas import (
    ApprovalRequestResponse,
    ArchivePage,
    TripMapResponse,
    TripRequestResponse,
)


@pytest.fixture
async def archive_db() -> AsyncIterator[AsyncConnection]:
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    engine = create_async_engine(url)
    try:
        await seed_demo_data(engine)
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                yield connection
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


async def _actor(connection: AsyncConnection, *, admin: bool = False) -> AuthenticatedUser:
    identifier = uuid4()
    username = f"archive-{identifier.hex}"
    user = AuthenticatedUser(
        id=identifier, username=username, full_name=username,
        position_id=None, job_title=None, role="admin" if admin else "employee",
    )
    now = datetime.now(UTC)
    await connection.execute(insert(users).values(
        id=identifier, username=username, full_name=username, role=user.role,
        status="active", created_at=now, updated_at=now,
    ))
    return user


@pytest.mark.anyio
async def test_archive_paths_parse_filters_and_reserve_static_routes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app = FastAPI()
    app.include_router(workspace_router.router)
    connection = object()
    reader = AuthenticatedUser(
        id=uuid4(), username="test", full_name="Test", position_id=None, job_title=None,
        role="employee",
    )

    async def current_user() -> AuthenticatedUser:
        return reader

    async def database() -> object:
        return connection

    app.dependency_overrides[require_user] = current_user
    app.dependency_overrides[get_connection] = database
    payment_archive = AsyncMock(return_value=ArchivePage[ApprovalRequestResponse](
        items=[], total=31, offset=15,
    ))
    trip_archive = AsyncMock(return_value=ArchivePage[TripRequestResponse](
        items=[], total=0, offset=0,
    ))
    trip_map = AsyncMock(return_value=TripMapResponse(items=[]))
    monkeypatch.setattr(workspace_router, "load_payment_archive", payment_archive)
    monkeypatch.setattr(workspace_router, "load_trip_archive", trip_archive)
    monkeypatch.setattr(workspace_router, "load_trip_map", trip_map)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/approval-requests/archive", params={
            "status": "finished", "scope": "mine", "q": "archive", "offset": 15,
        })
        assert response.status_code == 200, response.text
        assert response.json() == {"items": [], "total": 31, "offset": 15}
        payment_archive.assert_awaited_once_with(
            connection, reader, "finished", "archive", "mine", 15,
        )
        invalid = await client.get("/trip-requests/archive?status=completed&offset=-1")
        assert invalid.status_code == 422
        trip_archive.assert_not_awaited()
        assert (await client.get("/trip-requests/map")).json() == {"items": []}
        trip_map.assert_awaited_once_with(connection, reader)


@pytest.mark.anyio
@pytest.mark.postgres
async def test_payment_archive_pages_counts_and_legacy_bootstrap(
    archive_db: AsyncConnection,
) -> None:
    connection = archive_db
    owner = await _actor(connection, admin=True)
    other = await _actor(connection)
    template = await connection.scalar(select(approval_templates.c.id).where(
        approval_templates.c.template_key == "payment", approval_templates.c.status == "published",
    ))
    assert template is not None
    now = datetime.now(UTC)
    search = uuid4().hex
    project_id = uuid4()
    approved_ids = sorted(uuid4() for _ in range(31))
    rejected_id, cancelled_id, active_id, foreign_id = (uuid4() for _ in range(4))

    def payment_values(
        request_id: UUID, status: str, requester_id: UUID, project: UUID | None = None,
    ) -> dict[str, Any]:
        return {
            "id": request_id, "template_id": template, "requester_user_id": requester_id,
            "responsible_user_id": requester_id, "title": f"Archive {search}",
            "payload": {"amount": 100, "purpose": search, "project_id": str(project) if project
                        else None},
            "status": status, "active_node_keys": [], "actor_overrides": {},
            "created_at": now, "updated_at": now, "finished_at": now,
        }

    await connection.execute(insert(approval_requests), [
        *(payment_values(item, "approved", owner.id, project_id if index == 0 else None)
          for index, item in enumerate(approved_ids)),
        payment_values(rejected_id, "rejected", owner.id),
        payment_values(cancelled_id, "cancelled", owner.id),
        payment_values(active_id, "running", owner.id),
        payment_values(foreign_id, "rejected", other.id),
    ])

    pages = [
        await load_payment_archive(connection, owner, "completed", search.upper(), "mine", offset)
        for offset in (0, 15, 30, 45)
    ]
    assert [(page.offset, page.total, len(page.items)) for page in pages] == [
        (0, 31, 15), (15, 31, 15), (30, 31, 1), (45, 31, 0),
    ]
    assert [item.id for page in pages for item in page.items] == [
        str(item) for item in reversed(approved_ids)
    ]
    for scope, cancelled in (("mine", 2), ("all", 3)):
        counts = await load_payment_archive_counts(connection, owner, search.upper(), scope)
        assert (counts.completed, counts.cancelled) == (31, cancelled)
        cancelled_page = await load_payment_archive(
            connection, owner, "cancelled", search, scope, 0,
        )
        assert cancelled_page.total == cancelled
    no_wildcards = await load_payment_archive_counts(connection, owner, f"{search}%", "all")
    assert no_wildcards.completed == no_wildcards.cancelled == 0

    legacy = await load_workspace(connection, owner)
    windowed = await load_workspace(connection, owner, windowed_approval_archive=True)
    record_ids = {str(item) for item in (*approved_ids, rejected_id, cancelled_id, foreign_id)}
    assert record_ids <= {item.id for item in legacy.requests}
    assert not (record_ids & {item.id for item in windowed.requests})
    assert str(active_id) in {item.id for item in windowed.requests}
    assert legacy.approval_archive_counts is None
    assert windowed.approval_archive_counts is not None
    links = {item.id: item for item in windowed.linked_archived_payments or []}
    assert links[str(approved_ids[0])].details.project_id == str(project_id)
    assert links[str(approved_ids[0])].stage_label == "Выполнено"
    assert str(approved_ids[1]) not in links


@pytest.mark.anyio
@pytest.mark.postgres
async def test_trip_archive_calendar_visibility_and_map_projection(
    archive_db: AsyncConnection,
) -> None:
    connection = archive_db
    traveler = await _actor(connection)
    other = await _actor(connection)
    now = datetime.now(UTC)
    day = date.today()
    search = uuid4().hex
    approved_id, revision_id, annulled_id, rejected_id, deleted_id, private_id = (
        uuid4() for _ in range(6)
    )

    def trip_values(
        request_id: UUID, status: str, requester: UUID,
        *, revision: str | None = None, deleted: bool = False,
    ) -> dict[str, Any]:
        return {
            "id": request_id, "requester_user_id": requester, "workflow_version": 3,
            "purpose": f"Archive {search}", "destination": "Tashkent",
            "start_date": day, "end_date": day, "stage": "rejected" if status == "rejected"
            else "approved", "status": status, "order_revision_stage": revision,
            "created_at": now, "updated_at": now, "finished_at": now,
            "deleted_at": now if deleted else None,
        }

    await connection.execute(insert(trip_requests), [
        trip_values(approved_id, "approved", other.id),
        trip_values(revision_id, "approved", traveler.id, revision="hr"),
        trip_values(annulled_id, "annulled", traveler.id),
        trip_values(rejected_id, "rejected", traveler.id),
        trip_values(deleted_id, "approved", traveler.id, deleted=True),
        trip_values(private_id, "approved", other.id),
    ])
    await connection.execute(insert(trip_request_employees).values(
        request_id=approved_id, user_id=traveler.id,
    ))
    approved = (await connection.execute(
        select(trip_requests).where(trip_requests.c.id == approved_id),
    )).mappings().one()
    await _sync_trip_calendar_event(connection, approved, approved=True, now=now)
    event_id = await connection.scalar(select(calendar_events.c.id).where(
        calendar_events.c.trip_request_id == approved_id,
    ))

    archived = await load_trip_archive(connection, traveler, "finished", search, "mine", 0)
    assert archived.total == 3
    assert {item.id for item in archived.items} == {
        str(approved_id), str(annulled_id), str(rejected_id),
    }
    participant_search = await load_trip_archive_counts(
        connection, traveler, traveler.full_name.upper(), "all",
    )
    assert (participant_search.completed, participant_search.cancelled) == (1, 0)
    assert (await read_trip_request(connection, traveler, approved_id)).id == str(approved_id)
    for hidden in (deleted_id, private_id):
        with pytest.raises(WorkspaceRepositoryError) as denied:
            await read_trip_request(connection, traveler, hidden)
        assert denied.value.status_code == 404

    legacy = await load_workspace(connection, traveler)
    windowed = await load_workspace(connection, traveler, windowed_approval_archive=True)
    assert event_id is not None
    assert str(event_id) in {event.id for event in legacy.calendar_events}
    assert str(event_id) in {event.id for event in windowed.calendar_events}
    assert str(approved_id) in {item.id for item in legacy.trip_requests}
    assert str(approved_id) not in {item.id for item in windowed.trip_requests}
    assert str(revision_id) in {item.id for item in windowed.trip_requests}

    projection = {item.id: item for item in (await load_trip_map(connection, traveler)).items}
    assert str(approved_id) in projection and str(revision_id) in projection
    assert {str(deleted_id), str(private_id), str(annulled_id)}.isdisjoint(projection)
    pin = projection[str(approved_id)].model_dump(by_alias=True, mode="json")
    assert set(pin) == {
        "id", "number", "status", "destination", "startDate", "endDate", "employeeIds",
    }
    assert pin["employeeIds"] == [str(traveler.id)]
