"""Independent route/SQL checks and disposable PostgreSQL paging scenarios."""

import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI, HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy import DateTime, insert, text, update
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.project_hub_paging import load_project_page
from yuksalish_api.project_hub_paging_schemas import ProjectHubPageQuery, ProjectHubPageResponse
from yuksalish_api.project_hub_schemas import ProjectHubResponse, ProjectWorkItemWrite
from yuksalish_api.project_hub_service import (
    grant_project_portfolio_access,
    require_portfolio_project,
)
from yuksalish_api.repository import WorkspaceRepositoryError
from yuksalish_api.routers import project_hub as hub_router
from yuksalish_api.tables import (
    project_hub_item_assignees,
    project_hub_items,
    project_hub_people,
    project_hub_projects,
    project_hub_workstreams,
    users,
)

NOW = datetime(2031, 3, 24, 12, tzinfo=UTC)
MAX_SAFE_BUDGET = 9_007_199_254_740_991


def actor(identifier: UUID, role: str = "manager") -> AuthenticatedUser:
    return AuthenticatedUser(
        id=identifier,
        username=f"paging-{identifier.hex[:10]}",
        full_name="Paging Test User",
        role=role,
        position_id=None,
        job_title=None,
    )


def empty_page() -> ProjectHubPageResponse:
    return ProjectHubPageResponse.model_validate(
        {
            "projects": [],
            "workstreams": [],
            "items": [],
            "requests": [],
            "summaries": [],
            "detail_project_id": None,
            "pagination": {"offset": 0, "total": 0, "has_more": False},
            "portfolio": {
                "counts": {"all": 0, "active": 0, "completed": 0, "attention": 0, "ending": 0},
                "budgets": [
                    {
                        "currency": "UZS",
                        "amount": str(MAX_SAFE_BUDGET * 31),
                        "active_amount": str(MAX_SAFE_BUDGET * 30),
                        "count": 31,
                    }
                ],
                "people": [],
                "deadlines": [],
                "deadline_counts": {"all": 0},
                "deadline_pagination": {"offset": 0, "total": 0, "has_more": False},
                "as_of": NOW,
            },
        }
    )


def route_app(*, authenticated: bool = True, saas: bool = False) -> FastAPI:
    app = FastAPI()
    app.state.settings = SimpleNamespace(saas_enabled=saas)
    app.include_router(hub_router.router, prefix="/api/v1")
    app.dependency_overrides[get_connection] = lambda: object()
    if authenticated:
        user = actor(uuid4())
        app.dependency_overrides[require_user] = lambda: user
    return app


def mock_permissions(
    monkeypatch: pytest.MonkeyPatch,
    *,
    mutable: bool = True,
    writable: bool = True,
) -> AsyncMock:
    permissions = AsyncMock(
        return_value={
            "project_hub": {
                "view": True,
                "create": mutable,
                "edit": mutable,
                "admin": mutable,
            }
        }
    )
    monkeypatch.setattr(hub_router, "module_permissions_for_user", permissions)
    monkeypatch.setattr(hub_router, "tenant_can_write", lambda _settings, _module: writable)
    return permissions


@pytest.mark.anyio
async def test_page_requires_authentication_before_loading(monkeypatch: pytest.MonkeyPatch) -> None:
    loader = AsyncMock(return_value=empty_page())
    monkeypatch.setattr(hub_router, "load_project_page", loader)
    async with AsyncClient(
        transport=ASGITransport(app=route_app(authenticated=False)), base_url="http://test"
    ) as client:
        response = await client.get("/api/v1/project-hub/page")
    assert response.status_code == 401
    loader.assert_not_awaited()


