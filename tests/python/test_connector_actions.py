"""Actual MCP/OAuth writes and transaction boundaries in the disposable connector DB."""

import asyncio
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from pydantic import AwareDatetime
from sqlalchemy import func, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from test_connector_pilot import grant, scenario
from yuksalish_api.connector.action_runner import execute_tool
from yuksalish_api.connector.action_types import ActionInput, ToolInput, tool
from yuksalish_api.connector.actions import ACTION_TOOLS
from yuksalish_api.connector.actions_tasks import DEADLINE_SCOPE
from yuksalish_api.connector.contracts import ACTION_SCOPES, ALL_SCOPES
from yuksalish_api.connector.event_relay import relay_once
from yuksalish_api.connector.oauth import digest
from yuksalish_api.connector.read_model import ConnectorError
from yuksalish_api.connector.tables import action_receipts, tokens, workspace_events
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.events import WorkspaceEventBus
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.tables import audit_events, module_access_rules, tasks


def test_action_registry_closed_schemas_and_annotations():
    assert len(ACTION_TOOLS) >= 35
    for spec in ACTION_TOOLS.values():
        assert spec.scope in ALL_SCOPES
        assert spec.input_schema["type"] == "object"
        assert spec.input_schema["additionalProperties"] is False
        if not spec.read_only:
            assert spec.scope in ACTION_SCOPES
            assert "requestId" in spec.input_schema["required"]
        assert "sql" not in spec.input_schema.get("properties", {})


def test_task_deadline_tools_require_separate_mcp_consent():
    async def run():
        async with scenario() as (_app, client, settings, _people, names, ids, _, _engine):
            mcp_url = settings.resource("mcp")
            deadline_tools = {
                "get_task_deadline_context", "extend_task_deadline",
                "request_task_deadline_extension", "decide_task_deadline_extension",
            }
            for scope in ("workspace.tasks.write", DEADLINE_SCOPE):
                enabled, _ = await grant(client, settings, names["manager"], [scope], "mcp")
                client.headers["Authorization"] = "Bearer " + enabled["access_token"]
                async with (
                    streamable_http_client(mcp_url, http_client=client) as (r, w, _),
                    ClientSession(r, w) as session,
                ):
                    await session.initialize()
                    listed = {tool.name for tool in (await session.list_tools()).tools}
                    result = await session.call_tool(
                        "get_task_deadline_context", {"taskId": str(ids[0])},
                    )
                    if scope == DEADLINE_SCOPE:
                        assert deadline_tools <= listed
                        assert "review_task_result" not in listed
                        assert not result.isError and result.structuredContent["expectedUpdatedAt"]
                    else:
                        assert listed.isdisjoint(deadline_tools)
                        assert result.isError and "insufficient_scope" in str(result.content)
                client.headers.pop("Authorization", None)

    asyncio.run(run())


class PartialDueDateChanges(ToolInput):
    title: str
    due_at: AwareDatetime | None = None


class PartialDueDateAction(ActionInput):
    task_id: UUID
    changes: PartialDueDateChanges


def test_unset_preservation_is_opt_in_and_keeps_legacy_normalization():
    async def unused_handler(_ctx, _params):
        raise AssertionError("Preparation must not execute the command")

    arguments = {"requestId": str(uuid4()), "taskId": str(uuid4()),
                 "changes": {"title": "Synthetic title"}}
    legacy = tool("legacy_probe", "workspace.tasks.write", "tasks", PartialDueDateAction,
                  unused_handler, "Synthetic legacy hash probe")
    sparse = tool("sparse_probe", "workspace.tasks.write", "tasks", PartialDueDateAction,
                  unused_handler, "Synthetic sparse hash probe", preserve_unset=True)
    assert legacy.prepare(arguments).arguments["changes"] == {
        "title": "Synthetic title", "dueAt": None,
    }
    assert legacy.prepare(arguments).arguments == legacy.prepare({
        **arguments, "changes": {"title": "Synthetic title", "dueAt": None},
    }).arguments
    assert sparse.prepare(arguments).arguments["changes"] == {"title": "Synthetic title"}
    assert "preserveUnset" not in sparse.input_schema["properties"]


