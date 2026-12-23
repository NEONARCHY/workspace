"""Project MCP commands preserve domain authorization, concurrency and ordinary services."""

import asyncio
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from jsonschema import ValidationError as SchemaError
from pydantic import ValidationError
from sqlalchemy.dialects import postgresql

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_projects as projects
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.project_hub_schemas import (
    ProjectHubResponse,
    ProjectHubWrite,
    ProjectWorkItemResponse,
    ProjectWorkItemWrite,
    ProjectWorkstreamResponse,
    ProjectWorkstreamWrite,
)


class Rows:
    def __init__(self, entries=()):
        self.entries = list(entries)

    def mappings(self):
        return self

    def scalars(self):
        return self

    def all(self):
        return self.entries

    def first(self):
        return self.entries[0] if self.entries else None


class Connection:
    def __init__(self, entries=()):
        self.entries = entries
        self.statements = []

    async def execute(self, statement):
        self.statements.append(statement)
        assert statement.is_select, "Context lookups must never mutate or lock rows"
        return Rows(self.entries)


class Context:
    def __init__(self, entries=(), denied=False):
        self.connection = Connection(entries)
        self.user = AuthenticatedUser(
            id=uuid4(),
            username="synthetic",
            full_name="Synthetic Manager",
            role="manager",
            position_id=None,
            job_title=None,
        )
        self.settings = SimpleNamespace(saas_enabled=False)
        self.required = []
        self.events = []
        self.denied = denied

    async def require(self, module, action):
        self.required.append((module, action))
        if self.denied:
            raise HTTPException(403, "Synthetic module permission denial")

    def emit(self, event_type, identifier):
        self.events.append({"type": event_type, "entityId": str(identifier)})


def spec(name):
    return next(item for item in projects.TOOLS if item.name == name)


def run(name, ctx, arguments):
    return asyncio.run(spec(name).prepare(arguments).execute(ctx))


def project(**changes):
    now = datetime.now(UTC)
    return ProjectHubResponse(
        **{
            "id": str(uuid4()),
            "code": "SYNTHETIC",
            "title": "Synthetic project",
            "description": "Preserved description",
            "manager_user_id": str(uuid4()),
            "responsible_user_ids": [str(uuid4())],
            "approver_user_ids": [str(uuid4())],
            "payment_approver_user_ids": [str(uuid4())],
            "budget": 1000,
            "currency": "USD",
            "created_by_user_id": str(uuid4()),
            "created_at": now,
            "updated_at": now,
            "approved_amount": 0,
            "can_edit": True,
            **changes,
        }
    )


def workstream(**changes):
    now = datetime.now(UTC)
    return ProjectWorkstreamResponse(
        **{
            "id": str(uuid4()),
            "project_id": str(uuid4()),
            "title": "Synthetic direction",
            "description": "Preserved direction",
            "sort_order": 1,
            "start_date": date(2030, 1, 1),
            "end_date": date(2030, 2, 1),
            "created_at": now,
            "updated_at": now,
            **changes,
        }
    )


def item(**changes):
    now = datetime.now(UTC)
    return ProjectWorkItemResponse(
        **{
            "id": str(uuid4()),
            "project_id": str(uuid4()),
            "workstream_id": str(uuid4()),
            "kind": "task",
            "title": "Synthetic work",
            "description": "Preserved work",
            "budget": 75,
            "assignee_user_ids": [str(uuid4())],
            "status": "planned",
            "calendar_event_id": None,
            "created_by_user_id": str(uuid4()),
            "created_at": now,
            "updated_at": now,
            "request_count": 0,
            "approved_request_count": 0,
            **changes,
        }
    )


def row(result):
    values = result.model_dump()
    for key in ("id", "manager_user_id", "project_id", "workstream_id"):
        if key in values:
            values[key] = UUID(values[key])
    return values