@pytest.mark.anyio
async def test_page_denies_missing_module_permission_before_data_loading(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loader = AsyncMock(return_value=empty_page())
    guard = AsyncMock(side_effect=HTTPException(403, "Module permission required"))
    monkeypatch.setattr(hub_router, "load_project_page", loader)
    monkeypatch.setattr(hub_router, "ensure_module_action", guard)
    async with AsyncClient(
        transport=ASGITransport(app=route_app()), base_url="http://test"
    ) as client:
        response = await client.get("/api/v1/project-hub/page")
    assert response.status_code == 403
    assert guard.await_args.args[2:] == ("project_hub", "view")
    loader.assert_not_awaited()


@pytest.mark.anyio
async def test_page_hides_out_of_scope_focus_as_not_found(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loader = AsyncMock(side_effect=WorkspaceRepositoryError(404, "Project was not found"))
    monkeypatch.setattr(hub_router, "load_project_page", loader)
    monkeypatch.setattr(hub_router, "ensure_module_action", AsyncMock())
    async with AsyncClient(
        transport=ASGITransport(app=route_app()), base_url="http://test"
    ) as client:
        response = await client.get("/api/v1/project-hub/page", params={"focusId": str(uuid4())})
    assert response.status_code == 404
    assert response.json() == {"detail": "Project was not found"}


@pytest.mark.anyio
@pytest.mark.parametrize(
    "query",
    [
        {"offset": "-1"},
        {"deadlineOffset": "-1"},
        {"timezoneOffset": "841"},
        {"timezone": "Invalid/Time_Zone"},
        {"currency": "GBP"},
        {"detailId": "not-a-uuid"},
        {"query": "x" * 241},
    ],
)
async def test_page_rejects_invalid_queries_without_loading(
    monkeypatch: pytest.MonkeyPatch,
    query: dict[str, str],
) -> None:
    loader = AsyncMock(return_value=empty_page())
    monkeypatch.setattr(hub_router, "load_project_page", loader)
    monkeypatch.setattr(hub_router, "ensure_module_action", AsyncMock())
    async with AsyncClient(
        transport=ASGITransport(app=route_app()), base_url="http://test"
    ) as client:
        response = await client.get("/api/v1/project-hub/page", params=query)
    assert response.status_code == 422
    loader.assert_not_awaited()


@pytest.mark.anyio
@pytest.mark.parametrize("saas", [False, True])
async def test_page_wire_contract_keeps_exact_totals_and_import_capability(
    monkeypatch: pytest.MonkeyPatch,
    saas: bool,
) -> None:
    loader = AsyncMock(return_value=empty_page())
    monkeypatch.setattr(hub_router, "load_project_page", loader)
    monkeypatch.setattr(hub_router, "ensure_module_action", AsyncMock())
    mock_permissions(monkeypatch)
    detail = uuid4()
    async with AsyncClient(
        transport=ASGITransport(app=route_app(saas=saas)), base_url="http://test"
    ) as client:
        response = await client.get(
            "/api/v1/project-hub/page",
            params={
                "includeDetail": "false",
                "detailId": str(detail),
                "timezoneOffset": "0",
                "timezone": "America/New_York",
            },
        )
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["canImportDocuments"] is not saas
    assert data["portfolio"]["budgets"][0]["amount"] == str(MAX_SAFE_BUDGET * 31)
    assert isinstance(data["portfolio"]["budgets"][0]["amount"], str)
    query = loader.await_args.args[2]
    assert (
        query.include_detail is False and query.detail_id == detail and query.timezone_offset == 0
    )
    assert query.timezone == "America/New_York"


@pytest.mark.anyio
@pytest.mark.parametrize(("mutable", "writable"), [(True, True), (False, True), (True, False)])
async def test_page_capabilities_use_effective_permissions_even_for_admins(
    monkeypatch: pytest.MonkeyPatch,
    mutable: bool,
    writable: bool,
) -> None:
    admin = actor(uuid4(), "admin")
    page = empty_page()
    page.projects = [
        ProjectHubResponse(
            id=str(uuid4()),
            code=f"PAGING-{index}",
            title="Synthetic project",
            manager_user_id=str(admin.id),
            created_by_user_id=str(admin.id),
            created_at=NOW,
            updated_at=NOW,
            approved_amount=0,
            can_edit=can_edit,
        )
        for index, can_edit in enumerate([True, False])
    ]
    monkeypatch.setattr(hub_router, "load_project_page", AsyncMock(return_value=page))
    monkeypatch.setattr(hub_router, "ensure_module_action", AsyncMock())
    permissions = mock_permissions(monkeypatch, mutable=mutable, writable=writable)
    app = route_app(saas=True)
    app.dependency_overrides[require_user] = lambda: admin
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/api/v1/project-hub/page")
    assert response.status_code == 200, response.text
    data = response.json()
    allowed = mutable and writable
    assert data["canWrite"] is writable
    assert data["canCreate"] is allowed and data["canAdmin"] is allowed
    assert [row["canEdit"] for row in data["projects"]] == [allowed, False]
    assert permissions.await_args.args[1].role == "admin"


class EmptyResult:
    def mappings(self) -> "EmptyResult":
        return self

    def one(self) -> dict[str, int]:
        return dict.fromkeys(
            ("all", "active", "completed", "attention", "ending", "overdue", "week", "month"), 0
        )

    def all(self) -> list[Any]:
        return []


class CompilingConnection:
    def __init__(self) -> None:
        self.statements: list[tuple[str, dict[str, Any]]] = []
        self.datetime_binds: list[tuple[str, str, datetime, Any]] = []

    def record(self, statement: Any) -> None:
        compiled = statement.compile(dialect=postgresql.dialect())
        self.statements.append((str(compiled), compiled.params))
        for parameter, name in compiled.bind_names.items():
            if isinstance(parameter.value, datetime):
                self.datetime_binds.append((str(compiled), name, parameter.value, parameter.type))

    async def execute(self, statement: Any) -> EmptyResult:
        self.record(statement)
        return EmptyResult()

    async def scalar(self, statement: Any) -> int:
        self.record(statement)
        return 0


@pytest.mark.anyio
@pytest.mark.parametrize("role", ["manager", "admin"])
@pytest.mark.parametrize("timezone", [None, "America/New_York"])
async def test_every_empty_page_query_compiles_and_windows_remain_bounded(
    role: str,
    timezone: str | None,
) -> None:
    connection = CompilingConnection()
    page = await load_project_page(
        cast(AsyncConnection, connection),
        actor(uuid4(), role),
        ProjectHubPageQuery(
            include_detail=False,
            offset=10**20,
            person_id=uuid4(),
            person_role="participant",
            timezone=timezone,
        ),
        now=NOW,
    )
    assert page.projects == page.workstreams == page.items == []
    assert page.pagination.offset == 0 and page.pagination.limit == 15
    project_windows = [
        (sql, params)
        for sql, params in connection.statements
        if "project_hub_projects.code" in sql and "LIMIT" in sql
    ]
    assert len(project_windows) == 1
    assert 15 in project_windows[0][1].values()
    deadline_windows = [
        (sql, params)
        for sql, params in connection.statements
        if "portfolio_deadlines" in sql and "LIMIT" in sql
    ]
    assert len(deadline_windows) == 1 and 15 in deadline_windows[0][1].values()
    if timezone is not None:
        assert any(timezone in params.values() for _, params in connection.statements)


@pytest.mark.anyio
@pytest.mark.parametrize("timezone", [None, "America/New_York"])
async def test_date_counts_and_deadlines_bind_aware_current_times_as_timestamptz(
    timezone: str | None,
) -> None:
    connection = CompilingConnection()
    await load_project_page(
        cast(AsyncConnection, connection),
        actor(uuid4()),
        ProjectHubPageQuery(include_detail=False, timezone=timezone),
        now=NOW,
    )
    groups = {
        "date_counts": [
            bind
            for bind in connection.datetime_binds
            if "AS attention" in bind[0] and "AS ending" in bind[0]
        ],
        "deadlines": [
            bind for bind in connection.datetime_binds if "portfolio_deadlines" in bind[0]
        ],
    }
    for name, bindings in groups.items():
        assert bindings, f"{name} did not bind the supplied current time"
        assert any(value == NOW for _, _, value, _ in bindings)
        invalid = [
            (parameter, value, datatype)
            for _, parameter, value, datatype in bindings
            if not isinstance(datatype, DateTime) or datatype.timezone is not True
        ]
        assert not invalid, f"{name} bound aware datetimes without timezone support: {invalid}"


@pytest.mark.anyio
async def test_cancelled_page_load_propagates_cancellation() -> None:
    connection = AsyncMock(spec=AsyncConnection)
    connection.execute.side_effect = asyncio.CancelledError
    with pytest.raises(asyncio.CancelledError):
        await load_project_page(connection, actor(uuid4()), ProjectHubPageQuery(), now=NOW)
    assert connection.execute.await_count == 1


@dataclass
class PagingFixture:
    connection: AsyncConnection
    manager: AuthenticatedUser
    responsible: AuthenticatedUser
    assignee: AuthenticatedUser
    approver: AuthenticatedUser
    admin: AuthenticatedUser
    project_ids: list[UUID]
    hidden_id: UUID
    prefix: str
    item_ids: dict[str, UUID]


def synthetic_work_rows(
    project_ids: list[UUID],
    hidden_id: UUID,
    stream_ids: dict[UUID, UUID],
    creator_id: UUID,
    prefix: str,
) -> tuple[list[dict[str, Any]], dict[str, UUID]]:
    works = []
    item_ids = {}
    for label, project, status, due in [
        ("late", project_ids[0], "active", NOW - timedelta(days=2)),
        ("future", project_ids[0], "planned", NOW + timedelta(days=2)),
        ("undated", project_ids[0], "planned", None),
        ("rejected", project_ids[0], "rejected", NOW - timedelta(days=3)),
        ("cancelled", project_ids[0], "cancelled", NOW - timedelta(days=3)),
        ("completed", project_ids[0], "completed", NOW - timedelta(days=3)),
        ("later", project_ids[1], "active", NOW + timedelta(days=40)),
        ("finished-project", project_ids[30], "active", NOW - timedelta(days=4)),
        ("hidden", hidden_id, "active", NOW - timedelta(days=5)),
    ]:
        identifier = uuid4()
        item_ids[label] = identifier
        row = {
            "id": identifier,
            "project_id": project,
            "workstream_id": stream_ids[project],
            "kind": "event" if label == "future" else "task",
            "schedule_pending": False,
            "title": f"{prefix} {label}",
            "description": "",
            "starts_at": due - timedelta(hours=1)
            if label == "future" and due is not None
            else None,
            "due_at": due,
            "budget": 0,
            "status": status,
            "calendar_event_id": None,
            "created_by_user_id": creator_id,
            "created_at": NOW,
            "updated_at": NOW,
        }
        ProjectWorkItemWrite.model_validate({**row, "workstream_id": str(stream_ids[project])})
        works.append(row)
    return works, item_ids


def test_synthetic_work_fixture_satisfies_production_write_contract() -> None:
    project_ids = [uuid4() for _ in range(31)]
    hidden_id = uuid4()
    stream_ids = {identifier: uuid4() for identifier in [*project_ids, hidden_id]}
    works, item_ids = synthetic_work_rows(
        project_ids, hidden_id, stream_ids, uuid4(), "PAGING-UNIT"
    )
    assert len(works) == len(item_ids) == 9
    future = next(row for row in works if row["id"] == item_ids["future"])
    assert future["starts_at"] == future["due_at"] - timedelta(hours=1)


@asynccontextmanager
async def paging_fixture() -> AsyncIterator[PagingFixture]:
    database_url = os.environ.get("YUKSALISH_TEST_DATABASE_URL") or os.environ.get(
        "TEST_DATABASE_URL"
    )
    if not database_url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    engine = create_async_engine(database_url)
    identifiers = [uuid4() for _ in range(6)]
    manager, responsible, assignee, approver, admin, outsider = [
        actor(identifier, "admin" if index == 4 else "manager" if index == 0 else "employee")
        for index, identifier in enumerate(identifiers)
    ]
    prefix = f"PAGING-{uuid4().hex[:12]}"
    project_ids = [uuid4() for _ in range(31)]
    hidden_id = uuid4()
    stream_ids = {identifier: uuid4() for identifier in [*project_ids, hidden_id]}
    try:
        works, item_ids = synthetic_work_rows(
            project_ids, hidden_id, stream_ids, manager.id, prefix
        )
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                await connection.execute(text("SET LOCAL TIME ZONE 'America/New_York'"))
                await connection.execute(
                    insert(users),
                    [
                        {
                            "id": user.id,
                            "username": user.username,
                            "full_name": user.full_name,
                            "role": user.role,
                            "status": "active",
                            "created_at": NOW,
                            "updated_at": NOW,
                        }
                        for user in [manager, responsible, assignee, approver, admin, outsider]
                    ],
                )
                projects = []
                for index, identifier in enumerate(project_ids):
                    projects.append(
                        {
                            "id": identifier,
                            "code": f"{prefix}-{index:02}",
                            "title": f"{prefix} project {index:02}"
                            + (" literal%_" if index == 0 else ""),
                            "description": "Synthetic paging fixture",
                            "manager_user_id": manager.id,
                            "created_by_user_id": manager.id,
                            "created_at": NOW,
                            "updated_at": NOW,
                            "start_date": None,
                            "end_date": date(2031, 3, 23)
                            if index == 0
                            else date(2031, 3, 24)
                            if index == 2
                            else date(2031, 3, 24) + timedelta(days=index),
                            "budget": MAX_SAFE_BUDGET if index < 28 else 100 if index < 30 else 200,
                            "currency": "UZS" if index < 28 else "USD" if index < 30 else "EUR",
                            "access_status": "closed",
                            "lifecycle_status": "completed" if index == 30 else "active",
                            "payment_approver_user_ids": None,
                        }
                    )
                projects.append(
                    {
                        **projects[0],
                        "id": hidden_id,
                        "code": f"{prefix}-hidden",
                        "title": f"{prefix} hidden",
                        "manager_user_id": outsider.id,
                        "budget": 999,
                        "currency": "USD",
                    }
                )
                await connection.execute(insert(project_hub_projects), projects)
                await connection.execute(
                    insert(project_hub_people),
                    [
                        {
                            "project_id": identifier,
                            "user_id": responsible.id,
                            "kind": "responsible",
                            "sort_order": 0,
                        }
                        for identifier in project_ids
                    ]
                    + [
                        {
                            "project_id": project_ids[0],
                            "user_id": approver.id,
                            "kind": "approver",
                            "sort_order": 0,
                        }
                    ],
                )
                await connection.execute(
                    insert(project_hub_workstreams),
                    [
                        {
                            "id": stream_ids[identifier],
                            "project_id": identifier,
                            "title": "Workstream",
                            "description": "",
                            "sort_order": 0,
                            "created_by_user_id": manager.id,
                            "created_at": NOW,
                            "updated_at": NOW,
                        }
                        for identifier in [*project_ids, hidden_id]
                    ],
                )
                await connection.execute(insert(project_hub_items), works)
                await connection.execute(
                    insert(project_hub_item_assignees),
                    [
                        {"item_id": identifier, "user_id": responsible.id}
                        for identifier in item_ids.values()
                    ]
                    + [{"item_id": item_ids["late"], "user_id": assignee.id}],
                )
                yield PagingFixture(
                    connection,
                    manager,
                    responsible,
                    assignee,
                    approver,
                    admin,
                    project_ids,
                    hidden_id,
                    prefix,
                    item_ids,
                )
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


@pytest.mark.anyio
@pytest.mark.postgres
async def test_postgres_page_boundaries_exact_totals_and_selected_only_details(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with paging_fixture() as data:
        first = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                sort="title",
                detail_id=data.project_ids[1],
            ),
            now=NOW,
        )
        assert [row.id for row in first.projects] == list(map(str, data.project_ids[:15]))
        assert first.pagination.total == 31 and first.pagination.has_more
        assert first.detail_project_id == str(data.project_ids[1])
        assert {row.project_id for row in first.workstreams} == {str(data.project_ids[1])}
        assert {row.id for row in first.items} == {str(data.item_ids["later"])}
        assert len(first.summaries) == 15
        totals = {row.currency: row for row in first.portfolio.budgets}
        assert totals["UZS"].amount == totals["UZS"].active_amount == str(MAX_SAFE_BUDGET * 28)
        assert totals["USD"].amount == "200" and totals["EUR"].active_amount == "0"
        assert first.portfolio.counts.all == 31 and first.portfolio.counts.completed == 1
        second = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                sort="title",
                offset=15,
                include_detail=False,
            ),
            now=NOW,
        )
        assert [row.id for row in second.projects] == list(map(str, data.project_ids[15:30]))
        assert second.workstreams == second.items == [] and second.detail_project_id is None
        assert second.portfolio.budgets == first.portfolio.budgets
        last = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                sort="title",
                offset=999_999,
                include_detail=False,
            ),
            now=NOW,
        )
        assert last.pagination.offset == 30 and not last.pagination.has_more
        assert [row.id for row in last.projects] == [str(data.project_ids[30])]
        focused = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                sort="title",
                focus_id=data.project_ids[30],
                detail_id=data.project_ids[30],
            ),
            now=NOW,
        )
        assert focused.pagination.offset == 30 and focused.detail_project_id == str(
            data.project_ids[30]
        )
        escaped = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                query="literal%_",
                include_detail=False,
            ),
            now=NOW,
        )
        assert [row.id for row in escaped.projects] == [str(data.project_ids[0])]
        assert escaped.portfolio.budgets == first.portfolio.budgets
        app = route_app(saas=True)
        app.dependency_overrides[require_user] = lambda: data.manager
        app.dependency_overrides[get_connection] = lambda: data.connection
        monkeypatch.setattr(hub_router, "ensure_module_action", AsyncMock())
        mock_permissions(monkeypatch)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get(
                "/api/v1/project-hub/page",
                params={
                    "sort": "title",
                    "offset": "15",
                    "includeDetail": "false",
                },
            )
        assert response.status_code == 200, response.text
        wire_page = response.json()
        assert [row["id"] for row in wire_page["projects"]] == list(
            map(str, data.project_ids[15:30])
        )
        assert wire_page["canImportDocuments"] is False
        assert wire_page["items"] == wire_page["workstreams"] == []
        assert next(
            row["amount"] for row in wire_page["portfolio"]["budgets"] if row["currency"] == "UZS"
        ) == str(MAX_SAFE_BUDGET * 28)