@pytest.mark.parametrize("initially_clear", [False, True])
def test_partial_action_retry_and_explicit_null_conflict_are_transactional(initially_clear):
    async def run():
        async with scenario() as (app, client, settings, people, names, ids, _, engine):
            enabled, _ = await grant(
                client, settings, names["manager"], ["workspace.tasks.write"], "mcp",
            )
            provider = app.state.provider
            token = await provider.load_access_token(enabled["access_token"])
            assert token is not None
            original_due = datetime.now(UTC) + timedelta(days=90)
            async with engine.begin() as connection:
                await connection.execute(update(tasks).where(tasks.c.id == ids[1]).values(
                    due_at=original_due,
                ))
            calls = []

            async def apply_partial(ctx, params):
                await ctx.require("tasks", "edit")
                # Execution still receives validated defaults while the fingerprint
                # retains whether clearing the date was an explicit instruction.
                assert params.changes.due_at is None
                calls.append(set(params.changes.model_fields_set))
                values = {"title": params.changes.title, "updated_at": datetime.now(UTC)}
                if "due_at" in params.changes.model_fields_set:
                    values["due_at"] = params.changes.due_at
                row = (await ctx.connection.execute(update(tasks).where(
                    tasks.c.id == params.task_id,
                ).values(**values).returning(tasks.c.id, tasks.c.status, tasks.c.updated_at))).one()
                ctx.emit("task.updated", row.id)
                return {"resourceType": "task", "resourceId": str(row.id), "status": row.status,
                        "updatedAt": row.updated_at.isoformat()}

            operation = tool(
                "test_partial_due_date", "workspace.tasks.write", "tasks", PartialDueDateAction,
                apply_partial, "Synthetic nullable partial command", preserve_unset=True,
            )
            changes = {"title": "Synthetic partial update"}
            if initially_clear:
                changes["dueAt"] = None
            arguments = {"requestId": str(uuid4()), "taskId": str(ids[1]), "changes": changes}
            storage = InMemoryObjectStorage()
            first = await execute_tool(
                provider, token, operation, operation.prepare(arguments), storage,
            )
            replay = await execute_tool(
                provider, token, operation, operation.prepare(arguments), storage,
            )
            assert first == replay and len(calls) == 1
            opposite = {"title": changes["title"]}
            if not initially_clear:
                opposite["dueAt"] = None
            with pytest.raises(ConnectorError) as conflict:
                await execute_tool(provider, token, operation, operation.prepare({
                    **arguments, "changes": opposite,
                }), storage)
            assert conflict.value.status == 409 and conflict.value.code == "request_id_conflict"
            assert len(calls) == 1
            assert calls == [{"title", "due_at"} if initially_clear else {"title"}]
            async with engine.connect() as connection:
                row = (await connection.execute(select(tasks.c.title, tasks.c.due_at).where(
                    tasks.c.id == ids[1],
                ))).one()
                assert row.title == "Synthetic partial update"
                assert row.due_at == (None if initially_clear else original_due)
                assert await connection.scalar(select(func.count()).select_from(
                    action_receipts,
                ).where(action_receipts.c.user_id == people["manager"])) == 1
                assert await connection.scalar(select(func.count()).select_from(
                    audit_events,
                ).where(audit_events.c.actor_user_id == people["manager"],
                        audit_events.c.action == "connector.action")) == 1
                assert await connection.scalar(select(func.count()).select_from(
                    workspace_events,
                ).where(workspace_events.c.grant_id == token.grant_id)) == 1

    asyncio.run(run())


def test_mcp_write_consent_idempotency_stale_state_and_live_permissions():
    async def run():
        async with scenario() as (app, client, settings, people, names, ids, _, engine):
            readonly, _ = await grant(
                client, settings, names["manager"],
                ["workspace.tasks.read", "offline_access"], "mcp",
            )
            upgrade = await client.post("/token", data={
                "grant_type": "refresh_token", "refresh_token": readonly["refresh_token"],
                "client_id": settings.connector_client_id, "resource": settings.resource("mcp"),
                "scope": "workspace.tasks.read workspace.tasks.write",
            })
            assert upgrade.status_code == 400
            client.headers["Authorization"] = "Bearer " + readonly["access_token"]
            async with (
                streamable_http_client(settings.resource("mcp"), http_client=client) as (r, w, _),
                ClientSession(r, w) as session,
            ):
                await session.initialize()
                listed = await session.list_tools()
                assert all(t.annotations.readOnlyHint for t in listed.tools)
                denied = await session.call_tool("review_task_result", {
                    "requestId": str(uuid4()), "taskId": str(ids[0]), "action": "accept",
                    "expectedUpdatedAt": datetime.now(UTC).isoformat(),
                })
                assert denied.isError and "insufficient_scope" in str(denied.content)
            client.headers.pop("Authorization", None)
            enabled, _ = await grant(
                client, settings, names["manager"], ["workspace.tasks.write"], "mcp",
            )
            client.headers["Authorization"] = "Bearer " + enabled["access_token"]
            async with (
                streamable_http_client(settings.resource("mcp"), http_client=client) as (r, w, _),
                ClientSession(r, w) as session,
            ):
                await session.initialize()
                listed = await session.list_tools()
                review = next(t for t in listed.tools if t.name == "review_task_result")
                assert review.annotations.readOnlyHint is False
                assert review.annotations.idempotentHint is True
                context = await session.call_tool(
                    "get_task_action_context", {"taskId": str(ids[0])},
                )
                assert not context.isError, context.content
                stamp = context.structuredContent["expectedUpdatedAt"]
                request_id = str(uuid4())
                arguments = {"requestId": request_id, "taskId": str(ids[0]),
                             "expectedUpdatedAt": stamp, "action": "accept"}
                first, duplicate = await asyncio.gather(*[
                    session.call_tool("review_task_result", arguments) for _ in range(2)
                ])
                assert not first.isError, first.content
                assert not duplicate.isError, duplicate.content
                assert first.structuredContent == duplicate.structuredContent
                assert first.structuredContent["status"] == "completed"
                assert "Fictional result" not in json.dumps(first.structuredContent)
                conflict = await session.call_tool("review_task_result", {
                    **arguments, "taskId": str(ids[1]),
                })
                assert conflict.isError and "request_id_conflict" in str(conflict.content)
                stale = await session.call_tool("review_task_result", {
                    **arguments, "requestId": str(uuid4()),
                })
                assert stale.isError and "409" in str(stale.content)
                async with engine.connect() as c:
                    receipt_count = await c.scalar(select(func.count()).select_from(action_receipts)
                        .where(action_receipts.c.user_id == people["manager"]))
                    assert receipt_count == 1
                    audit_rows = (await c.execute(select(audit_events.c.details).where(
                        audit_events.c.actor_user_id == people["manager"],
                        audit_events.c.action == "connector.action",
                    ))).scalars().all()
                    assert len(audit_rows) == 1 and audit_rows[0]["requestId"] == request_id
                    assert "Fictional result" not in json.dumps(audit_rows)
                async with engine.begin() as c:
                    await c.execute(insert(module_access_rules).values(
                        id=uuid4(), subject_type="user", subject_key=str(people["manager"]),
                        module_key="tasks", permissions={"view": False},
                        created_by_user_id=people["manager"],
                        created_at=datetime.now(UTC), updated_at=datetime.now(UTC),
                    ))
                denied = await session.call_tool("review_task_result", arguments)
                assert denied.isError  # Even replay cannot bypass newly revoked module access.
                listed = await session.list_tools()
                assert not listed.tools
            assert app.state.provider is not None

    asyncio.run(run())


