"""Closed command schemas and real task/chat authorization with rollback-only fixtures."""

import asyncio
import os
from datetime import UTC, datetime, timedelta
from unittest.mock import create_autospec
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from jsonschema import ValidationError as SchemaValidationError
from pydantic import ValidationError
from sqlalchemy import func, insert, select, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from yuksalish_api import messenger_service
from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_messaging as messaging
from yuksalish_api.connector import actions_tasks as task_actions
from yuksalish_api.connector.action_types import ActionContext, ActionSpec
from yuksalish_api.connector.contracts import JsonDict
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.object_storage import ObjectStorage
from yuksalish_api.settings import Settings
from yuksalish_api.tables import (
    chat_members,
    chats,
    message_receipts,
    message_versions,
    messages,
    module_access_rules,
    task_checklist_items,
    task_deadline_requests,
    task_efficiency_events,
    users,
    workspace_notifications,
)
from yuksalish_api.workspace_schemas import ChatPermissions, CreateChatRequest

ALL_TOOLS = {spec.name: spec for spec in (*task_actions.TOOLS, *messaging.TOOLS)}


def base_task() -> JsonDict:
    return {
        "requestId": str(uuid4()), "taskId": str(uuid4()),
        "expectedUpdatedAt": datetime.now(UTC).isoformat(),
    }


@pytest.mark.parametrize(("name", "arguments"), [
    ("create_task", {"requestId": str(uuid4()), "title": "   "}),
    ("create_task", {"requestId": str(uuid4()), "title": "Task", "assigneeId": "not-an-id"}),
    ("create_task", {"requestId": str(uuid4()), "title": "Task", "dueAt": "2026-12-17T12:00:00"}),
    ("create_task", {"requestId": str(uuid4()), "title": "Task", "checklist": [""]}),
    ("create_task", {"requestId": str(uuid4()), "title": "Task", "authorId": str(uuid4())}),
    ("create_task", {"requestId": str(uuid4()), "title": "Task",
                     "participants": [{"userId": str(uuid4()), "role": "admin"}]}),
    ("create_task", {"requestId": str(uuid4()), "title": "Task",
                     "participants": [{"userId": str(uuid4()), "role": "observer", "hidden": 1}]}),
    ("change_task_status", {**base_task(), "status": "completed"}),
    ("change_task_status", {**base_task(), "status": "awaiting_review"}),
    ("submit_task_result", {**base_task(), "resultText": " "}),
    ("review_task_result", {**base_task(), "action": "return_for_revision"}),
    ("review_task_result", {**base_task(), "action": "return_for_revision", "reasonCode": "other"}),
    ("review_task_result", {**base_task(), "action": "accept", "reasonCode": "other"}),
    ("extend_task_deadline", {
        **base_task(), "proposedDueAt": "2027-01-01T13:00:00Z",
    }),
    ("request_task_deadline_extension", {
        **base_task(), "proposedDueAt": "2027-01-01T13:00:00", "reason": "Needs time",
    }),
    ("request_task_deadline_extension", {
        **base_task(), "proposedDueAt": "2027-01-01T13:00:00Z", "reason": "   ",
    }),
    ("decide_task_deadline_extension", {
        **base_task(), "deadlineRequestId": str(uuid4()), "approved": "true",
    }),
    ("reopen_task", {**base_task(), "reason": " "}),
    ("set_task_checklist_item", {**base_task(), "itemId": str(uuid4()),
                               "expectedCompleted": False, "isCompleted": "true"}),
    ("send_chat_message", {"requestId": str(uuid4()), "chatId": str(uuid4()), "body": " "}),
    ("send_chat_message", {"requestId": str(uuid4()), "chatId": str(uuid4()),
                           "body": "😀" * 10001}),
    ("send_direct_message", {
        "requestId": str(uuid4()), "recipientUserId": "unknown", "body": "Hi",
    }),
    ("send_direct_message", {"requestId": str(uuid4()), "recipientUserId": str(uuid4()),
                             "body": "Hi", "authorId": str(uuid4())}),
    ("search_people", {"query": " "}),
    ("search_people", {"query": "Name", "limit": 21}),
])
def test_commands_reject_ambiguous_unsafe_or_incomplete_input(
    name: str, arguments: JsonDict,
) -> None:
    with pytest.raises((ValidationError, SchemaValidationError)):
        ALL_TOOLS[name].prepare(arguments)