@pytest.mark.anyio
@pytest.mark.postgres
async def test_postgres_portfolio_scope_cannot_be_expanded_by_details_or_people_filters() -> None:
    async with paging_fixture() as data:
        for viewer in [data.manager, data.responsible]:
            page = await load_project_page(
                data.connection,
                viewer,
                ProjectHubPageQuery(
                    detail_id=data.hidden_id,
                    include_detail=True,
                ),
                now=NOW,
            )
            assert page.portfolio.counts.all == 31
            assert str(data.hidden_id) not in {project.id for project in page.projects}
            assert all(item.project_id != str(data.hidden_id) for item in page.items)
            assert all(item.project_id != str(data.hidden_id) for item in page.portfolio.deadlines)
            with pytest.raises(WorkspaceRepositoryError) as missing:
                await load_project_page(
                    data.connection,
                    viewer,
                    ProjectHubPageQuery(
                        focus_id=data.hidden_id,
                    ),
                    now=NOW,
                )
            assert missing.value.status_code == 404
        for viewer in [data.assignee, data.approver]:
            empty = await load_project_page(
                data.connection,
                viewer,
                ProjectHubPageQuery(
                    person_id=data.manager.id,
                    person_role="manager",
                    include_detail=False,
                ),
                now=NOW,
            )
            assert empty.projects == [] and empty.portfolio.counts.all == 0
            assert (
                empty.portfolio.budgets == empty.portfolio.people == empty.portfolio.deadlines == []
            )
        admin = await load_project_page(
            data.connection,
            data.admin,
            ProjectHubPageQuery(
                query=data.prefix,
                focus_id=data.hidden_id,
                detail_id=data.hidden_id,
            ),
            now=NOW,
        )
        assert str(data.hidden_id) in {project.id for project in admin.projects}

        named_viewer = data.assignee
        with pytest.raises(WorkspaceRepositoryError) as not_admin:
            await grant_project_portfolio_access(data.connection, named_viewer, {data.approver.id})
        assert not_admin.value.status_code == 403
        assert await grant_project_portfolio_access(
            data.connection, data.admin, {named_viewer.id},
        ) == [named_viewer.id]
        with pytest.raises(WorkspaceRepositoryError) as wrong_count:
            await grant_project_portfolio_access(
                data.connection, data.admin, {named_viewer.id}, expected_new=2,
            )
        assert wrong_count.value.status_code == 409
        assert await grant_project_portfolio_access(
            data.connection, data.admin, {named_viewer.id}, expected_new=1,
        ) == [named_viewer.id]
        assert await grant_project_portfolio_access(
            data.connection, data.admin, {named_viewer.id}, expected_new=0,
        ) == []

        page = await load_project_page(
            data.connection,
            named_viewer,
            ProjectHubPageQuery(
                query=data.prefix, focus_id=data.hidden_id, detail_id=data.hidden_id,
            ),
            now=NOW,
        )
        assert page.portfolio.counts.all == 32
        visible = next(project for project in page.projects if project.id == str(data.hidden_id))
        assert not visible.can_edit
        hidden_row = await require_portfolio_project(
            data.connection, named_viewer, data.hidden_id,
        )
        assert hidden_row["id"] == data.hidden_id
        with pytest.raises(WorkspaceRepositoryError) as edit_denied:
            await require_portfolio_project(
                data.connection, named_viewer, data.hidden_id, edit=True,
            )
        assert edit_denied.value.status_code == 403
        with pytest.raises(WorkspaceRepositoryError) as still_hidden:
            await require_portfolio_project(data.connection, data.approver, data.hidden_id)
        assert still_hidden.value.status_code == 404