def test_schema_boundary_is_closed_requires_uuid_version_and_real_direction():
    valid = {
        "requestId": str(uuid4()),
        "project": {
            "code": "Synthetic",
            "title": "Synthetic",
            "managerUserId": str(uuid4()),
        },
    }
    spec("create_project").prepare(valid)
    for bad in (
        {**valid, "force": True},
        {**valid, "project": {**valid["project"], "externalFileUrl": "https://example.invalid"}},
        {**valid, "project": {**valid["project"], "managerUserId": "not-a-uuid"}},
        {"project": valid["project"]},
    ):
        with pytest.raises(SchemaError):
            spec("create_project").prepare(bad)
    edit = {
        "requestId": str(uuid4()),
        "projectId": str(uuid4()),
        "changes": {"title": "Changed"},
    }
    with pytest.raises(SchemaError):
        spec("edit_project").prepare(edit)
    with pytest.raises(ValidationError):
        spec("edit_project").prepare({**edit, "expectedUpdatedAt": "2030-01-01T10:00:00"})
    for changes in ({}, {"title": None}, {"responsibleUserIds": None}):
        with pytest.raises(ValidationError):
            spec("edit_project").prepare(
                {
                    **edit,
                    "expectedUpdatedAt": datetime.now(UTC).isoformat(),
                    "changes": changes,
                }
            )
    with pytest.raises(SchemaError):
        spec("create_project_work_item").prepare(
            {
                "requestId": str(uuid4()),
                "projectId": str(uuid4()),
                "item": {"title": "Synthetic", "kind": "task"},
            }
        )
    for name, arguments in (
        ("search_project_options", {}),
        ("get_project_creation_options", {}),
        ("get_project_context", {"projectId": str(uuid4())}),
        (
            "get_project_workstream_context",
            {
                "projectId": str(uuid4()),
                "workstreamId": str(uuid4()),
            },
        ),
        ("get_project_work_item_context", {"projectId": str(uuid4()), "itemId": str(uuid4())}),
    ):
        with pytest.raises(SchemaError):
            spec(name).prepare({**arguments, "limit": 31})


def test_all_contexts_are_read_only_and_mutations_require_durable_request_id():
    assert len({tool.name for tool in projects.TOOLS}) == 12
    for tool in projects.TOOLS:
        assert tool.module == "project_hub" and tool.scope == "workspace.projects.write"
        assert tool.input_schema["additionalProperties"] is False
        assert tool.read_only == tool.name.startswith(("get_", "search_"))
        if not tool.read_only:
            assert "requestId" in tool.input_schema["required"]
        assert not tool.destructive and not tool.open_world


@pytest.mark.parametrize(
    "name,field,factory,normal,model",
    [
        ("create_project", "project", project, "save_project", ProjectHubWrite),
        (
            "create_project_workstream",
            "workstream",
            workstream,
            "save_workstream",
            ProjectWorkstreamWrite,
        ),
        ("create_project_work_item", "item", item, "save_item", ProjectWorkItemWrite),
    ],
)
def test_creation_routes_through_normal_service_and_returns_minimal_receipt(
    monkeypatch,
    name,
    field,
    factory,
    normal,
    model,
):
    ctx = Context()
    result = factory()
    domain = AsyncMock(return_value=result)
    monkeypatch.setattr(projects.service, normal, domain)
    fields = result.model_dump(mode="json", by_alias=True, include=set(model.model_fields))
    arguments = {"requestId": str(uuid4()), field: fields}
    if field != "project":
        arguments["projectId"] = str(result.project_id)
    receipt = run(name, ctx, arguments)
    assert ctx.required == [("project_hub", "create")]
    args = domain.await_args.args
    assert args[0] is ctx.connection and args[1] is ctx.user
    assert type(args[-1]) is model
    assert receipt["resourceId"] == result.id
    assert set(receipt) <= {"resourceType", "resourceId", "status", "updatedAt"}
    assert ctx.events == [{"type": "workspace.changed", "entityId": result.id}]


def test_module_denial_precedes_domain_mutation(monkeypatch):
    domain = AsyncMock()
    monkeypatch.setattr(projects.service, "save_project", domain)
    ctx = Context(denied=True)
    with pytest.raises(HTTPException) as denied:
        run(
            "create_project",
            ctx,
            {
                "requestId": str(uuid4()),
                "project": {
                    "code": "Synthetic",
                    "title": "Synthetic",
                    "managerUserId": str(ctx.user.id),
                },
            },
        )
    assert denied.value.status_code == 403
    domain.assert_not_awaited()
    assert not ctx.events


@pytest.mark.parametrize(
    "name,factory,normal,id_field",
    [
        ("edit_project", project, "save_project", None),
        ("edit_project_workstream", workstream, "save_workstream", "workstreamId"),
        ("edit_project_work_item", item, "save_item", "itemId"),
        ("set_project_work_item_status", item, "set_item_status", "itemId"),
    ],
)
def test_stale_guard_holds_project_then_target_lock_before_domain_write(
    monkeypatch,
    name,
    factory,
    normal,
    id_field,
):
    ctx = Context()
    result = factory()
    target = row(result)
    guard = AsyncMock(return_value=target)
    monkeypatch.setattr(projects.service, "_require_project", guard)
    ctx.connection.entries = [target]
    domain = AsyncMock()
    monkeypatch.setattr(projects.service, normal, domain)
    arguments = {
        "requestId": str(uuid4()),
        "projectId": str(uuid4()),
        "expectedUpdatedAt": (result.updated_at - timedelta(seconds=1)).isoformat(),
    }
    if id_field:
        arguments[id_field] = result.id
    if name == "set_project_work_item_status":
        arguments.update(expectedStatus="planned", status="active")
    else:
        arguments["changes"] = {"title": "Changed"}
    with pytest.raises(WorkspaceRepositoryError) as stale:
        run(name, ctx, arguments)
    assert stale.value.status_code == 409
    assert guard.await_args.kwargs == {"edit": True, "lock": True}
    if id_field:
        statement = str(ctx.connection.statements[0].compile(dialect=postgresql.dialect()))
        assert "FOR UPDATE" in statement
        assert "project_id =" in statement
    domain.assert_not_awaited()
    assert not ctx.events


