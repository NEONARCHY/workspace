"""Rollback-only grant commands on a guarded disposable connector PostgreSQL DB."""

import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import func, insert, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_grants as grants
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.grant_tables import grant_events, grant_requests, grant_settings
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.settings import Settings
from yuksalish_api.tables import chats, module_access_rules, users, workspace_notifications


async def execute(ctx, name, arguments):
    operation = next(item for item in grants.TOOLS if item.name == name)
    if not operation.read_only:
        arguments = {"requestId": str(uuid4()), **arguments}
    return await operation.prepare(arguments).execute(ctx)


@asynccontextmanager
async def scenario():
    url = os.environ.get("YUKSALISH_CONNECTOR_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Dedicated YUKSALISH_CONNECTOR_TEST_DATABASE_URL is not configured")
    parsed = make_url(url)
    assert parsed.host in {"localhost", "127.0.0.1"}
    assert (parsed.database or "").startswith("yuksalish_test_connector")
    engine = create_async_engine(url)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                now, contexts = datetime.now(UTC), {}
                settings = Settings(
                    _env_file=None, environment="test", database_url=url,
                    telegram_notifications_mode="off",
                )
                for name in ("initiator", "assignee", "coexecutor", "leader", "chair",
                             "admin", "outsider"):
                    user_id = uuid4()
                    role = "superadmin" if name == "admin" else "employee"
                    username = "grant-mcp-" + user_id.hex
                    await connection.execute(insert(users).values(
                        id=user_id, username=username, full_name="Synthetic " + name,
                        role=role, password_hash="fixture-no-login", status="active",
                        created_at=now, updated_at=now,
                    ))
                    actor = AuthenticatedUser(
                        id=user_id, username=username, full_name="Synthetic " + name,
                        role=role, position_id=None, job_title=None,
                    )
                    contexts[name] = ActionContext(
                        connection, actor, settings, InMemoryObjectStorage(),
                    )
                await connection.execute(pg_insert(grant_settings).values(
                    id=1, leader_user_id=contexts["leader"].user.id,
                    chair_user_id=contexts["chair"].user.id, revision=1,
                    updated_by_user_id=contexts["admin"].user.id, updated_at=now,
                ).on_conflict_do_update(index_elements=[grant_settings.c.id], set_={
                    "leader_user_id": contexts["leader"].user.id,
                    "chair_user_id": contexts["chair"].user.id,
                }))
                yield connection, contexts
                assert transaction.is_active, "Tools must leave commit to the connector runner"
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


def draft(contexts):
    return {
        "requestId": str(uuid4()), "title": "Synthetic MCP grant",
        "description": "Synthetic private draft",
        "assigneeId": str(contexts["assignee"].user.id),
        "coAssigneeIds": [str(contexts["coexecutor"].user.id)],
        "dueAt": (datetime.now(UTC) + timedelta(days=10)).isoformat(),
        "checklist": ["Prepare synthetic text", "Check synthetic budget"],
    }


async def act(ctx, grant_id, revision, action, **fields):
    return await execute(ctx, "act_on_grant", {
        "grantId": grant_id, "expectedRevision": revision, "action": action, **fields,
    })


async def counts(connection):
    return [await connection.scalar(select(func.count()).select_from(table))
            for table in (grant_requests, grant_events, chats, workspace_notifications)]