@pytest.mark.anyio
@pytest.mark.postgres
async def test_postgres_deadlines_statuses_timezone_boundaries_and_deduplicated_people() -> None:
    async with paging_fixture() as data:
        page = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                sort="title",
                timezone_offset=-300,
                include_detail=False,
            ),
            now=NOW,
        )
        summary = next(row for row in page.summaries if row.project_id == str(data.project_ids[0]))
        assert (
            summary.open,
            summary.overdue,
            summary.rejected,
            summary.completed,
            summary.cancelled,
            summary.progress_total,
        ) == (3, 1, 1, 1, 1, 5)
        assert page.portfolio.deadline_counts == {"all": 33, "overdue": 2, "week": 7, "month": 30}
        assert len(page.portfolio.deadlines) == 15 and page.portfolio.deadline_pagination.has_more
        dates = page.portfolio.deadlines
        omitted = {
            str(data.item_ids[key])
            for key in (
                "cancelled",
                "completed",
                "rejected",
                "finished-project",
                "hidden",
                "undated",
            )
        }
        assert not omitted.intersection(row.item_id for row in dates)
        member = next(row for row in page.portfolio.people if row.id == str(data.responsible.id))
        assert (member.participating, member.open_works, member.overdue_works) == (31, 4, 1)
        last = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                include_detail=False,
                deadline_offset=999_999,
            ),
            now=NOW,
        )
        assert last.portfolio.deadline_pagination.offset == 30
        assert len(last.portfolio.deadlines) == 3
        assert not last.portfolio.deadline_pagination.has_more
        overdue = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                include_detail=False,
                deadline_offset=999_999,
                deadline_period="overdue",
            ),
            now=NOW,
        )
        assert overdue.portfolio.deadline_pagination.offset == 0
        assert overdue.portfolio.deadline_pagination.total == 2
        assert {row.id for row in overdue.portfolio.deadlines} == {
            f"project:{data.project_ids[0]}",
            f"work:{data.item_ids['late']}",
        }
        local_end = datetime.combine(
            date(2031, 3, 24), time(23, 59, 59, 999000), ZoneInfo("Asia/Tashkent")
        ).astimezone(UTC)
        before = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                query="project 02",
                slice="attention",
                timezone_offset=-300,
                timezone="Asia/Tashkent",
                include_detail=False,
            ),
            now=local_end,
        )
        assert before.pagination.total == 0
        after = await load_project_page(
            data.connection,
            data.manager,
            ProjectHubPageQuery(
                query="project 02",
                slice="attention",
                timezone_offset=-300,
                timezone="Asia/Tashkent",
                include_detail=False,
            ),
            now=local_end + timedelta(milliseconds=1),
        )
        assert after.pagination.total == 1