@pytest.mark.parametrize("status", [403, 404])
def test_object_denial_propagates_without_touching_target(monkeypatch, status):
    ctx = Context()
    monkeypatch.setattr(
        projects.service,
        "_require_project",
        AsyncMock(
            side_effect=WorkspaceRepositoryError(status, "Synthetic project denial"),
        ),
    )
    with pytest.raises(WorkspaceRepositoryError) as denied:
        run(
            "edit_project_work_item",
            ctx,
            {
                "requestId": str(uuid4()),
                "projectId": str(uuid4()),
                "itemId": str(uuid4()),
                "expectedUpdatedAt": datetime.now(UTC).isoformat(),
                "changes": {"title": "Changed"},
            },
        )
    assert denied.value.status_code == status
    assert not ctx.connection.statements and not ctx.events


@pytest.mark.parametrize(
    "name,factory,normal,response,id_field,model",
    [
        ("edit_project", project, "save_project", "_project_response", None, ProjectHubWrite),
        (
            "edit_project_workstream",
            workstream,
            "save_workstream",
            None,
            "workstreamId",
            ProjectWorkstreamWrite,
        ),
        (
            "edit_project_work_item",
            item,
            "save_item",
            "_item_response",
            "itemId",
            ProjectWorkItemWrite,
        ),
    ],
)
def test_partial_edits_preserve_omitted_participants_budget_dates_and_direction(
    monkeypatch,
    name,
    factory,
    normal,
    response,
    id_field,
    model,
):
    ctx = Context()
    result = factory()
    target = row(result)
    monkeypatch.setattr(projects.service, "_require_project", AsyncMock(return_value=target))
    ctx.connection.entries = [target]
    if response:
        monkeypatch.setattr(projects.service, response, AsyncMock(return_value=result))
    domain = AsyncMock(return_value=result)
    monkeypatch.setattr(projects.service, normal, domain)
    arguments = {
        "requestId": str(uuid4()),
        "projectId": str(uuid4()),
        "expectedUpdatedAt": result.updated_at.isoformat(),
        "changes": {"title": "Changed"},
    }
    if id_field:
        arguments[id_field] = result.id
    run(name, ctx, arguments)
    payload = domain.await_args.args[-2]
    expected = model.model_validate(result.model_dump()).model_dump()
    assert payload.model_dump() == {**expected, "title": "Changed"}
    assert ctx.required == [("project_hub", "edit")]


@pytest.mark.parametrize("name,target,field", [
    ("edit_project", {}, "startDate"),
    ("edit_project", {}, "endDate"),
    ("edit_project", {}, "paymentApproverUserIds"),
    ("edit_project_workstream", {"workstreamId": str(uuid4())}, "startDate"),
    ("edit_project_workstream", {"workstreamId": str(uuid4())}, "endDate"),
    ("edit_project_work_item", {"itemId": str(uuid4())}, "startsAt"),
    ("edit_project_work_item", {"itemId": str(uuid4())}, "dueAt"),
])
def test_sparse_project_fingerprint_distinguishes_omission_from_explicit_null(name, target, field):
    arguments = {"requestId": str(uuid4()), "projectId": str(uuid4()),
                 "expectedUpdatedAt": datetime.now(UTC).isoformat(),
                 **target, "changes": {"title": "Synthetic rename"}}
    omitted = spec(name).prepare(arguments)
    cleared = spec(name).prepare({
        **arguments, "changes": {"title": "Synthetic rename", field: None},
    })
    assert omitted.arguments["changes"] == {"title": "Synthetic rename"}
    assert cleared.arguments["changes"] == {"title": "Synthetic rename", field: None}
    assert omitted.arguments != cleared.arguments
    assert spec(name).prepare(arguments).arguments == omitted.arguments


