"""Closed schemas, stale guards and unchanged legal-document orchestration."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from jsonschema import ValidationError as SchemaError
from pydantic import ValidationError

from yuksalish_api import trip_actions_service as pipeline
from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_absence as absence
from yuksalish_api.connector import actions_approvals as payment
from yuksalish_api.connector import actions_trips as trip
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.connector.action_versions import lock_current
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.settings import Settings
from yuksalish_api.tables import approval_requests
from yuksalish_api.workspace_schemas import TripActionRequest

NOW = datetime(2030, 1, 5, 12, tzinfo=UTC)


def context():
    actor = AuthenticatedUser(
        id=uuid4(), username="synthetic", full_name="Synthetic User",
        role="employee", position_id=None, job_title=None,
    )
    ctx = ActionContext(
        AsyncMock(), actor, Settings(_env_file=None), InMemoryObjectStorage(),
    )
    ctx.require = AsyncMock()
    return ctx


def spec(name):
    return next(
        item for item in (*payment.TOOLS, *absence.TOOLS, *trip.TOOLS) if item.name == name
    )


@pytest.mark.parametrize(
    "name,payload",
    [
        ("create_payment_request", {"payment": {"title": "Synthetic", "amount": 100}}),
        ("create_absence", {"absence": {
            "kind": "sick_leave", "reason": "Synthetic",
            "startsAt": "2030-01-01T09:00:00+05:00", "endsAt": "2030-01-02T18:00:00+05:00",
        }}),
        ("create_leave", {"leave": {"applicationText": "Synthetic", "startsOn": "2030-02-01"}}),
        ("create_trip", {"trip": {
            "destination": "Synthetic", "startDate": "2030-01-01",
            "endDate": "2030-01-02", "employeeIds": [str(uuid4())],
        }}),
    ],
)
def test_creation_contract_requires_request_id_and_rejects_impersonation(name, payload):
    operation = spec(name)
    with pytest.raises(SchemaError):
        operation.prepare(payload)
    good = {"requestId": str(uuid4()), **payload}
    prepared = operation.prepare(good)
    assert prepared.request_id is not None
    assert prepared.arguments["requestId"] == good["requestId"]
    with pytest.raises(SchemaError):
        operation.prepare({**good, "actorUserId": str(uuid4())})
    key = next(iter(payload))
    with pytest.raises(SchemaError):
        operation.prepare({**good, key: {**payload[key], "requesterUserId": str(uuid4())}})


def test_absence_dates_are_timezone_aware_and_decisions_need_exact_version():
    with pytest.raises((SchemaError, ValidationError)):
        spec("create_absence").prepare({
            "requestId": str(uuid4()), "absence": {
                "kind": "sick_leave", "reason": "Synthetic",
                "startsAt": "2030-01-01T09:00:00", "endsAt": "2030-01-02T18:00:00",
            },
        })
    for name, key, decision in [
        ("act_on_payment_request", "paymentRequestId", {"action": "approve", "nodeKey": "review"}),
        ("act_on_absence", "absenceId", {"action": "acknowledge"}),
        ("act_on_trip", "tripId", {"action": "approve"}),
    ]:
        args = {"requestId": str(uuid4()), key: str(uuid4()), "decision": decision}
        with pytest.raises(SchemaError):
            spec(name).prepare(args)
        ready = spec(name).prepare({**args, "expectedUpdatedAt": NOW.isoformat()})
        assert ready.request_id is not None
    with pytest.raises(SchemaError):
        spec("act_on_payment_request").prepare({
            "requestId": str(uuid4()), "paymentRequestId": str(uuid4()),
            "expectedUpdatedAt": NOW.isoformat(), "decision": {"action": "approve"},
        })



def test_payment_creation_lookup_has_bounded_closed_pagination():
    lookup = spec("get_payment_creation_options")
    prepared = lookup.prepare({"kind": "projects", "limit": 15, "search": "Synthetic"})
    assert prepared.request_id is None
    for invalid in (
        {"limit": 51}, {"offset": -1}, {"kind": "sql"},
        {"actorUserId": str(uuid4())},
    ):
        with pytest.raises(SchemaError):
            lookup.prepare(invalid)


def test_query_tools_are_read_only_and_write_tools_keep_request_ids():
    for operation in (*payment.TOOLS, *absence.TOOLS, *trip.TOOLS):
        required = operation.input_schema.get("required", [])
        if operation.read_only:
            assert "requestId" not in operation.input_schema.get("properties", {})
            assert not operation.destructive
        else:
            assert "requestId" in required
        assert operation.input_schema["additionalProperties"] is False
        assert operation.scope.endswith(".write")


@pytest.mark.anyio
async def test_absence_uses_current_actor_and_omits_private_reason_from_receipt(monkeypatch):
    ctx = context()
    result = SimpleNamespace(id=str(uuid4()), status="pending", updated_at=NOW)
    service = AsyncMock(return_value=result)
    monkeypatch.setattr(absence.absence_service, "create_absence", service)
    args = spec("create_absence").prepare({
        "requestId": str(uuid4()), "absence": {
            "kind": "sick_leave", "reason": "private synthetic reason",
            "startsAt": "2030-01-01T09:00:00+05:00", "endsAt": "2030-01-02T18:00:00+05:00",
        },
    })
    receipt = await args.execute(ctx)
    ctx.require.assert_awaited_once_with("absences", "create")
    assert service.await_args.args[1] is ctx.user
    assert service.await_args.args[2].kind == "sick_leave"
    assert "reason" not in receipt
    assert ctx.events == [{"type": "absence.created", "entityId": result.id}]


@pytest.mark.anyio
@pytest.mark.parametrize("domain", ["payment", "absence", "trip"])
async def test_stale_decision_never_calls_mutator_or_emits(monkeypatch, domain):
    ctx = context()
    if domain == "payment":
        module, load_name, mutate_name = payment, "read_approval_request", "act_on_request"
        name, key, decision = (
            "act_on_payment_request", "paymentRequestId", {"action": "approve", "nodeKey": "review"}
        )
    elif domain == "absence":
        module, load_name, mutate_name = absence, "_absence", None
        name, key, decision = "act_on_absence", "absenceId", {"action": "acknowledge"}
    else:
        module, load_name, mutate_name = trip, "read_trip_request", "perform_trip_action"
        name, key, decision = "act_on_trip", "tripId", {"action": "approve"}
    monkeypatch.setattr(module, load_name, AsyncMock())
    guard = AsyncMock(side_effect=WorkspaceRepositoryError(409, "stale"))
    monkeypatch.setattr(module, "lock_current", guard)
    mutation = AsyncMock()
    if mutate_name:
        monkeypatch.setattr(module, mutate_name, mutation)
    else:
        monkeypatch.setattr(absence.absence_service, "act_on_absence", mutation)
    prepared = spec(name).prepare({
        "requestId": str(uuid4()), key: str(uuid4()), "expectedUpdatedAt": NOW.isoformat(),
        "decision": decision,
    })
    with pytest.raises(WorkspaceRepositoryError) as error:
        await prepared.execute(ctx)
    assert error.value.status_code == 409
    mutation.assert_not_awaited()
    assert not ctx.events


@pytest.mark.anyio
async def test_permission_denial_precedes_payment_creation(monkeypatch):
    ctx = context()
    ctx.require.side_effect = WorkspaceRepositoryError(403, "denied")
    mutation = AsyncMock()
    monkeypatch.setattr(payment, "create_approval_request", mutation)
    prepared = spec("create_payment_request").prepare({
        "requestId": str(uuid4()), "payment": {"title": "Synthetic", "amount": 100},
    })
    with pytest.raises(WorkspaceRepositoryError):
        await prepared.execute(ctx)
    mutation.assert_not_awaited()
    assert not ctx.events


@pytest.mark.anyio
async def test_lock_current_locks_and_rejects_changed_row():
    connection = AsyncMock()
    result = Mock()
    result.mappings.return_value.first.return_value = {"updated_at": NOW}
    connection.execute.return_value = result
    await lock_current(connection, approval_requests, uuid4(), NOW)
    assert "FOR UPDATE" in str(connection.execute.await_args.args[0])
    with pytest.raises(WorkspaceRepositoryError) as error:
        await lock_current(
            connection, approval_requests, uuid4(), datetime(2030, 1, 1, tzinfo=UTC),
        )
    assert error.value.status_code == 409
    result.mappings.return_value.first.return_value = None
    with pytest.raises(WorkspaceRepositoryError) as missing:
        await lock_current(connection, approval_requests, uuid4(), NOW)
    assert missing.value.status_code == 404


@pytest.mark.anyio
@pytest.mark.parametrize(
    "action,route,first",
    [
        ("submit", {"workflow_version": 3, "hr_processing_required": True, "stage": "launch"},
         "prepare_signed_brief"),
        ("approve", {
            "workflow_version": 3, "hr_processing_required": True, "stage": "manager_approval",
        }, "apply_resolution"),
        ("complete", {"workflow_version": 3, "hr_processing_required": True, "stage": "hr"},
         "complete_order"),
        ("approve", {
            "workflow_version": 2, "hr_processing_required": False, "stage": "manager_approval",
        }, "issue_order"),
    ],
)
async def test_trip_pipeline_prepares_normal_documents_before_changing_stage(
    monkeypatch, action, route, first,
):
    ctx = context()
    query = Mock()
    query.mappings.return_value.first.return_value = route
    ctx.connection.execute.return_value = query
    called = []

    def recorder(name):
        async def record(*args):
            called.append(name)
            return SimpleNamespace(id=str(uuid4()))
        return record

    for name in (
        "prepare_signed_brief", "apply_resolution", "complete_order", "issue_order",
        "act_on_trip_request",
    ):
        monkeypatch.setattr(pipeline, name, AsyncMock(side_effect=recorder(name)))
    payload = TripActionRequest(
        action=action,
        **({"order_number": "1", "order_series": "K"} if action == "complete" else {}),
    )
    await pipeline.perform_trip_action(
        ctx.connection, ctx.user, ctx.storage, uuid4(), payload,
    )
    assert called == [first, "act_on_trip_request"]
    pipeline.act_on_trip_request.assert_awaited_once()


@pytest.mark.anyio
async def test_trip_revision_and_storage_failure_preserve_transition_order(monkeypatch):
    ctx = context()
    revise = AsyncMock()
    final = AsyncMock()
    detail = AsyncMock(return_value=SimpleNamespace(id="synthetic"))
    monkeypatch.setattr(pipeline, "act_on_order_revision", revise)
    monkeypatch.setattr(pipeline, "act_on_trip_request", final)
    monkeypatch.setattr(pipeline, "get_trip_request", detail)
    payload = TripActionRequest(action="revise_order", comment="Synthetic reason")
    await pipeline.perform_trip_action(ctx.connection, ctx.user, ctx.storage, uuid4(), payload)
    revise.assert_awaited_once()
    final.assert_not_awaited()
    query = Mock()
    query.mappings.return_value.first.return_value = {
        "workflow_version": 3, "hr_processing_required": True, "stage": "manager_approval",
    }
    ctx.connection.execute.return_value = query
    monkeypatch.setattr(
        pipeline, "apply_resolution",
        AsyncMock(side_effect=RuntimeError("synthetic storage error")),
    )
    with pytest.raises(RuntimeError, match="storage"):
        await pipeline.perform_trip_action(
            ctx.connection, ctx.user, ctx.storage, uuid4(), TripActionRequest(action="approve"),
        )
    final.assert_not_awaited()
