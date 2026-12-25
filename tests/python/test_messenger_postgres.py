import asyncio
import os
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api import messenger_service as service
from yuksalish_api.auth import load_authenticated_user
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.main import create_app
from yuksalish_api.position_policy import EXECUTIVE_LEADER_POSITION_NAME
from yuksalish_api.repository import (
    create_attachment,
    create_task,
    find_active_user_by_username,
    get_attachment,
    load_workspace,
    search_messages,
    update_task,
    validate_attachment_owner,
)
from yuksalish_api.seed import seed_demo_data
from yuksalish_api.settings import Settings
from yuksalish_api.tables import (
    chat_members,
    chats,
    message_reactions,
    message_receipts,
    message_versions,
    messages,
    pinned_messages,
    project_hub_projects,
    workspace_notifications,
)
from yuksalish_api.workspace_schemas import (
    AddChatMembersRequest,
    ChatPermissions,
    CreateChatRequest,
    CreateTaskRequest,
    DeleteMessageRequest,
    EditMessageRequest,
    MessageReactionRequest,
    PinMessageRequest,
    SendMessageRequest,
    SetChatMemberRequest,
    TransferChatOwnerRequest,
    UpdateChatRequest,
    UpdateTaskRequest,
)


def database_url() -> str:
    value = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not value:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    return value


def test_chat_payload_validation() -> None:
    for payload in (
        {"kind": "group", "title": "  ", "member_ids": [uuid4()]},
        {"kind": "direct", "member_ids": [uuid4(), uuid4()]},
    ):
        with pytest.raises(ValidationError):
            CreateChatRequest.model_validate(payload)
    same = uuid4()
    with pytest.raises(ValidationError):
        CreateChatRequest(kind="group", title="Duplicate", member_ids=[same, same])
    with pytest.raises(ValidationError):
        UpdateChatRequest(title=" ")
    with pytest.raises(ValidationError):
        SetChatMemberRequest.model_validate({"role": "owner", "permissions": {}})


@pytest.mark.parametrize("kind", ["group", "department", "project", "task", "approval"])
def test_group_membership_allows_pinning_without_moderation(kind: str) -> None:
    permissions = ChatPermissions(send_messages=False)
    assert service.can_pin_messages(kind, permissions, is_member=True)
    assert not service.can_pin_messages(kind, permissions, is_member=False)
    assert not service.can_manage_messages(kind, permissions)


def test_existing_direct_and_context_moderator_pin_permissions() -> None:
    assert not service.can_pin_messages(
        "direct", ChatPermissions(send_messages=False), is_member=True
    )
    assert service.can_pin_messages("direct", ChatPermissions(), is_member=True)
    assert service.can_pin_messages(
        "task", service.CONTEXT_LEADERSHIP_PERMISSIONS, is_member=False
    )