@pytest.mark.postgres
@pytest.mark.anyio
async def test_grant_commands_keep_named_route_history_checklist_and_revision():
    async with scenario() as (connection, ctx):
        before = await counts(connection)
        options = await execute(ctx["initiator"], "get_grant_creation_context", {})
        assert options["chairUserId"] == str(ctx["chair"].user.id)
        assert await counts(connection) == before
        payload = draft(ctx)
        created = await execute(ctx["initiator"], "create_grant", payload)
        grant_id = created["resourceId"]
        assert created["status"] == "launch_review"
        assert set(created) == {"resourceType", "resourceId", "status", "revision", "updatedAt"}
        again = await execute(ctx["initiator"], "create_grant", payload)
        assert again == created
        with pytest.raises(WorkspaceRepositoryError) as reused:
            await execute(ctx["initiator"], "create_grant", {**payload, "title": "Changed"})
        assert reused.value.status_code == 409
        saved = (await connection.execute(select(grant_requests).where(
            grant_requests.c.id == UUID(grant_id),
        ))).mappings().one()
        assert saved["initiator_user_id"] == ctx["initiator"].user.id
        assert saved["author_user_id"] is None
        assert saved["leader_user_id"] == ctx["leader"].user.id
        assert saved["chair_user_id"] == ctx["chair"].user.id

        before = await counts(connection)
        event_count = len(ctx["initiator"].events)
        context = await execute(ctx["initiator"], "get_grant_action_context", {"grantId": grant_id})
        assert await counts(connection) == before
        assert not {"description", "events", "attachments", "resultText"} & context.keys()
        assert len(ctx["initiator"].events) == event_count
        assert "edit" in context["allowedActions"]
        edited = await execute(ctx["initiator"], "edit_grant", {
            "grantId": grant_id, "expectedRevision": 1, "title": "Edited synthetic grant",
        })
        with pytest.raises(WorkspaceRepositoryError) as stale:
            await execute(ctx["initiator"], "edit_grant", {
                "grantId": grant_id, "expectedRevision": 1, "description": "Stale edit",
            })
        assert stale.value.status_code == 409
        assert await connection.scalar(select(grant_requests.c.description).where(
            grant_requests.c.id == UUID(grant_id),
        )) == payload["description"]
        for name in ("initiator", "assignee", "leader", "admin"):
            with pytest.raises(WorkspaceRepositoryError) as denied:
                await act(ctx[name], grant_id, edited["revision"], "approve_launch")
            assert denied.value.status_code == 403
        with pytest.raises(WorkspaceRepositoryError) as hidden:
            await execute(ctx["outsider"], "get_grant_action_context", {"grantId": grant_id})
        assert hidden.value.status_code == 404

        active = await act(ctx["chair"], grant_id, edited["revision"], "approve_launch")
        assert active["status"] == "in_progress"
        context = await execute(ctx["coexecutor"], "get_grant_action_context", {
            "grantId": grant_id,
        })
        assert {"check", "submit"} <= set(context["allowedActions"])
        revision = active["revision"]
        with pytest.raises(WorkspaceRepositoryError) as incomplete:
            await act(ctx["coexecutor"], grant_id, revision, "submit",
                      text="Actual synthetic result")
        assert incomplete.value.status_code == 409
        for item in context["checklist"]:
            checked = await act(ctx["coexecutor"], grant_id, revision, "check",
                                itemId=item["id"], completed=True)
            revision = checked["revision"]
        comment = await act(ctx["initiator"], grant_id, revision, "comment",
                            text="Synthetic preparation comment")
        submitted = await act(ctx["coexecutor"], grant_id, comment["revision"], "submit",
                              text="Actual synthetic result")
        assert submitted["status"] == "leader_review"
        for name in ("initiator", "chair", "admin"):
            with pytest.raises(WorkspaceRepositoryError) as denied:
                await act(ctx[name], grant_id, submitted["revision"], "approve")
            assert denied.value.status_code == 403
        reviewed = await act(ctx["leader"], grant_id, submitted["revision"], "approve")
        with pytest.raises(WorkspaceRepositoryError) as stale_review:
            await act(ctx["chair"], grant_id, submitted["revision"], "approve")
        assert stale_review.value.status_code == 409
        returned = await act(ctx["chair"], grant_id, reviewed["revision"], "return",
                             text="Clarify synthetic budget")
        assert returned["status"] == "needs_revision"
        resubmitted = await act(ctx["assignee"], grant_id, returned["revision"], "submit",
                                text="Revised synthetic result")
        reviewed = await act(ctx["leader"], grant_id, resubmitted["revision"], "approve")
        completed = await act(ctx["chair"], grant_id, reviewed["revision"], "approve")
        assert completed["status"] == "completed"
        events = (await connection.execute(select(grant_events.c.action, grant_events.c.text).where(
            grant_events.c.grant_id == UUID(grant_id),
        ))).all()
        assert ("comment", "Synthetic preparation comment") in events
        assert ("submit", "Actual synthetic result") in events
        assert ("submit", "Revised synthetic result") in events
        assert ("return", "Clarify synthetic budget") in events
        assert await connection.scalar(select(grant_requests.c.result_text).where(
            grant_requests.c.id == UUID(grant_id),
        )) == "Revised synthetic result"


@pytest.mark.postgres
@pytest.mark.anyio
async def test_grant_deadline_ids_and_current_module_rights_are_enforced():
    async with scenario() as (connection, ctx):
        payload = draft(ctx)
        created = await execute(ctx["initiator"], "create_grant", payload)
        grant_id = created["resourceId"]
        proposed_due = (datetime.now(UTC) + timedelta(days=20)).isoformat()
        requested = await act(ctx["assignee"], grant_id, 1, "request_deadline",
                              text="Need synthetic preparation time", dueAt=proposed_due)
        state = await execute(ctx["initiator"], "get_grant_action_context", {"grantId": grant_id})
        deadline_id = state["pendingDeadlineRequest"]["id"]
        with pytest.raises(WorkspaceRepositoryError) as wrong_request:
            await act(ctx["initiator"], grant_id, requested["revision"], "approve_deadline",
                      deadlineRequestId=str(uuid4()))
        assert wrong_request.value.status_code == 409
        approved = await act(ctx["initiator"], grant_id, requested["revision"], "approve_deadline",
                             deadlineRequestId=deadline_id)
        assert approved["status"] == "launch_review"
        assert await connection.scalar(select(grant_requests.c.due_at).where(
            grant_requests.c.id == UUID(grant_id),
        )) == datetime.fromisoformat(proposed_due)
        now = datetime.now(UTC)
        for name in ("initiator", "chair"):
            await connection.execute(insert(module_access_rules).values(
                id=uuid4(), subject_type="user", subject_key=str(ctx[name].user.id),
                module_key="grants", permissions={
                    "view": True, "create": False, "edit": False, "approve": False, "admin": False,
                }, created_by_user_id=ctx["admin"].user.id, created_at=now, updated_at=now,
            ))
        state = await execute(ctx["chair"], "get_grant_action_context", {"grantId": grant_id})
        assert "approve_launch" not in state["allowedActions"]
        before = await counts(connection)
        with pytest.raises(HTTPException) as create_denied:
            await execute(ctx["initiator"], "create_grant", draft(ctx))
        assert create_denied.value.status_code == 403
        with pytest.raises(HTTPException) as edit_denied:
            await execute(ctx["initiator"], "edit_grant", {
                "grantId": grant_id, "expectedRevision": approved["revision"], "title": "Denied",
            })
        assert edit_denied.value.status_code == 403
        with pytest.raises(HTTPException) as approve_denied:
            await act(ctx["chair"], grant_id, approved["revision"], "approve_launch")
        assert approve_denied.value.status_code == 403
        assert await counts(connection) == before
        assert await connection.scalar(select(grant_requests.c.revision).where(
            grant_requests.c.id == UUID(grant_id),
        )) == approved["revision"]