def test_schema_closure_and_retry_identity() -> None:
    for spec in ALL_TOOLS.values():
        assert spec.input_schema["additionalProperties"] is False
        if spec.read_only:
            assert "requestId" not in spec.input_schema["required"]
        else:
            assert "requestId" in spec.input_schema["required"]
            assert spec.description
    request_id = uuid4()
    prepared = ALL_TOOLS["create_task"].prepare({
        "requestId": str(request_id), "title": "Test command",
    })
    assert prepared.request_id == request_id
    assert prepared.arguments["requestId"] == str(request_id)
    assert prepared.arguments["title"] == "Test command"
    assert ALL_TOOLS["search_people"].scope == "workspace.people.read"
    assert ALL_TOOLS["search_people"].read_only
    assert ALL_TOOLS["get_task_action_context"].read_only


async def execute(
    ctx: ActionContext, name: str, arguments: JsonDict, *, read: bool = False,
) -> JsonDict:
    spec: ActionSpec = ALL_TOOLS[name]
    if not read:
        arguments = {"requestId": str(uuid4()), **arguments}
    return await spec.prepare(arguments).execute(ctx)


async def context(ctx: ActionContext, task_id: UUID) -> JsonDict:
    return await execute(ctx, "get_task_action_context", {"taskId": str(task_id)}, read=True)


def versioned(state: JsonDict, task_id: UUID, **fields: object) -> JsonDict:
    from yuksalish_api.connector.contracts import obj

    return obj({
        "taskId": str(task_id), "expectedUpdatedAt": state["expectedUpdatedAt"], **fields,
    })


async def fixture_users(connection: AsyncConnection) -> dict[str, AuthenticatedUser]:
    result = {}
    now = datetime.now(UTC)
    for name, role in (
        ("author", "employee"), ("assignee", "employee"), ("outsider", "employee"),
        ("administrator", "admin"),
    ):
        user_id = uuid4()
        username = "mcp-command-" + user_id.hex
        await connection.execute(insert(users).values(
            id=user_id, username=username, full_name="Fictional MCP " + name,
            role=role, password_hash="fixture-no-login", status="active",
            created_at=now, updated_at=now,
        ))
        result[name] = AuthenticatedUser(
            id=user_id, username=username, full_name="Fictional MCP " + name,
            position_id=None, job_title=None, role=role,
        )
    return result