async def exercise_permissions(url: str) -> None:
    engine = create_async_engine(url)
    try:
        await seed_demo_data(engine)
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                actors = []
                for username in ("dilshod", "baxtiyor", "malika", "aziza"):
                    row = await find_active_user_by_username(connection, username)
                    assert row is not None
                    actor = await load_authenticated_user(connection, row["id"])
                    assert actor is not None
                    actors.append(actor)
                owner, peer, admin, other = actors
                assert owner.role == "employee"
                group = await service.create_chat(
                    connection,
                    owner,
                    CreateChatRequest(
                        kind="group",
                        title="Private test",
                        member_ids=[peer.id],
                    ),
                )
                group_id = UUID(group.id)
                assert group.owner_id == str(owner.id) and group.permissions.manage_members
                assert group.permissions.manage_messages
                assert len(group.members) == 2 and group.preview == "Сообщений пока нет"
                with pytest.raises(WorkspaceRepositoryError) as denied:
                    await service.chat_summary(connection, admin, group_id)
                assert denied.value.status_code == 404
                project_chat_id = await connection.scalar(
                    select(chats.c.id).where(chats.c.context_type == "project")
                )
                assert project_chat_id is not None
                project_chat = await service.chat_summary(connection, admin, project_chat_id)
                assert project_chat.context_type == "project"
                assert project_chat.context_id is not None
                assert project_chat.can_delete is False
                with pytest.raises(WorkspaceRepositoryError) as protected_chat:
                    await service.delete_chat(connection, admin, project_chat_id)
                assert protected_chat.value.status_code == 409
                admin_workspace = await load_workspace(connection, admin)
                assert project_chat.id in {chat.id for chat in admin_workspace.chats}
                assert str(group_id) not in {chat.id for chat in admin_workspace.chats}
                with pytest.raises(WorkspaceRepositoryError):
                    await service.create_chat(
                        connection,
                        owner,
                        CreateChatRequest(
                            kind="group",
                            title="Only me",
                            member_ids=[owner.id],
                        ),
                    )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.create_chat(
                        connection,
                        owner,
                        CreateChatRequest(
                            kind="group",
                            title="Unknown",
                            member_ids=[uuid4()],
                        ),
                    )
                for operation in (
                    service.update_chat(connection, peer, group_id, UpdateChatRequest(title="No")),
                    service.add_chat_members(
                        connection, peer, group_id, AddChatMembersRequest(member_ids=[other.id])
                    ),
                    service.set_chat_member(
                        connection,
                        peer,
                        group_id,
                        peer.id,
                        SetChatMemberRequest(
                            role="moderator", permissions=service.FULL_PERMISSIONS
                        ),
                    ),
                    service.transfer_chat_owner(
                        connection, peer, group_id, TransferChatOwnerRequest(user_id=owner.id)
                    ),
                ):
                    with pytest.raises(WorkspaceRepositoryError):
                        await operation
                await service.set_chat_member(
                    connection,
                    owner,
                    group_id,
                    peer.id,
                    SetChatMemberRequest(role="moderator", permissions=service.FULL_PERMISSIONS),
                )
                renamed = await service.update_chat(
                    connection, peer, group_id, UpdateChatRequest(title="Delegated group")
                )
                assert renamed.title == "Delegated group"
                await service.add_chat_members(
                    connection,
                    peer,
                    group_id,
                    AddChatMembersRequest(member_ids=[admin.id, other.id]),
                )
                duplicate = await service.add_chat_members(
                    connection, peer, group_id, AddChatMembersRequest(member_ids=[admin.id])
                )
                assert len(duplicate.members) == 4
                await service.set_chat_member(
                    connection,
                    owner,
                    group_id,
                    other.id,
                    SetChatMemberRequest(role="moderator", permissions=service.FULL_PERMISSIONS),
                )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.remove_chat_member(connection, peer, group_id, other.id)
                with pytest.raises(WorkspaceRepositoryError):
                    await service.set_chat_member(
                        connection,
                        owner,
                        group_id,
                        owner.id,
                        SetChatMemberRequest(role="member", permissions=ChatPermissions()),
                    )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.set_chat_member(
                        connection,
                        owner,
                        group_id,
                        uuid4(),
                        SetChatMemberRequest(role="member", permissions=ChatPermissions()),
                    )
                await service.remove_chat_member(connection, peer, group_id, admin.id)
                with pytest.raises(WorkspaceRepositoryError):
                    await service.remove_chat_member(connection, owner, group_id, admin.id)
                text = "Private original body"
                message = await service.send_chat_message(
                    connection, owner, group_id, SendMessageRequest(body=text)
                )
                message_id = UUID(message.id)
                attachment = await create_attachment(
                    connection,
                    owner,
                    "message",
                    message_id,
                    file_name="private.txt",
                    content_type="text/plain",
                    byte_size=10,
                    sha256="a" * 64,
                    storage_key="test/private-file",
                )
                assert (await get_attachment(connection, peer, UUID(attachment.id)))[
                    0
                ].id == attachment.id
                with pytest.raises(WorkspaceRepositoryError):
                    await get_attachment(connection, admin, UUID(attachment.id))
                chairman = replace(admin, role="employee", job_title=EXECUTIVE_LEADER_POSITION_NAME)
                with pytest.raises(WorkspaceRepositoryError) as private_file_denied:
                    await get_attachment(connection, chairman, UUID(attachment.id))
                assert private_file_denied.value.status_code == 404

                task = await create_task(
                    connection,
                    owner,
                    CreateTaskRequest(
                        title="Task chat attachment access", assignee_id=str(peer.id),
                    ),
                )
                assert task.chat_id is not None
                task_chat_id = UUID(task.chat_id)
                task_message = await service.send_chat_message(
                    connection, peer, task_chat_id, SendMessageRequest(body="Task result")
                )
                pin_request = PinMessageRequest(pinned=True)
                task_pin = await service.set_message_pin(
                    connection, peer, UUID(task_message.id), pin_request
                )
                assert task_pin.is_pinned
                await service.set_message_pin(
                    connection, peer, UUID(task_message.id), PinMessageRequest(pinned=False)
                )
                task_file = await create_attachment(
                    connection, peer, "message", UUID(task_message.id),
                    file_name="result.docx", byte_size=10, sha256="b" * 64,
                    content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    storage_key="test/task-result",
                )
                assert await connection.scalar(select(chat_members.c.user_id).where(
                    chat_members.c.chat_id == task_chat_id,
                    chat_members.c.user_id == chairman.id,
                )) is None
                chairman_workspace = await load_workspace(connection, chairman)
                assert task_message.id in {item.id for item in chairman_workspace.messages}
                assert task_file.id in {item.id for item in chairman_workspace.attachments}
                for reader in (chairman, admin, owner):
                    metadata, key = await get_attachment(connection, reader, UUID(task_file.id))
                    assert metadata.id == task_file.id and key == "test/task-result"
                ordinary_employee = replace(chairman, job_title=None)
                with pytest.raises(WorkspaceRepositoryError) as task_file_denied:
                    await get_attachment(connection, ordinary_employee, UUID(task_file.id))
                assert task_file_denied.value.status_code == 404
                for title in (
                    "Rais o'rinbosari",
                    "Raisning birinchi o\u2018rinbosari",
                    "Rais birinchi o'rinbosari \u2013 ijrochi direktor",
                ):
                    deputy = replace(ordinary_employee, job_title=title)
                    deputy_workspace = await load_workspace(connection, deputy)
                    deputy_chat = next(
                        item for item in deputy_workspace.chats if item.id == task.chat_id
                    )
                    deputy_message = next(
                        item for item in deputy_workspace.messages if item.id == task_message.id
                    )
                    assert not deputy_message.can_pin
                    assert task_file.id in {item.id for item in deputy_workspace.attachments}
                    assert not deputy_chat.permissions.send_messages
                    assert not deputy_chat.permissions.upload_files
                    assert not deputy_chat.permissions.manage_messages
                    assert str(deputy.id) not in {item.user_id for item in deputy_chat.members}
                    metadata, _ = await get_attachment(connection, deputy, UUID(task_file.id))
                    assert metadata.id == task_file.id
                    with pytest.raises(WorkspaceRepositoryError) as send_denied:
                        await service.send_chat_message(
                            connection, deputy, task_chat_id, SendMessageRequest(body="Denied"),
                        )
                    assert send_denied.value.status_code == 403
                    with pytest.raises(WorkspaceRepositoryError) as pin_denied:
                        await service.set_message_pin(
                            connection, deputy, UUID(task_message.id), pin_request
                        )
                    assert pin_denied.value.status_code == 403
                    with pytest.raises(WorkspaceRepositoryError) as deputy_upload_denied:
                        await validate_attachment_owner(
                            connection, deputy, "message", UUID(task_message.id), write=True,
                        )
                    assert deputy_upload_denied.value.status_code == 403
                    with pytest.raises(WorkspaceRepositoryError):
                        await service.chat_access(connection, deputy, group_id)
                    assert group.id not in {item.id for item in deputy_workspace.chats}
                    participant = replace(peer, job_title=title)
                    assert (await service.chat_summary(
                        connection, participant, task_chat_id,
                    )).permissions.send_messages
                for role in ("employee", "manager"):
                    outsider = replace(ordinary_employee, role=role)
                    assert task.chat_id not in {
                        item.id for item in (await load_workspace(connection, outsider)).chats
                    }
                    with pytest.raises(WorkspaceRepositoryError):
                        await service.chat_access(connection, outsider, task_chat_id)
                    with pytest.raises(WorkspaceRepositoryError) as task_pin_denied:
                        await service.set_message_pin(
                            connection, outsider, UUID(task_message.id), pin_request
                        )
                    assert task_pin_denied.value.status_code == 404
                chairman_message = await service.send_chat_message(
                    connection, chairman, task_chat_id, SendMessageRequest(body="Review comment")
                )
                chairman_pin = await service.set_message_pin(
                    connection, chairman, UUID(chairman_message.id), pin_request
                )
                assert chairman_pin.is_pinned and chairman_pin.pin_protected
                with pytest.raises(WorkspaceRepositoryError) as upload_denied:
                    await validate_attachment_owner(
                        connection, chairman, "message", UUID(chairman_message.id), write=True,
                    )
                assert upload_denied.value.status_code == 404
                await service.change_message(
                    connection, peer, UUID(task_message.id),
                    DeleteMessageRequest(expected_revision=1),
                )
                with pytest.raises(WorkspaceRepositoryError) as deleted_file_denied:
                    await get_attachment(connection, chairman, UUID(task_file.id))
                assert deleted_file_denied.value.status_code == 404
                with pytest.raises(WorkspaceRepositoryError):
                    await service.send_chat_message(
                        connection, admin, group_id, SendMessageRequest(body="No access")
                    )
                assert not await search_messages(connection, admin, text)
                await service.remove_chat_member(connection, owner, group_id, peer.id)
                snapshot = await load_workspace(connection, peer)
                assert group.id not in {item.id for item in snapshot.chats}
                assert attachment.id not in {item.id for item in snapshot.attachments}
                assert not any(item.entity_id == group.id for item in snapshot.notifications)
                with pytest.raises(WorkspaceRepositoryError):
                    await get_attachment(connection, peer, UUID(attachment.id))
                restricted = await service.add_chat_members(
                    connection, owner, group_id,
                    AddChatMembersRequest(member_ids=[peer.id], show_history=False),
                )
                assert restricted.preview.endswith("больше не в группе")
                assert (await service.chat_summary(connection, peer, group_id)).preview == (
                    "Сообщений пока нет"
                )
                assert message.id not in {
                    item.id for item in (await load_workspace(connection, peer)).messages
                }
                assert not await search_messages(connection, peer, text)
                with pytest.raises(WorkspaceRepositoryError) as history_pin_denied:
                    await service.set_message_pin(connection, peer, message_id, pin_request)
                assert history_pin_denied.value.status_code == 404
                with pytest.raises(WorkspaceRepositoryError):
                    await get_attachment(connection, peer, UUID(attachment.id))
                with pytest.raises(WorkspaceRepositoryError):
                    await service.toggle_message_reaction(
                        connection, peer, message_id, MessageReactionRequest(emoji="👍")
                    )
                await service.remove_chat_member(connection, owner, group_id, peer.id)
                await service.add_chat_members(
                    connection, owner, group_id,
                    AddChatMembersRequest(member_ids=[peer.id], show_history=True),
                )
                assert message.id in {
                    item.id for item in (await load_workspace(connection, peer)).messages
                }
                peer_message = await service.send_chat_message(
                    connection, peer, group_id, SendMessageRequest(body="Attachment restricted")
                )
                await service.set_chat_member(
                    connection,
                    owner,
                    group_id,
                    peer.id,
                    SetChatMemberRequest(
                        role="member", permissions=ChatPermissions(upload_files=False)
                    ),
                )
                with pytest.raises(WorkspaceRepositoryError):
                    await validate_attachment_owner(
                        connection, peer, "message", UUID(peer_message.id), write=True
                    )
                await service.set_chat_member(
                    connection,
                    owner,
                    group_id,
                    peer.id,
                    SetChatMemberRequest(
                        role="member",
                        permissions=ChatPermissions(send_messages=False, upload_files=False),
                    ),
                )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.send_chat_message(
                        connection, peer, group_id, SendMessageRequest(body="Cannot send")
                    )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.change_message(
                        connection,
                        peer,
                        UUID(peer_message.id),
                        EditMessageRequest(body="Cannot edit", expected_revision=1),
                    )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.transfer_chat_owner(
                        connection, owner, group_id, TransferChatOwnerRequest(user_id=admin.id)
                    )
                transferred = await service.transfer_chat_owner(
                    connection, owner, group_id, TransferChatOwnerRequest(user_id=other.id)
                )
                assert transferred.owner_id == str(other.id)
                assert (await service.chat_summary(connection, other, group_id)).can_delete is False
                with pytest.raises(WorkspaceRepositoryError) as only_creator:
                    await service.delete_chat(connection, other, group_id)
                assert only_creator.value.status_code == 403
                await service.remove_chat_member(connection, owner, group_id, owner.id)
                await service.add_chat_members(
                    connection, other, group_id, AddChatMembersRequest(member_ids=[admin.id])
                )
                await service.remove_chat_member(connection, other, group_id, other.id)
                remaining = await load_workspace(connection, peer)
                observer = await load_workspace(connection, admin)
                peer_group = await service.chat_summary(connection, peer, group_id)
                assert peer_group.owner_id == str(peer.id)
                system_rows = [
                    item for item in remaining.messages
                    if item.chat_id == group.id and item.system_kind is not None
                ]
                assert [item.system_kind for item in system_rows[-2:]] == [
                    "member_left", "ownership_transferred",
                ]
                assert system_rows[-1].body == (
                    "Вам автоматически передалось право управления данной группой"
                )
                assert system_rows[-1].id not in {item.id for item in observer.messages}
                assert not await search_messages(connection, admin, "автоматически передалось")
                private_receipts = (await connection.execute(
                    select(message_receipts.c.user_id).where(
                        message_receipts.c.message_id == UUID(system_rows[-1].id)
                    )
                )).scalars().all()
                assert private_receipts == [peer.id]
                with pytest.raises(WorkspaceRepositoryError):
                    await service.change_message(
                        connection, peer, UUID(system_rows[-1].id),
                        DeleteMessageRequest(expected_revision=1),
                    )
                after_event = await service.send_chat_message(
                    connection, peer, group_id, SendMessageRequest(body="После выхода")
                )
                ordered = [item.id for item in (await load_workspace(connection, peer)).messages]
                assert ordered.index(system_rows[-1].id) < ordered.index(after_event.id)
                await service.remove_chat_member(connection, peer, group_id, admin.id)
                with pytest.raises(WorkspaceRepositoryError) as last_owner:
                    await service.remove_chat_member(connection, peer, group_id, peer.id)
                assert last_owner.value.status_code == 409
                direct = await service.create_chat(
                    connection,
                    other,
                    CreateChatRequest(
                        kind="direct",
                        member_ids=[peer.id],
                    ),
                )
                again = await service.create_chat(
                    connection,
                    peer,
                    CreateChatRequest(
                        kind="direct",
                        member_ids=[other.id],
                    ),
                )
                assert direct.id == again.id and len(direct.members) == 2
                with pytest.raises(WorkspaceRepositoryError):
                    await service.add_chat_members(
                        connection,
                        other,
                        UUID(direct.id),
                        AddChatMembersRequest(member_ids=[admin.id]),
                    )
                await service.delete_chat(connection, other, UUID(direct.id))
                reopened = await service.create_chat(
                    connection,
                    peer,
                    CreateChatRequest(kind="direct", member_ids=[other.id]),
                )
                assert reopened.id != direct.id
                assert reopened.preview == "Сообщений пока нет"
                assert (
                    await service.create_chat(
                        connection,
                        other,
                        CreateChatRequest(kind="direct", member_ids=[peer.id]),
                    )
                ).id == reopened.id
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