def test_action_transaction_rollbacks_readonly_options_and_token_revalidation():
    async def run():
        async with scenario() as (app, client, settings, people, names, ids, _, engine):
            enabled, _ = await grant(
                client, settings, names["manager"], ["workspace.tasks.write"], "mcp",
            )
            provider = app.state.provider
            token = await provider.load_access_token(enabled["access_token"])
            assert token
            original = None
            async with engine.connect() as c:
                original = await c.scalar(select(tasks.c.title).where(tasks.c.id == ids[1]))

            async def failing(ctx, _params):
                await ctx.require("tasks", "edit")
                await ctx.connection.execute(update(tasks).where(tasks.c.id == ids[1]).values(
                    title="Rollback probe",
                ))
                ctx.emit("task.updated", ids[1])
                raise WorkspaceRepositoryError(409, "Synthetic domain denial")

            operation = tool("test_atomic_action", "workspace.tasks.write", "tasks", ActionInput,
                             failing, "Synthetic transactional probe")
            arguments = {"requestId": str(uuid4())}
            with pytest.raises(WorkspaceRepositoryError):
                await execute_tool(provider, token, operation, operation.prepare(arguments),
                                   InMemoryObjectStorage())

            async def illegal_read(ctx, _params):
                await ctx.connection.execute(update(tasks).where(tasks.c.id == ids[1]).values(
                    title="Illegal read mutation",
                ))
                return {}

            query = tool("test_readonly_query", "workspace.tasks.write", "tasks", ToolInput,
                         illegal_read, "Synthetic read-only fence probe", read_only=True)
            with pytest.raises(SQLAlchemyError):
                await execute_tool(
                    provider, token, query, query.prepare({}), InMemoryObjectStorage(),
                )
            async with engine.connect() as c:
                assert original == await c.scalar(select(tasks.c.title).where(tasks.c.id == ids[1]))
                assert not (await c.execute(select(action_receipts).where(
                    action_receipts.c.user_id == people["manager"],
                ))).first()
                assert not (await c.execute(select(workspace_events).where(
                    workspace_events.c.grant_id == token.grant_id,
                ))).first()
            async with engine.begin() as c:
                await c.execute(update(tokens).where(tokens.c.hash == digest(token.token)).values(
                    expires_at=datetime.now(UTC) - timedelta(seconds=1),
                ))
            with pytest.raises(ConnectorError, match=r"expired|revoked"):
                await execute_tool(provider, token, operation, operation.prepare(arguments),
                                   InMemoryObjectStorage())

    asyncio.run(run())


def test_committed_ui_event_relay_contains_metadata_only():
    async def run():
        async with scenario() as (app, client, settings, _, names, ids, _, engine):
            enabled, _ = await grant(
                client, settings, names["manager"], ["workspace.tasks.write"], "mcp",
            )
            token = await app.state.provider.load_access_token(enabled["access_token"])
            async with engine.begin() as c:
                await c.execute(insert(workspace_events).values(
                    id=uuid4(), grant_id=token.grant_id,
                    payload={"type": "task.updated", "entityId": str(ids[0])},
                    created_at=datetime.now(UTC),
                ))

            class RecordingBus(WorkspaceEventBus):
                def __init__(self):
                    super().__init__()
                    self.events = []

                async def publish(self, event, *, recipient_id: UUID | None = None):
                    self.events.append(event)

            bus = RecordingBus()
            assert await relay_once(engine, bus) == 1
            assert bus.events == [{"type": "task.updated", "entityId": str(ids[0])}]
            assert await relay_once(engine, bus) == 0

    asyncio.run(run())