async def task_scenario(
    connection: AsyncConnection, settings: Settings, people: dict[str, AuthenticatedUser],
) -> None:
    storage = create_autospec(ObjectStorage, instance=True)
    author = ActionContext(connection, people["author"], settings, storage)
    assignee = ActionContext(connection, people["assignee"], settings, storage)
    outsider = ActionContext(connection, people["outsider"], settings, storage)
    admin = ActionContext(connection, people["administrator"], settings, storage)
    receipt = await execute(author, "create_task", {
        "title": "Fictional MCP task", "assigneeId": str(assignee.user.id),
        "dueAt": (datetime.now(UTC) + timedelta(days=7)).isoformat(),
        "checklist": ["Verify synthetic result"],
    })
    task_id = UUID(str(receipt["resourceId"]))
    assert set(receipt) == {"resourceType", "resourceId", "status", "updatedAt"}
    assert receipt["status"] == "new"
    assert author.events == [{"type": "task.created", "entityId": str(task_id)}]
    assert await connection.scalar(select(func.count()).select_from(chats).where(
        chats.c.context_type == "task", chats.c.context_id == task_id,
    )) == 1
    with pytest.raises(WorkspaceRepositoryError) as denied:
        await context(outsider, task_id)
    assert denied.value.status_code == 404
    await deadline_scenario(connection, task_id, author, assignee, admin, outsider)
    state = await context(assignee, task_id)
    assert state["canSubmitResult"] is True
    assert state["canAcceptResult"] is False
    await execute(assignee, "change_task_status", versioned(state, task_id, status="in_progress"))
    with pytest.raises(WorkspaceRepositoryError) as stale:
        await execute(assignee, "submit_task_result", versioned(state, task_id, resultText="Done"))
    assert stale.value.status_code == 409
    state = await context(assignee, task_id)
    check_id = (await connection.execute(select(task_checklist_items.c.id).where(
        task_checklist_items.c.task_id == task_id,
    ))).scalar_one()
    await execute(assignee, "set_task_checklist_item", versioned(
        state, task_id, itemId=str(check_id), expectedCompleted=False, isCompleted=True,
    ))
    completed_at = await connection.scalar(select(task_checklist_items.c.completed_at).where(
        task_checklist_items.c.id == check_id,
    ))
    assert completed_at is not None
    with pytest.raises(WorkspaceRepositoryError) as conflict:
        await execute(assignee, "set_task_checklist_item", versioned(
            state, task_id, itemId=str(check_id), expectedCompleted=False, isCompleted=False,
        ))
    assert conflict.value.status_code == 409
    await execute(assignee, "submit_task_result", versioned(
        state, task_id, resultText="Synthetic result for review",
    ))
    state = await context(author, task_id)
    with pytest.raises(WorkspaceRepositoryError) as non_author:
        await execute(admin, "review_task_result", versioned(state, task_id, action="accept"))
    assert non_author.value.status_code == 403
    await execute(author, "review_task_result", versioned(
        state, task_id, action="return_for_revision", reasonCode="corrections_required",
        reasonText="Revise synthetic fixture",
    ))
    return_comment = (await connection.execute(select(task_efficiency_events.c.reason_text).where(
        task_efficiency_events.c.task_id == task_id,
        task_efficiency_events.c.event_type == "result_returned_for_revision",
    ))).scalar_one()
    assert return_comment == "Revise synthetic fixture"
    state = await context(assignee, task_id)
    await execute(assignee, "submit_task_result", versioned(
        state, task_id, resultText="Corrected synthetic result",
    ))
    state = await context(author, task_id)
    accepted = await execute(
        author, "review_task_result", versioned(state, task_id, action="accept"),
    )
    assert accepted["status"] == "completed"
    state = await context(author, task_id)
    with pytest.raises(WorkspaceRepositoryError) as reopen_denied:
        await execute(author, "reopen_task", versioned(state, task_id, reason="Need new work"))
    assert reopen_denied.value.status_code == 403
    reopened = await execute(
        admin, "reopen_task", versioned(state, task_id, reason="Need new work"),
    )
    assert reopened["status"] == "in_progress"
    events = set((await connection.execute(select(task_efficiency_events.c.event_type).where(
        task_efficiency_events.c.task_id == task_id,
    ))).scalars())
    assert {
        "task_created", "task_status_changed", "result_submitted_for_review",
        "result_returned_for_revision", "result_accepted", "task_completed",
    } <= events
    assert await connection.scalar(select(func.count()).select_from(workspace_notifications).where(
        workspace_notifications.c.entity_id == task_id,
    ))
    now = datetime.now(UTC)
    await connection.execute(insert(module_access_rules).values(
        id=uuid4(), subject_type="user", subject_key=str(author.user.id), module_key="tasks",
        permissions={"view": True, "create": False, "edit": False,
                     "approve": False, "admin": False},
        created_by_user_id=admin.user.id, created_at=now, updated_at=now,
    ))
    with pytest.raises(HTTPException) as module_denied:
        await execute(author, "create_task", {"title": "Must not be created"})
    assert module_denied.value.status_code == 403
    with pytest.raises(HTTPException):
        await execute(author, "add_task_comment", versioned(
            await context(author, task_id), task_id, body="Must not be posted",
        ))
    assert not storage.mock_calls


