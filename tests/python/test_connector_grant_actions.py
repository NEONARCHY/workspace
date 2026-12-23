"""Closed grant commands, minimal receipts, read-only contexts and revision guards."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from jsonschema import ValidationError as SchemaError
from pydantic import ValidationError

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_grants as grants
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.settings import Settings

NOW = datetime(2030, 1, 5, 12, tzinfo=UTC)


def context():
    actor = AuthenticatedUser(
        id=uuid4(), username="synthetic", full_name="Synthetic User",
        role="employee", position_id=None, job_title=None,
    )
    ctx = ActionContext(AsyncMock(), actor, Settings(_env_file=None), InMemoryObjectStorage())
    ctx.require = AsyncMock()
    return ctx


def spec(name):
    return next(item for item in grants.TOOLS if item.name == name)


def create_args():
    return {
        "requestId": str(uuid4()), "title": "Synthetic grant",
        "assigneeId": str(uuid4()), "dueAt": NOW.isoformat(),
    }


def action_args(action="approve_launch", **changes):
    return {
        "requestId": str(uuid4()), "grantId": str(uuid4()),
        "expectedRevision": 2, "action": action, **changes,
    }


def result():
    return SimpleNamespace(
        id=str(uuid4()), status="launch_review", revision=1, updated_at=NOW,
        description="private", result_text="private result", events=["private history"],
    )


def row():
    return {
        "id": uuid4(), "title": "Synthetic grant", "description": "private description",
        "assignee_id": uuid4(), "co_assignee_ids": [str(uuid4())], "due_at": NOW,
        "status": "launch_review", "revision": 2, "workflow_version": 2, "updated_at": NOW,
        "checklist": [{"id": str(uuid4()), "title": f"Step {i}", "completed": False}
                      for i in range(35)],
        "result_text": "private result", "registry": {"donor": "private donor"},
    }


def test_grant_tools_have_closed_schemas_and_read_only_contexts():
    assert len(grants.TOOLS) == 5
    for operation in grants.TOOLS:
        assert operation.scope == "workspace.grants.write"
        assert operation.module == "grants"
        assert operation.input_schema["additionalProperties"] is False
        if operation.read_only:
            assert "requestId" not in operation.input_schema.get("properties", {})
            assert not operation.destructive
        else:
            assert "requestId" in operation.input_schema["required"]


@pytest.mark.parametrize("field", ["actorUserId", "authorUserId", "leaderUserId", "files", "force"])
def test_create_rejects_impersonation_reviewers_files_and_force(field):
    args = create_args()
    with pytest.raises(SchemaError):
        spec("create_grant").prepare({**args, field: str(uuid4())})
    del args["requestId"]
    with pytest.raises(SchemaError):
        spec("create_grant").prepare(args)


@pytest.mark.parametrize("changes", [
    {"dueAt": "2030-01-05T12:00:00"}, {"checklist": [" "]},
    {"checklist": ["Repeated", "Repeated"]}, {"checklist": ["x" * 501]},
])
def test_create_reuses_grant_field_validation(changes):
    with pytest.raises((SchemaError, ValidationError)):
        spec("create_grant").prepare({**create_args(), **changes})


def test_context_has_bounded_pagination_and_no_request_id():
    operation = spec("get_grant_action_context")
    for invalid in (
        {"checklistLimit": 31}, {"checklistOffset": -1}, {"checklistOffset": 101},
        {"requestId": str(uuid4())},
    ):
        with pytest.raises(SchemaError):
            operation.prepare({"grantId": str(uuid4()), **invalid})


@pytest.mark.parametrize("changes", [
    {}, {"title": None}, {"description": None}, {"coAssigneeIds": None},
    {"dueAt": "2030-01-05T12:00:00"}, {"expectedRevision": 0, "title": "Edited"},
])
def test_edit_requires_changes_and_exact_positive_revision(changes):
    with pytest.raises((SchemaError, ValidationError)):
        spec("edit_grant").prepare({
            "requestId": str(uuid4()), "grantId": str(uuid4()), "expectedRevision": 1,
            **changes,
        })


@pytest.mark.parametrize("action,changes", [
    ("submit", {}), ("return", {"text": " "}), ("comment", {}),
    ("return_launch", {}), ("reject_launch", {}),
    ("check", {"itemId": str(uuid4())}), ("check", {"completed": False}),
    ("approve", {"completed": True}), ("approve", {"itemId": str(uuid4())}),
    ("extend_deadline", {"dueAt": NOW.isoformat(), "text": "x"}),
    ("request_deadline", {"text": "Need time"}),
    ("approve_deadline", {}), ("reject_deadline", {"deadlineRequestId": str(uuid4())}),
    ("approve", {"deadlineRequestId": str(uuid4())}),
    ("approve", {"dueAt": NOW.isoformat()}),
])
def test_lifecycle_requires_action_specific_inputs(action, changes):
    with pytest.raises((SchemaError, ValidationError)):
        spec("act_on_grant").prepare(action_args(action, **changes))


@pytest.mark.anyio
async def test_creation_context_only_reads_route_and_never_emits(monkeypatch):
    ctx = context()
    settings = AsyncMock(return_value=SimpleNamespace(
        leader_user_id=str(uuid4()), chair_user_id=str(uuid4()), revision=1,
    ))
    monkeypatch.setattr(grants.grant_service, "get_settings", settings)
    receipt = await spec("get_grant_creation_context").prepare({}).execute(ctx)
    ctx.require.assert_awaited_once_with("grants", "create")
    assert receipt["routeConfigured"] is True
    assert set(receipt) == {"leaderUserId", "chairUserId", "routeConfigured", "notice"}
    assert not ctx.events
    ctx.connection.execute.assert_not_awaited()


@pytest.mark.anyio
async def test_action_context_uses_service_rights_and_bounded_minimal_data(monkeypatch):
    ctx, grant_row = context(), row()
    access = AsyncMock(return_value=grant_row)
    rights = AsyncMock(return_value=["comment", "submit"])
    monkeypatch.setattr(grants.grant_service, "access_grant", access)
    monkeypatch.setattr(grants.grant_service, "_actions", rights)
    monkeypatch.setattr(grants.grant_deadlines, "pending", AsyncMock(return_value=None))
    receipt = await spec("get_grant_action_context").prepare({
        "grantId": str(grant_row["id"]), "checklistOffset": 30, "checklistLimit": 5,
    }).execute(ctx)
    ctx.require.assert_awaited_once_with("grants", "view")
    assert access.await_args.kwargs == {}
    rights.assert_awaited_once_with(ctx.connection, grant_row, ctx.user, pending=None)
    assert receipt["allowedActions"] == ["comment", "submit"]
    assert receipt["expectedRevision"] == 2
    assert len(receipt["checklist"]) == 5
    assert receipt["checklistTotal"] == 35
    assert receipt["hasMoreChecklist"] is False
    assert not {"description", "resultText", "events", "attachments", "registry"} & receipt.keys()
    assert "private" not in str(receipt)
    assert not ctx.events


@pytest.mark.anyio
async def test_create_uses_current_actor_and_returns_minimal_receipt(monkeypatch):
    ctx, created = context(), result()
    service = AsyncMock(return_value=created)
    monkeypatch.setattr(grants.grant_service, "create_grant", service)
    args = create_args()
    receipt = await spec("create_grant").prepare(args).execute(ctx)
    ctx.require.assert_awaited_once_with("grants", "create")
    assert service.await_args.args[:2] == (ctx.connection, ctx.user)
    assert str(service.await_args.args[2].request_id) == args["requestId"]
    assert set(receipt) == {"resourceType", "resourceId", "status", "revision", "updatedAt"}
    assert "private" not in str(receipt)
    assert ctx.events == [{"type": "grant.created", "entityId": created.id}]


@pytest.mark.anyio
async def test_partial_edit_locks_and_preserves_unspecified_data(monkeypatch):
    ctx, grant_row, edited = context(), row(), result()
    access = AsyncMock(return_value=grant_row)
    service = AsyncMock(return_value=edited)
    monkeypatch.setattr(grants.grant_service, "access_grant", access)
    monkeypatch.setattr(grants.grant_service, "edit_grant", service)
    await spec("edit_grant").prepare({
        "requestId": str(uuid4()), "grantId": str(grant_row["id"]),
        "expectedRevision": 2, "title": "Changed title",
    }).execute(ctx)
    access.assert_awaited_once_with(ctx.connection, ctx.user, grant_row["id"], lock=True)
    ctx.require.assert_awaited_once_with("grants", "edit")
    payload = service.await_args.args[3]
    assert payload.title == "Changed title"
    assert payload.description == grant_row["description"]
    assert payload.checklist == [item["title"] for item in grant_row["checklist"]]
    assert payload.co_assignee_ids == [UUID(grant_row["co_assignee_ids"][0])]
    assert ctx.events == [{"type": "grant.updated", "entityId": edited.id}]


@pytest.mark.anyio
async def test_stale_partial_edit_never_calls_mutator_or_emits(monkeypatch):
    ctx, grant_row = context(), row()
    monkeypatch.setattr(grants.grant_service, "access_grant", AsyncMock(return_value=grant_row))
    service = AsyncMock()
    monkeypatch.setattr(grants.grant_service, "edit_grant", service)
    with pytest.raises(WorkspaceRepositoryError) as error:
        await spec("edit_grant").prepare({
            "requestId": str(uuid4()), "grantId": str(grant_row["id"]),
            "expectedRevision": 1, "description": "Changed",
        }).execute(ctx)
    assert error.value.status_code == 409
    service.assert_not_awaited()
    assert not ctx.events


@pytest.mark.anyio
@pytest.mark.parametrize("action", ["approve_launch", "approve", "comment", "approve_deadline"])
async def test_lifecycle_preserves_guards_and_separates_deadline_request_id(monkeypatch, action):
    ctx, updated, deadline_id = context(), result(), uuid4()
    service = AsyncMock(return_value=updated)
    monkeypatch.setattr(grants.grant_service, "act_on_grant", service)
    changes = {"text": "Synthetic comment"} if action == "comment" else {}
    if action == "approve_deadline":
        changes["deadlineRequestId"] = str(deadline_id)
    args = action_args(action, **changes)
    await spec("act_on_grant").prepare(args).execute(ctx)
    ctx.require.assert_awaited_once_with(
        "grants", "approve" if action in grants.grant_service.REVIEW_ACTIONS else "edit",
    )
    assert service.await_args.args[1] is ctx.user
    payload = service.await_args.args[3]
    assert payload.expected_revision == args["expectedRevision"]
    assert payload.request_id == (deadline_id if action == "approve_deadline" else None)
    assert ctx.events == [{"type": "grant.updated", "entityId": updated.id}]


@pytest.mark.anyio
async def test_permissions_and_domain_denials_never_emit_success(monkeypatch):
    ctx = context()
    service = AsyncMock(side_effect=WorkspaceRepositoryError(403, "Only the named reviewer"))
    monkeypatch.setattr(grants.grant_service, "act_on_grant", service)
    with pytest.raises(WorkspaceRepositoryError):
        await spec("act_on_grant").prepare(action_args()).execute(ctx)
    assert not ctx.events
    ctx.require.side_effect = WorkspaceRepositoryError(403, "Missing module action")
    service.reset_mock()
    with pytest.raises(WorkspaceRepositoryError):
        await spec("act_on_grant").prepare(action_args()).execute(ctx)
    service.assert_not_awaited()
    assert not ctx.events