@pytest.mark.postgres
def test_private_groups_and_delegated_permissions() -> None:
    asyncio.run(exercise_permissions(database_url()))


async def exercise_messages(url: str) -> None:
    engine = create_async_engine(url)
    try:
        await seed_demo_data(engine)
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                owner_row = await find_active_user_by_username(connection, "dilshod")
                peer_row = await find_active_user_by_username(connection, "baxtiyor")
                assert owner_row and peer_row
                owner = await load_authenticated_user(connection, owner_row["id"])
                peer = await load_authenticated_user(connection, peer_row["id"])
                assert owner and peer
                group = await service.create_chat(
                    connection,
                    owner,
                    CreateChatRequest(
                        kind="group",
                        title="x" * 240,
                        member_ids=[peer.id],
                    ),
                )
                group_id = UUID(group.id)
                parent = await service.send_chat_message(
                    connection, owner, group_id, SendMessageRequest(body="Original private text")
                )
                reply = await service.send_chat_message(
                    connection,
                    peer,
                    group_id,
                    SendMessageRequest(
                        body="Reply",
                        reply_to_message_id=UUID(parent.id),
                        mention_user_ids=[owner.id],
                    ),
                )
                assert reply.reply_to_message_id == parent.id and reply.can_edit
                reacted = await service.toggle_message_reaction(
                    connection,
                    owner,
                    UUID(parent.id),
                    MessageReactionRequest(emoji="👍"),
                )
                assert reacted.reactions[0].count == 1
                assert reacted.reactions[0].reacted_by_current_user
                assert reacted.reactions[0].reactor_user_ids == [str(owner.id)]
                reacted_by_peer = await service.toggle_message_reaction(
                    connection,
                    peer,
                    UUID(parent.id),
                    MessageReactionRequest(emoji="👍"),
                )
                assert reacted_by_peer.reactions[0].count == 2
                assert reacted_by_peer.reactions[0].reactor_user_ids == [
                    str(owner.id),
                    str(peer.id),
                ]
                for original in (parent, reply):
                    assert (await service.set_message_pin(
                        connection, peer, UUID(original.id), PinMessageRequest(pinned=True)
                    )).pinned_by_user_id == str(peer.id)
                assert (await service.set_message_pin(
                    connection,
                    owner,
                    UUID(parent.id),
                    PinMessageRequest(pinned=True),
                )).pinned_by_user_id == str(peer.id)
                peer_snapshot = await load_workspace(connection, peer)
                peer_parent = next(item for item in peer_snapshot.messages if item.id == parent.id)
                assert (
                    peer_parent.is_pinned and peer_parent.can_pin and peer_parent.can_unpin_for_all
                )
                assert not peer_parent.can_edit and not peer_parent.can_delete
                assert reply.id in {item.id for item in peer_snapshot.messages if item.is_pinned}
                found = await search_messages(connection, peer, "Original private text")
                search_result = next(item for item in found if item.id == parent.id)
                assert search_result.can_pin and search_result.can_unpin_for_all
                assert not search_result.can_edit and not search_result.can_delete
                assert peer_parent.reactions[0].count == 2
                notifications = (
                    (
                        await connection.execute(
                            select(workspace_notifications).where(
                                workspace_notifications.c.entity_id == group_id,
                            )
                        )
                    )
                    .mappings()
                    .all()
                )
                assert len(notifications) == 2
                assert any(
                    item["priority"] == "attention" and item["user_id"] == owner.id
                    for item in notifications
                )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.send_chat_message(
                        connection,
                        owner,
                        group_id,
                        SendMessageRequest(body="Bad mention", mention_user_ids=[uuid4()]),
                    )
                unrelated = await service.create_chat(
                    connection,
                    owner,
                    CreateChatRequest(
                        kind="group",
                        title="Other group",
                        member_ids=[peer.id],
                    ),
                )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.send_chat_message(
                        connection,
                        owner,
                        UUID(unrelated.id),
                        SendMessageRequest(body="Bad quote", reply_to_message_id=UUID(parent.id)),
                    )
                managed_reply = await service.change_message(
                    connection, owner, UUID(reply.id), DeleteMessageRequest(expected_revision=1)
                )
                assert managed_reply.deleted_at is not None
                edited = await service.change_message(
                    connection,
                    owner,
                    UUID(parent.id),
                    EditMessageRequest(
                        body="Changed private text",
                        mention_user_ids=[peer.id],
                        expected_revision=1,
                    ),
                )
                assert edited.revision == 2 and edited.edited_at
                assert (
                    await connection.scalar(
                        select(func.count())
                        .select_from(workspace_notifications)
                        .where(workspace_notifications.c.event_key == f"mention:{parent.id}:2")
                    )
                    == 1
                )
                with pytest.raises(WorkspaceRepositoryError) as stale:
                    await service.change_message(
                        connection,
                        owner,
                        UUID(parent.id),
                        EditMessageRequest(body="Stale", expected_revision=1),
                    )
                assert stale.value.status_code == 409
                removed = await service.change_message(
                    connection, owner, UUID(parent.id), DeleteMessageRequest(expected_revision=2)
                )
                assert removed.revision == 3 and removed.deleted_at and not removed.body
                assert not removed.can_edit
                assert (
                    await connection.scalar(
                        select(func.count())
                        .select_from(message_reactions)
                        .where(message_reactions.c.message_id == UUID(parent.id))
                    )
                    == 0
                )
                assert (
                    await connection.scalar(
                        select(func.count())
                        .select_from(pinned_messages)
                        .where(pinned_messages.c.message_id == UUID(parent.id))
                    )
                    == 0
                )
                history = list(
                    (
                        await connection.execute(
                            select(message_versions.c.body)
                            .where(
                                message_versions.c.message_id == UUID(parent.id),
                            )
                            .order_by(message_versions.c.id)
                        )
                    ).scalars()
                )
                assert history == ["Original private text", "Changed private text", ""]
                nested = await connection.begin_nested()
                with pytest.raises(DBAPIError, match="append-only"):
                    await connection.execute(
                        update(message_versions)
                        .where(
                            message_versions.c.message_id == UUID(parent.id),
                        )
                        .values(body="tamper")
                    )
                await nested.rollback()
                snapshot = await load_workspace(connection, peer)
                assert all(item.id != parent.id for item in snapshot.messages)
                assert all(item.id != reply.id for item in snapshot.messages)
                summary = await service.chat_summary(connection, peer, group_id)
                assert summary.preview == "Сообщений пока нет"
                assert not await search_messages(connection, peer, "Changed private text")
                assert not any("private text" in item.body for item in snapshot.notifications)
                with pytest.raises(WorkspaceRepositoryError):
                    await service.send_chat_message(
                        connection,
                        peer,
                        group_id,
                        SendMessageRequest(
                            body="Deleted quote", reply_to_message_id=UUID(parent.id)
                        ),
                    )
                await connection.execute(
                    update(messages)
                    .where(messages.c.id == UUID(reply.id))
                    .values(
                        created_at=datetime.now(UTC) - timedelta(hours=25),
                    )
                )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.change_message(
                        connection,
                        peer,
                        UUID(reply.id),
                        EditMessageRequest(body="Too late", expected_revision=1),
                    )
                with pytest.raises(WorkspaceRepositoryError):
                    await service.change_message(
                        connection, peer, uuid4(), DeleteMessageRequest(expected_revision=1)
                    )
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