async def deadline_scenario(
    connection: AsyncConnection, task_id: UUID, author: ActionContext,
    assignee: ActionContext, admin: ActionContext, outsider: ActionContext,
) -> None:
    async def deadline_state(ctx: ActionContext) -> JsonDict:
        return await execute(ctx, "get_task_deadline_context", {"taskId": str(task_id)}, read=True)

    with pytest.raises(WorkspaceRepositoryError) as hidden:
        await deadline_state(outsider)
    assert hidden.value.status_code == 404

    original = await deadline_state(author)
    assert original["allowedActions"] == ["extend"]
    for_executor = await deadline_state(assignee)
    assert for_executor["allowedActions"] == ["request"]
    proposed = datetime.now(UTC) + timedelta(days=10)
    requested = await execute(assignee, "request_task_deadline_extension", versioned(
        for_executor, task_id, proposedDueAt=proposed.isoformat(), reason="Synthetic request",
    ))
    request_id = requested["pendingDeadlineRequestId"]
    assert request_id and requested["dueAt"] == original["dueAt"]
    with pytest.raises(WorkspaceRepositoryError) as newer_request:
        await execute(author, "extend_task_deadline", versioned(
            original, task_id, proposedDueAt=proposed.isoformat(), expectedPendingRequestId=None,
        ))
    assert newer_request.value.status_code == 409

    awaiting = await deadline_state(author)
    assert awaiting["allowedActions"] == ["extend", "reject", "approve"]
    decision = versioned(awaiting, task_id, deadlineRequestId=request_id, approved=True)
    with pytest.raises(WorkspaceRepositoryError) as non_author:
        await execute(admin, "decide_task_deadline_extension", decision)
    assert non_author.value.status_code == 403
    approved = await execute(author, "decide_task_deadline_extension", decision)
    assert approved["deadlineRequestStatus"] == "approved"
    assert approved["pendingDeadlineRequestId"] is None
    assert datetime.fromisoformat(str(approved["dueAt"])) == proposed
    assert await connection.scalar(select(workspace_notifications.c.resolved_at).where(
        workspace_notifications.c.event_key == f"task:deadline:request:{request_id}",
    )) is not None

    requested_again = await execute(assignee, "request_task_deadline_extension", versioned(
        await deadline_state(assignee), task_id,
        proposedDueAt=(proposed + timedelta(days=1)).isoformat(),
        reason="Another synthetic request",
    ))
    later_id = str(requested_again["pendingDeadlineRequestId"])
    rejected = await execute(author, "decide_task_deadline_extension", versioned(
        await deadline_state(author), task_id, deadlineRequestId=later_id, approved=False,
    ))
    assert rejected["deadlineRequestStatus"] == "rejected"
    assert rejected["dueAt"] == approved["dueAt"]
    assert await connection.scalar(select(task_deadline_requests.c.status).where(
        task_deadline_requests.c.id == UUID(later_id),
    )) == "rejected"

    later = proposed + timedelta(days=2)
    extended = await execute(author, "extend_task_deadline", versioned(
        await deadline_state(author), task_id, proposedDueAt=later.isoformat(),
        expectedPendingRequestId=None,
    ))
    assert datetime.fromisoformat(str(extended["dueAt"])) == later