def test_status_uses_normal_expected_status_and_reason_guards(monkeypatch):
    ctx = Context()
    result = item()
    target = row(result)
    monkeypatch.setattr(projects.service, "_require_project", AsyncMock(return_value=target))
    ctx.connection.entries = [target]
    domain = AsyncMock(side_effect=WorkspaceRepositoryError(422, "Synthetic reason required"))
    monkeypatch.setattr(projects.service, "set_item_status", domain)
    with pytest.raises(WorkspaceRepositoryError) as denied:
        run(
            "set_project_work_item_status",
            ctx,
            {
                "requestId": str(uuid4()),
                "projectId": result.project_id,
                "itemId": result.id,
                "expectedUpdatedAt": result.updated_at.isoformat(),
                "expectedStatus": "planned",
                "status": "rejected",
                "comment": "",
            },
        )
    assert denied.value.status_code == 422
    payload = domain.await_args.args[-1]
    assert (payload.expected_status, payload.status, payload.comment) == ("planned", "rejected", "")
    assert not ctx.events


def test_context_keeps_portfolio_visibility_even_for_open_or_assigned_project(monkeypatch):
    ctx = Context()
    monkeypatch.setattr(projects.service, "_project_row", AsyncMock(return_value=row(project())))
    monkeypatch.setattr(
        projects.service, "_can_view_project_portfolio", AsyncMock(return_value=False)
    )
    with pytest.raises(WorkspaceRepositoryError) as hidden:
        run("get_project_context", ctx, {"projectId": str(uuid4())})
    assert hidden.value.status_code == 404
    assert not ctx.connection.statements


def test_portfolio_reader_uses_portfolio_guard_without_narrowing_to_project_participants(
    monkeypatch,
):
    ctx = Context()
    target = row(project(access_status="closed"))
    monkeypatch.setattr(projects.service, "_project_row", AsyncMock(return_value=target))
    portfolio = AsyncMock(return_value=True)
    monkeypatch.setattr(projects.service, "_can_view_project_portfolio", portfolio)
    participant_guard = AsyncMock(
        side_effect=AssertionError("Portfolio uses its own access policy")
    )
    monkeypatch.setattr(projects.service, "_require_project", participant_guard)
    assert asyncio.run(projects._visible_project(ctx, target["id"])) is target
    portfolio.assert_awaited_once_with(ctx.connection, ctx.user, target)
    participant_guard.assert_not_awaited()


@pytest.mark.parametrize(
    "published,status,kind,expected",
    [
        (True, "cancelled", "event", []),
        (True, "planned", "event", ["active", "completed", "cancelled"]),
        (False, "planned", "task", ["active", "completed", "rejected", "cancelled"]),
    ],
)
def test_item_context_is_bounded_select_only_and_matches_normal_transition_limits(
    monkeypatch,
    published,
    status,
    kind,
    expected,
):
    ctx = Context([uuid4()])
    parent = row(project(manager_user_id=str(ctx.user.id)))
    result = item(
        status=status,
        kind=kind,
        schedule_pending=kind == "event",
        calendar_event_id=str(uuid4()) if published else None,
    )
    monkeypatch.setattr(projects, "_visible_project", AsyncMock(return_value=parent))
    monkeypatch.setattr(projects, "_child", AsyncMock(return_value=row(result)))
    monkeypatch.setattr(projects, "_rights", AsyncMock(return_value={"edit": True}))
    context = run(
        "get_project_work_item_context",
        ctx,
        {
            "projectId": str(parent["id"]),
            "itemId": result.id,
            "limit": 30,
        },
    )
    assert context["allowedStatusTargets"] == expected
    assert context["canEdit"] == (not published)
    assert context["expectedUpdatedAt"] == result.updated_at.isoformat()
    statement = ctx.connection.statements[0]
    assert statement._limit_clause.value == 30
    assert statement._for_update_arg is None
    assert not ctx.events


def test_project_search_uses_sql_portfolio_scope_escaped_query_and_bounded_page(monkeypatch):
    ctx = Context()
    result = project(manager_user_id=str(ctx.user.id))
    ctx.connection.entries = [row(result)]
    monkeypatch.setattr(projects, "_rights", AsyncMock(return_value={"edit": True}))
    answer = run("search_project_options", ctx, {"search": "%_", "limit": 30})
    assert answer["projects"][0]["id"] == result.id
    statement = ctx.connection.statements[0]
    compiled = statement.compile(dialect=postgresql.dialect())
    assert "project_hub_people" in str(compiled) and "manager_user_id =" in str(compiled)
    assert "ESCAPE" in str(compiled)
    assert statement._limit_clause.value == 30
    assert statement._for_update_arg is None
    assert not ctx.events