@pytest.mark.postgres
def test_replies_mentions_revision_history_and_tombstones() -> None:
    asyncio.run(exercise_messages(database_url()))


async def exercise_http(url: str) -> None:
    password = "Yuksalish-Local-2026!"
    app = create_app(
        Settings(
            environment="test",
            database_url=url,
            seed_demo_data=True,
            demo_password=SecretStr(password),
            auth_signing_key=SecretStr("messenger-test-signing-key"),
            auth_encryption_key=SecretStr("messenger-test-encryption-key"),
        )
    )
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client,
    ):
        sessions = {}
        for name in ("dilshod", "malika", "baxtiyor"):
            result = await client.post(
                "/api/v1/auth/login", json={"username": name, "password": password}
            )
            assert result.status_code == 200
            sessions[name] = result.json()
        owner = sessions["dilshod"]
        peer_id = sessions["malika"]["user"]["id"]
        third_id = sessions["baxtiyor"]["user"]["id"]
        headers = {"Authorization": f"Bearer {owner['accessToken']}"}
        outsider = {"Authorization": f"Bearer {sessions['baxtiyor']['accessToken']}"}
        peer_headers = {"Authorization": f"Bearer {sessions['malika']['accessToken']}"}
        created = await client.post(
            "/api/v1/chats",
            headers=headers,
            json={
                "kind": "group",
                "title": "HTTP private group",
                "memberIds": [peer_id],
                "avatarIconKey": "star",
            },
        )
        assert created.status_code == 201, created.text
        chat_id = created.json()["id"]
        assert created.json()["ownerId"] == owner["user"]["id"]
        assert created.json()["avatarIconKey"] == "star" and created.json()["canEditAvatar"]
        base = f"/api/v1/chats/{chat_id}"
        for icon in ("invalid", "https://example.com/icon.svg"):
            assert (
                await client.put(
                    f"{base}/avatar-icon", headers=headers, json={"avatarIconKey": icon}
                )
            ).status_code == 422
        assert (
            await client.put(f"{base}/avatar-icon", headers=headers, json={})
        ).status_code == 422
        assert (
            await client.put(
                f"{base}/avatar-icon", headers=outsider, json={"avatarIconKey": "plane"}
            )
        ).status_code == 404
        icon_response = await client.put(
            f"{base}/avatar-icon", headers=headers, json={"avatarIconKey": "compass"}
        )
        assert (
            icon_response.status_code == 200 and icon_response.json()["avatarIconKey"] == "compass"
        )
        default_icon = await client.put(
            f"{base}/avatar-icon", headers=headers, json={"avatarIconKey": None}
        )
        assert default_icon.status_code == 200 and default_icon.json()["avatarIconKey"] is None
        hub_payload = {
            "code": f"CHAT-{uuid4().hex[:12]}",
            "title": "HTTP current project",
            "managerUserId": sessions["malika"]["user"]["id"],
            "responsibleUserIds": [third_id],
            "chatIconKey": "compass",
        }
        admin_headers = {"Authorization": f"Bearer {sessions['malika']['accessToken']}"}
        hub_created = await client.post(
            "/api/v1/project-hub/projects", headers=admin_headers, json=hub_payload
        )
        assert hub_created.status_code == 201, hub_created.text
        assert hub_created.json()["chatId"]
        try:
            peer_hub = await client.get("/api/v1/project-hub", headers=outsider)
            assert peer_hub.status_code == 200
            peer_project = next(
                p for p in peer_hub.json()["projects"] if p["id"] == hub_created.json()["id"]
            )
            assert peer_project["chatId"] == hub_created.json()["chatId"]
        finally:
            async with app.state.database_engine.begin() as connection:
                hub_chat_id = UUID(hub_created.json()["chatId"])
                await connection.execute(
                    delete(chat_members).where(chat_members.c.chat_id == hub_chat_id)
                )
                await connection.execute(delete(chats).where(chats.c.id == hub_chat_id))
                await connection.execute(
                    delete(project_hub_projects).where(
                        project_hub_projects.c.id == UUID(hub_created.json()["id"])
                    )
                )
        assert (
            await client.patch(base, headers=headers, json={"title": "HTTP renamed"})
        ).status_code == 200
        assert (
            await client.patch(base, headers=outsider, json={"title": "Forbidden"})
        ).status_code == 404
        assert (
            await client.post(f"{base}/members", headers=headers, json={"memberIds": [third_id]})
        ).status_code == 200
        assert (
            await client.put(
                f"{base}/members/{third_id}",
                headers=headers,
                json={
                    "role": "moderator",
                    "permissions": {"inviteMembers": True, "manageMembers": True},
                },
            )
        ).status_code == 200
        message = await client.post(
            f"{base}/messages",
            headers=headers,
            json={"body": "HTTP message", "mentionUserIds": [peer_id]},
        )
        assert message.status_code == 201, message.text
        path = f"/api/v1/messages/{message.json()['id']}"
        readers_path = f"{base}/messages/{message.json()['id']}/readers"
        before_read = await client.get(readers_path, headers=headers)
        assert before_read.status_code == 200 and before_read.json() == []
        assert (await client.get(readers_path, headers=peer_headers)).status_code == 404
        assert (await client.post(f"{base}/read", headers=peer_headers)).status_code == 204
        after_read = await client.get(readers_path, headers=headers)
        assert after_read.status_code == 200, after_read.text
        readers = after_read.json()
        assert len(readers) == 1
        assert readers[0]["userId"] == peer_id
        assert readers[0]["name"] == sessions["malika"]["user"]["name"]
        assert readers[0]["readAt"]
        assert (await client.get(readers_path, headers=outsider)).status_code == 404
        reaction = await client.post(path + "/reactions", headers=headers, json={"emoji": "🎉"})
        assert reaction.status_code == 200
        assert reaction.json()["reactions"] == [
            {
                "emoji": "🎉",
                "count": 1,
                "reactedByCurrentUser": True,
                "reactorUserIds": [owner["user"]["id"]],
            }
        ]
        rocket = await client.post(path + "/reactions", headers=headers, json={"emoji": "🚀"})
        assert rocket.status_code == 200
        assert {item["emoji"] for item in rocket.json()["reactions"]} == {"🎉", "🚀"}
        pinned = await client.put(path + "/pin", headers=outsider, json={"pinned": True})
        assert pinned.status_code == 200, pinned.text
        assert pinned.json()["isPinned"] and pinned.json()["canUnpinForAll"]
        assert pinned.json()["pinnedByUserId"] == third_id
        assert not pinned.json()["canDelete"] and not pinned.json()["canEdit"]
        denied_delete = await client.request(
            "DELETE", path, headers=outsider, json={"expectedRevision": 1}
        )
        assert denied_delete.status_code == 403
        edited = await client.patch(
            path, headers=headers, json={"body": "HTTP edited", "expectedRevision": 1}
        )
        assert edited.status_code == 200 and edited.json()["revision"] == 2
        assert (
            await client.patch(path, headers=outsider, json={"body": "No", "expectedRevision": 2})
        ).status_code == 403
        deleted = await client.request(
            "DELETE", path, headers=headers, json={"expectedRevision": 2}
        )
        assert deleted.status_code == 200 and deleted.json()["deletedAt"]
        assert (await client.get(readers_path, headers=headers)).status_code == 404
        voice_message = await client.post(
            f"{base}/messages", headers=headers, json={"body": "Голосовое сообщение"}
        )
        assert voice_message.status_code == 201
        voice_path = f"/api/v1/attachments/message/{voice_message.json()['id']}"
        voice_query = (
            "?fileName=voice.webm&documentRole=general&mediaKind=voice"
            "&mediaDurationMs=1000&mediaCodec=opus"
        )
        voice_bytes = b"\x1a\x45\xdf\xa3" + b"\x00" * 20 + b"OpusHead" + b"\x00" * 200
        uploaded = await client.put(
            voice_path + voice_query,
            headers={**headers, "Content-Type": "audio/webm;codecs=opus"},
            content=voice_bytes,
        )
        assert uploaded.status_code == 201, uploaded.text
        assert uploaded.json()["mediaKind"] == "voice"
        assert uploaded.json()["mediaDurationMs"] == 1000
        invalid_voice = await client.put(
            voice_path + voice_query.replace("voice.webm", "bad.webm"),
            headers={**headers, "Content-Type": "audio/webm"},
            content=b"not-webm-or-opus",
        )
        assert invalid_voice.status_code == 422
        voice_pin_path = f"/api/v1/messages/{voice_message.json()['id']}/pin"
        assert (
            await client.put(voice_pin_path, headers=headers, json={"pinned": True})
        ).status_code == 200
        assert (
            await client.post(f"{base}/owner", headers=headers, json={"userId": peer_id})
        ).status_code == 200
        assert (
            await client.delete(f"{base}/members/{third_id}", headers=headers)
        ).status_code == 403
        assert (
            await client.delete(f"{base}/members/{third_id}", headers=outsider)
        ).status_code == 204
        for pin in (True, False):
            denied_pin = await client.put(voice_pin_path, headers=outsider, json={"pinned": pin})
            assert denied_pin.status_code == 404
        assert (
            await client.post(f"{base}/messages", headers=outsider, json={"body": "No membership"})
        ).status_code == 404