async def message_scenario(
    connection: AsyncConnection, settings: Settings, people: dict[str, AuthenticatedUser],
) -> None:
    storage = create_autospec(ObjectStorage, instance=True)
    author = ActionContext(connection, people["author"], settings, storage)
    assignee = ActionContext(connection, people["assignee"], settings, storage)
    admin = ActionContext(connection, people["administrator"], settings, storage)
    group = await messenger_service.create_chat(connection, author.user, CreateChatRequest(
        kind="group", title="Synthetic private group", member_ids=[assignee.user.id],
    ))
    group_id = UUID(group.id)
    with pytest.raises(WorkspaceRepositoryError) as private:
        await execute(admin, "send_chat_message", {"chatId": group.id, "body": "Must not send"})
    assert private.value.status_code == 404
    receipt = await execute(author, "send_chat_message", {
        "chatId": group.id, "body": "Synthetic message", "mentionUserIds": [str(assignee.user.id)],
    })
    message_id = UUID(str(receipt["resourceId"]))
    assert "body" not in receipt
    assert receipt["status"] == "sent"
    assert author.events == [{"type": "messenger.changed"}]
    assert await connection.scalar(select(func.count()).select_from(message_versions).where(
        message_versions.c.message_id == message_id,
    )) == 1
    assert await connection.scalar(select(func.count()).select_from(message_receipts).where(
        message_receipts.c.message_id == message_id,
    )) == 2
    assert await connection.scalar(select(func.count()).select_from(workspace_notifications).where(
        workspace_notifications.c.entity_id == group_id,
        workspace_notifications.c.user_id == assignee.user.id,
    )) == 1
    before = await connection.scalar(select(func.count()).select_from(messages))
    with pytest.raises(WorkspaceRepositoryError) as mention:
        await execute(author, "send_chat_message", {
            "chatId": group.id, "body": "Invalid mention",
            "mentionUserIds": [str(people["outsider"].id)],
        })
    assert mention.value.status_code == 422
    await connection.execute(update(chat_members).where(
        chat_members.c.chat_id == group_id, chat_members.c.user_id == assignee.user.id,
    ).values(permissions=ChatPermissions(send_messages=False).model_dump()))
    with pytest.raises(WorkspaceRepositoryError) as read_only:
        await execute(assignee, "send_chat_message", {"chatId": group.id, "body": "Must not send"})
    assert read_only.value.status_code == 403
    assert await connection.scalar(select(func.count()).select_from(messages)) == before
    first = await execute(author, "send_direct_message", {
        "recipientUserId": str(assignee.user.id), "body": "First direct text",
    })
    second = await execute(author, "send_direct_message", {
        "recipientUserId": str(assignee.user.id), "body": "Second direct text",
    })
    first_chat = await connection.scalar(select(messages.c.chat_id).where(
        messages.c.id == UUID(str(first["resourceId"])),
    ))
    second_chat = await connection.scalar(select(messages.c.chat_id).where(
        messages.c.id == UUID(str(second["resourceId"])),
    ))
    assert first_chat == second_chat
    with pytest.raises(WorkspaceRepositoryError) as reply:
        await execute(author, "send_chat_message", {
            "chatId": group.id, "body": "Invalid cross-chat reply",
            "replyToMessageId": first["resourceId"],
        })
    assert reply.value.status_code == 422
    found = await execute(author, "search_people", {"query": assignee.user.username}, read=True)
    assert len(found["items"]) == 1
    assert found["items"][0]["id"] == str(assignee.user.id)
    assert set(found["items"][0]) == {"id", "name", "username", "jobTitle", "department"}
    wildcard = await execute(author, "search_people", {"query": "_%"}, read=True)
    assert wildcard["items"] == []
    now = datetime.now(UTC)
    await connection.execute(insert(module_access_rules).values(
        id=uuid4(), subject_type="user", subject_key=str(author.user.id), module_key="messenger",
        permissions={"view": True, "create": False, "edit": False,
                     "approve": False, "admin": False},
        created_by_user_id=admin.user.id, created_at=now, updated_at=now,
    ))
    permissions = await execute(author, "get_chat_action_context", {"chatId": group.id}, read=True)
    assert permissions["canSendMessages"] is False
    before = await connection.scalar(select(func.count()).select_from(messages))
    with pytest.raises(HTTPException) as module_denied:
        await execute(author, "send_chat_message", {"chatId": group.id, "body": "Module denied"})
    assert module_denied.value.status_code == 403
    with pytest.raises(HTTPException):
        await execute(author, "send_direct_message", {
            "recipientUserId": str(people["outsider"].id), "body": "Module denied",
        })
    assert await connection.scalar(select(func.count()).select_from(messages)) == before
    assert not storage.mock_calls


async def run_scenarios(database_url: str) -> None:
    engine = create_async_engine(database_url)
    settings = Settings(_env_file=None, environment="test", database_url=database_url)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                people = await fixture_users(connection)
                await task_scenario(connection, settings, people)
                await message_scenario(connection, settings, people)
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


@pytest.mark.postgres
def test_mcp_task_message_actions_use_real_permissions_history_and_notifications() -> None:
    database_url = os.environ.get("YUKSALISH_CONNECTOR_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Dedicated YUKSALISH_CONNECTOR_TEST_DATABASE_URL is not configured")
    parsed = make_url(database_url)
    assert parsed.host in {"localhost", "127.0.0.1"}
    assert (parsed.database or "").startswith("yuksalish_test_connector")
    asyncio.run(run_scenarios(database_url))