@pytest.mark.anyio
@pytest.mark.postgres
@pytest.mark.parametrize(
    ("end_date", "opposite_season_offset"),
    [(date(2031, 3, 9), 300), (date(2031, 11, 2), 240)],
    ids=["new-york-spring-forward", "new-york-fall-back"],
)
async def test_postgres_iana_deadline_follows_date_specific_dst(
    end_date: date,
    opposite_season_offset: int,
) -> None:
    async with paging_fixture() as data:
        project_id = data.project_ids[2]
        await data.connection.execute(
            update(project_hub_projects)
            .where(
                project_hub_projects.c.id == project_id,
            )
            .values(end_date=end_date)
        )
        expected = datetime.combine(
            end_date,
            time(23, 59, 59, 999000),
            ZoneInfo("America/New_York"),
        ).astimezone(UTC)
        query = ProjectHubPageQuery(
            query="project 02",
            slice="attention",
            include_detail=False,
            timezone="America/New_York",
            timezone_offset=opposite_season_offset,
            deadline_period="overdue",
            deadline_offset=999_999,
        )
        at_end = await load_project_page(data.connection, data.manager, query, now=expected)
        assert at_end.pagination.total == 0
        after_end = await load_project_page(
            data.connection,
            data.manager,
            query,
            now=expected + timedelta(milliseconds=1),
        )
        assert [project.id for project in after_end.projects] == [str(project_id)]
        deadline = next(
            row for row in after_end.portfolio.deadlines if row.id == f"project:{project_id}"
        )
        assert deadline.time == int(expected.timestamp() * 1000)