@pytest.mark.postgres
def test_messenger_http_contract() -> None:
    asyncio.run(exercise_http(database_url()))


async def exercise_concurrent_directs(url: str) -> None:
    engine = create_async_engine(url)
    try:
        await seed_demo_data(engine)
        async with engine.connect() as connection:
            first_row = await find_active_user_by_username(connection, "dilshod")
            second_row = await find_active_user_by_username(connection, "baxtiyor")
            assert first_row and second_row
            first = await load_authenticated_user(connection, first_row["id"])
            second = await load_authenticated_user(connection, second_row["id"])
            assert first and second

        async def open_direct(reverse: bool) -> str:
            assert first and second
            actor, colleague = (second, first) if reverse else (first, second)
            async with engine.begin() as connection:
                result = await service.create_chat(
                    connection, actor, CreateChatRequest(kind="direct", member_ids=[colleague.id])
                )
                return result.id

        results = await asyncio.gather(open_direct(False), open_direct(True))
        assert results[0] == results[1]
    finally:
        await engine.dispose()


@pytest.mark.postgres
def test_concurrent_direct_creation_reuses_the_same_pair() -> None:
    asyncio.run(exercise_concurrent_directs(database_url()))


async def exercise_object_chat_members(url: str) -> None:
    engine = create_async_engine(url)
    try:
        await seed_demo_data(engine)
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                actors = []
                for username in ("dilshod", "baxtiyor", "malika", "aziza"):
                    row = await find_active_user_by_username(connection, username)
                    assert row is not None
                    actor = await load_authenticated_user(connection, row["id"])
                    assert actor is not None
                    actors.append(replace(actor, role="employee", job_title=None))
                creator, assignee, guest = actors[0], actors[1], actors[3]
                admin = replace(actors[2], role="admin")
                task = await create_task(connection, creator, CreateTaskRequest(
                    title="Chat with a guest", assignee_id=str(assignee.id),
                ))
                assert task.chat_id is not None
                task_id, chat_id = UUID(task.id), UUID(task.chat_id)

                async def member_ids() -> set[UUID]:
                    return set((await connection.execute(select(chat_members.c.user_id).where(
                        chat_members.c.chat_id == chat_id,
                    ))).scalars())

                async def rename(title: str) -> None:
                    await update_task(connection, creator, task_id, UpdateTaskRequest(
                        title=title, assignee_id=str(assignee.id),
                    ))

                invite = AddChatMembersRequest(member_ids=[guest.id])
                own = await service.chat_summary(connection, creator, chat_id)
                assert own.can_add_members and not own.can_remove_members
                plain = await service.chat_summary(connection, assignee, chat_id)
                assert not plain.can_add_members and not plain.can_remove_members
                with pytest.raises(WorkspaceRepositoryError) as denied:
                    await service.add_chat_members(connection, assignee, chat_id, invite)
                assert denied.value.status_code == 403

                await service.add_chat_members(connection, creator, chat_id, invite)
                await rename("Renamed task")
                assert await member_ids() == {creator.id, assignee.id, guest.id}
                visible = await load_workspace(connection, guest)
                assert task.chat_id in {chat.id for chat in visible.chats}
                assert task.id not in {item.id for item in visible.tasks}
                with pytest.raises(WorkspaceRepositoryError):
                    await service.remove_chat_member(connection, creator, chat_id, guest.id)

                managed = await service.chat_summary(connection, admin, chat_id)
                assert managed.can_add_members and managed.can_remove_members
                for person in (guest, assignee, creator):
                    await service.remove_chat_member(connection, admin, chat_id, person.id)
                    with pytest.raises(WorkspaceRepositoryError) as hidden:
                        await service.chat_access(connection, person, chat_id)
                    assert hidden.value.status_code == 404
                await rename("Renamed again")
                assert await member_ids() == set()
                await service.send_chat_message(
                    connection, admin, chat_id, SendMessageRequest(body="Nobody is here"),
                )
                await service.add_chat_members(connection, admin, chat_id, invite)
                await service.add_chat_members(
                    connection, admin, chat_id, AddChatMembersRequest(member_ids=[creator.id]),
                )
                await rename("Final title")
                assert await member_ids() == {creator.id, guest.id}
                restored = await service.chat_summary(connection, creator, chat_id)
                assert restored.owner_id == str(creator.id) and restored.can_add_members
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


@pytest.mark.postgres
def test_object_chat_members_survive_edits_of_the_object() -> None:
    asyncio.run(exercise_object_chat_members(database_url()))
