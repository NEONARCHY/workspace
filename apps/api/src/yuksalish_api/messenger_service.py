from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import and_, delete, func, insert, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql.elements import ColumnElement

from .access_control import module_permissions_for_user
from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError
from .position_policy import is_executive_leader, is_task_chat_leader
from .tables import (
    audit_events,
    chat_dismissals,
    chat_members,
    chats,
    feed_posts,
    message_reactions,
    message_receipts,
    message_versions,
    messages,
    pin_dismissals,
    pinned_messages,
    project_hub_projects,
    trip_requests,
    users,
    workspace_notifications,
    workspace_projects,
)
from .workspace_schemas import (
    CHAT_MESSAGE_PREVIEW_LENGTH,
    AddChatMembersRequest,
    ChatMemberResponse,
    ChatMessageResponse,
    ChatPermissions,
    ChatSummaryResponse,
    CreateChatRequest,
    DeleteMessageRequest,
    EditMessageRequest,
    ForwardedContentResponse,
    MessageReactionRequest,
    MessageReactionResponse,
    MessageReadReceiptResponse,
    PinMessageRequest,
    SendMessageRequest,
    SetChatMemberRequest,
    TransferChatOwnerRequest,
    UpdateChatAvatarRequest,
    UpdateChatRequest,
    ZoomInvitationReplyRequest,
    ZoomInvitationResponse,
)
from .zoom_invitations import invitation_detail_map as invitation_detail_map
from .zoom_invitations import reply_to_zoom_invitation

Record = Mapping[Any, Any]


def message_visible_to_member(message: Record, member: Record) -> bool:
    cutoff = member.get("history_visible_from")
    target = message.get("system_target_user_id")
    return (cutoff is None or message["created_at"] >= cutoff) and (
        target is None or target == member["user_id"]
    )


def message_access_filter(member: Record, user_id: UUID) -> ColumnElement[bool]:
    target_filter = or_(
        messages.c.system_target_user_id.is_(None),
        messages.c.system_target_user_id == user_id,
    )
    cutoff = member.get("history_visible_from")
    return target_filter if cutoff is None else and_(
        target_filter, messages.c.created_at >= cutoff
    )
FULL_PERMISSIONS = ChatPermissions(
    send_messages=True,
    upload_files=True,
    invite_members=True,
    manage_members=True,
    edit_info=True,
    manage_messages=True,
)
CONTEXT_LEADERSHIP_PERMISSIONS = ChatPermissions(
    send_messages=True,
    upload_files=True,
    manage_messages=True,
)
OBJECT_CHAT_CONTEXTS = ("project", "project_hub", "trip", "task", "grant")
TASK_CHAT_READER_PERMISSIONS = ChatPermissions(send_messages=False, upload_files=False)
REACTION_EMOJIS = (
    "👍", "😄", "❤️", "🤝", "👏", "💔", "😔", "🔥", "👎", "🥳", "🤔", "🤯", "😱", "😡",
    "🎉", "🤩", "🤢", "💩", "🙏", "👌", "🐇", "🤡", "😭", "😌", "✅", "💯", "❗", "😂",
    "😮", "😢", "👀", "🥰", "😍", "😎", "💪", "🙌", "🚀", "😉", "😊", "🙂", "🙃", "😋",
    "😛", "😜", "🤪", "🧐", "🤓", "😇", "🤗", "🤭", "🤫", "🤥", "😐", "😑", "😶", "😏",
    "😒", "🙄", "😬", "🤐", "😪", "😴", "🤤", "😷", "🤒", "🤕", "🤑", "😈", "👿", "👻",
    "💀", "☠️", "👽", "🤖", "🎃", "😺", "😸", "😹", "😻", "😼", "😽", "🙀", "😿", "😾",
    "👋", "🤚", "🖐️", "✋", "🖖", "🤏", "✌️", "🤞", "🤟", "🤘", "🤙", "👈", "👉", "👆",
    "👇", "☝️", "✍️", "💅", "🤳", "💃", "🕺", "🎊", "🎈", "💡", "⭐", "🌟", "⚡", "💥",
    "💦", "🎯", "🏆", "🥇", "📌", "📎", "🧠", "💬",
)


def member_permissions(member: Record) -> ChatPermissions:
    if member["member_role"] == "owner":
        return FULL_PERMISSIONS
    return ChatPermissions.model_validate(member["permissions"] or {})


def can_manage_messages(kind: str, permissions: ChatPermissions) -> bool:
    return permissions.manage_messages or (kind == "direct" and permissions.send_messages)


def can_pin_messages(kind: str, permissions: ChatPermissions, *, is_member: bool) -> bool:
    return (is_member and kind != "direct") or can_manage_messages(kind, permissions)


def can_edit_chat_avatar(chat: Record, member: Record, user_id: UUID) -> bool:
    if chat["context_type"] in {"project", "project_hub", "trip"}:
        return bool(chat["created_by_user_id"] == user_id)
    return (
        chat["kind"] == "group" and chat["context_type"] is None
        and member_permissions(member).edit_info
    )


def is_workspace_admin(user: AuthenticatedUser) -> bool:
    return user.role in {"admin", "superadmin"}


def object_chat_rights(
    chat: Record, member: Record, user: AuthenticatedUser,
) -> tuple[bool, bool]:
    """May add, may remove people in the chat made for a task, project, trip or grant."""
    if chat["context_type"] not in OBJECT_CHAT_CONTEXTS:
        return False, False
    admin = is_workspace_admin(user)
    creator = chat["created_by_user_id"] == user.id or member["member_role"] == "owner"
    return admin or creator, admin


def leadership_chat_contexts(user: AuthenticatedUser) -> tuple[str, ...]:
    """Keep bootstrap visibility aligned with direct chat and attachment access."""
    if is_workspace_admin(user):
        return OBJECT_CHAT_CONTEXTS
    if is_executive_leader(user.job_title):
        return ("project", "project_hub", "trip", "task")
    return ("task",) if is_task_chat_leader(user.job_title) else ()


async def chat_access(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    *,
    lock: bool = False,
) -> tuple[Record, Record]:
    statement = select(chats).where(chats.c.id == chat_id, chats.c.deleted_at.is_(None))
    if lock:
        statement = statement.with_for_update()
    chat = (await connection.execute(statement)).mappings().first()
    member: Record | None = (
        (
            await connection.execute(
                select(chat_members).where(
                    chat_members.c.chat_id == chat_id,
                    chat_members.c.user_id == user.id,
                )
            )
        )
        .mappings()
        .first()
    )
    if (
        chat is not None
        and member is None
        and chat["context_type"] in leadership_chat_contexts(user)
    ):
        permissions = (
            CONTEXT_LEADERSHIP_PERMISSIONS
            if user.role in {"admin", "superadmin"} or is_executive_leader(user.job_title)
            else TASK_CHAT_READER_PERMISSIONS
        )
        member = cast(Record, {
            "chat_id": chat_id,
            "user_id": user.id,
            "member_role": "member",
            "permissions": permissions.model_dump(),
            "implicit_membership": True,
        })
    # Workspace-level admins are not implicitly members of a private conversation.
    left_context = (chat is not None and chat["context_type"] is not None
                    and await connection.scalar(
        select(chat_dismissals.c.chat_id).where(
            chat_dismissals.c.chat_id == chat_id, chat_dismissals.c.user_id == user.id,
        )
    ) is not None)
    if chat is None or member is None or left_context:
        raise WorkspaceRepositoryError(404, "Чат недоступен")
    # Someone added by hand reads this chat only, never the grant itself.
    if chat["context_type"] == "grant" and not member.get("added_manually"):
        from .grant_service import access_grant

        await access_grant(connection, user, chat["context_id"], participant_only=True)
    return chat, member


def require_group(chat: Record) -> None:
    if chat["kind"] != "group" or chat["context_type"] is not None:
        raise WorkspaceRepositoryError(
            403, "Состав этого служебного или личного чата не изменяется"
        )


async def context_chat_finished(connection: AsyncConnection, chat: Record,
                                *, lock: bool = False) -> bool:
    """Approval finished_at is NOT the trip's actual end date."""
    if chat["context_type"] == "grant":
        from .grant_tables import grant_requests

        query = select(grant_requests.c.status).where(grant_requests.c.id == chat["context_id"])
        return await connection.scalar(query.with_for_update() if lock else query) in {
            "completed", "launch_rejected",
        }
    if chat["context_type"] == "project":
        query = select(workspace_projects.c.status).where(
            workspace_projects.c.id == chat["context_id"],
        )
        return await connection.scalar(query.with_for_update() if lock else query) == "completed"
    if chat["context_type"] == "project_hub":
        query = select(project_hub_projects.c.lifecycle_status).where(
            project_hub_projects.c.id == chat["context_id"],
        )
        return await connection.scalar(query.with_for_update() if lock else query) == "completed"
    if chat["context_type"] == "trip":
        query = select(trip_requests).where(
            trip_requests.c.id == chat["context_id"],
        )
        result = await connection.execute(query.with_for_update() if lock else query)
        trip = result.mappings().first()
        return trip is not None and (trip["status"] in {"rejected", "annulled"} or (
            trip["status"] == "approved"
            and trip["end_date"] < datetime.now(ZoneInfo("Asia/Tashkent")).date()
        ))
    return False


async def can_leave_chat(connection: AsyncConnection, chat: Record, user_id: UUID) -> bool:
    membership = (await connection.execute(select(chat_members).where(
        chat_members.c.chat_id == chat["id"], chat_members.c.user_id == user_id,
    ))).mappings().first()
    if membership is None:
        return False
    if chat["context_type"] is not None:
        return await context_chat_finished(connection, chat)
    if chat["kind"] != "group":
        return False
    if membership["member_role"] != "owner":
        return True
    return await connection.scalar(select(chat_members.c.user_id).join(
        users, users.c.id == chat_members.c.user_id,
    ).where(chat_members.c.chat_id == chat["id"], chat_members.c.user_id != user_id,
            users.c.status == "active").limit(1)) is not None


async def dismiss_direct_chat(connection: AsyncConnection, user: AuthenticatedUser,
                              chat_id: UUID) -> None:
    chat, _ = await chat_access(connection, user, chat_id, lock=True)
    if chat["kind"] != "direct" or chat["context_type"] is not None:
        raise WorkspaceRepositoryError(409, "Можно скрыть только личный диалог")
    await connection.execute(pg_insert(chat_dismissals).values(
        chat_id=chat_id, user_id=user.id, dismissed_at=datetime.now(UTC),
    ).on_conflict_do_nothing())
    await audit(connection, user, "chat.dismissed", chat_id, {})


async def audit(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    action: str,
    target_id: UUID,
    details: dict[str, Any],
    *,
    target_type: str = "chat",
) -> None:
    await connection.execute(
        insert(audit_events).values(
            id=uuid4(),
            actor_user_id=user.id,
            action=action,
            target_type=target_type,
            target_id=target_id,
            details=details,
            created_at=datetime.now(UTC),
        )
    )


async def active_people(connection: AsyncConnection, member_ids: set[UUID]) -> None:
    found = set(
        (
            await connection.execute(
                select(users.c.id).where(
                    users.c.id.in_(member_ids),
                    users.c.status == "active",
                )
            )
        )
        .scalars()
        .all()
    )
    if found != member_ids:
        raise WorkspaceRepositoryError(422, "Можно выбрать только активных сотрудников Workspace")


async def chat_summary(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
) -> ChatSummaryResponse:
    chat, membership = await chat_access(connection, user, chat_id)
    members = (
        (
            await connection.execute(
                select(chat_members)
                .where(
                    chat_members.c.chat_id == chat_id,
                )
                .order_by(chat_members.c.joined_at, chat_members.c.user_id)
            )
        )
        .mappings()
        .all()
    )
    title = chat["title"] or "Чат"
    if chat["kind"] == "direct" and len(members) == 2:
        peer = next(item for item in members if item["user_id"] != user.id)
        title = (
            await connection.scalar(select(users.c.full_name).where(users.c.id == peer["user_id"]))
            or "Сотрудник"
        )
    latest = (
        (
            await connection.execute(
                select(
                    messages.c.created_at,
                    messages.c.zoom_meeting_id,
                    func.left(messages.c.body, CHAT_MESSAGE_PREVIEW_LENGTH).label("body"),
                )
                .where(
                    messages.c.chat_id == chat_id,
                    messages.c.deleted_at.is_(None),
                    message_access_filter(membership, user.id),
                )
                .order_by(messages.c.created_at.desc(), messages.c.id.desc())
                .limit(1)
            )
        )
        .mappings()
        .first()
    )
    unread_messages = (
        select(messages.c.id)
        .select_from(
            message_receipts.join(messages, messages.c.id == message_receipts.c.message_id)
        )
        .where(
            messages.c.chat_id == chat_id,
            messages.c.deleted_at.is_(None),
            message_access_filter(membership, user.id),
            message_receipts.c.user_id == user.id,
            message_receipts.c.read_at.is_(None),
        )
    )
    unread, first_unread = (await connection.execute(select(
        unread_messages.with_only_columns(func.count()).scalar_subquery(),
        unread_messages.order_by(messages.c.created_at, messages.c.id).limit(1).scalar_subquery(),
    ))).one()
    preview = (
        "Сообщений пока нет"
        if latest is None
        else "Приглашение на Zoom" if latest.get("zoom_meeting_id")
        else latest["body"]
    )
    can_add, can_remove = object_chat_rights(chat, membership, user)
    return ChatSummaryResponse(
        id=str(chat_id),
        title=title,
        description=chat["description"] or "",
        avatar_icon_key=chat["avatar_icon_key"],
        can_edit_avatar=can_edit_chat_avatar(chat, membership, user.id),
        kind=chat["kind"],
        context_type=chat["context_type"],
        context_id=str(chat["context_id"]) if chat["context_id"] else None,
        owner_id=next((str(m["user_id"]) for m in members if m["member_role"] == "owner"), None),
        can_leave=await can_leave_chat(connection, chat, user.id),
        can_add_members=can_add,
        can_remove_members=can_remove,
        can_delete=(
            chat["context_type"] is None
            and chat["kind"] in {"direct", "group"}
            and (chat["created_by_user_id"] == user.id if chat["kind"] == "group" else (
                any(m["user_id"] == user.id for m in members)
            ))
        ),
        members=[
            ChatMemberResponse(
                user_id=str(item["user_id"]),
                role=item["member_role"],
                permissions=member_permissions(item),
            )
            for item in members
        ],
        permissions=member_permissions(membership),
        preview=preview,
        unread=int(unread or 0),
        first_unread_message_id=str(first_unread) if first_unread is not None else None,
        time=chat["updated_at"].astimezone(ZoneInfo("Asia/Tashkent")).strftime("%d.%m %H:%M"),
        last_message_at=latest["created_at"] if latest is not None else None,
    )


async def create_chat(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    payload: CreateChatRequest,
) -> ChatSummaryResponse:
    ids = set(payload.member_ids) | {user.id}
    if len(ids) < 2:
        raise WorkspaceRepositoryError(422, "Выберите хотя бы одного другого сотрудника")
    await active_people(connection, ids)
    direct_key = ":".join(sorted(str(item) for item in ids)) if payload.kind == "direct" else None
    if direct_key:
        # Serialize the same pair even when reusing a pre-migration direct conversation.
        await connection.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:pair, 0))"), {"pair": direct_key}
        )
        existing = await connection.scalar(
            select(chats.c.id).where(
                chats.c.direct_key == direct_key,
                chats.c.deleted_at.is_(None),
            )
        )
        if existing is None:
            candidates = (
                (
                    await connection.execute(
                        select(chats.c.id).where(
                            chats.c.kind == "direct",
                            chats.c.direct_key.is_(None),
                            chats.c.deleted_at.is_(None),
                            chats.c.id.in_(
                                select(chat_members.c.chat_id).where(
                                    chat_members.c.user_id == user.id
                                )
                            ),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for candidate in candidates:
                candidate_ids = set(
                    (
                        await connection.execute(
                            select(chat_members.c.user_id).where(
                                chat_members.c.chat_id == candidate,
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                if candidate_ids == ids:
                    existing = candidate
                    await connection.execute(
                        update(chats)
                        .where(chats.c.id == candidate)
                        .values(
                            direct_key=direct_key,
                        )
                    )
                    break
        if existing is not None:
            await connection.execute(delete(chat_dismissals).where(
                chat_dismissals.c.chat_id == existing, chat_dismissals.c.user_id == user.id,
            ))
            return await chat_summary(connection, user, existing)
    now, chat_id = datetime.now(UTC), uuid4()
    await connection.execute(
        insert(chats).values(
            id=chat_id,
            kind=payload.kind,
            title=payload.title or None,
            description=payload.description,
            avatar_icon_key=payload.avatar_icon_key,
            direct_key=direct_key,
            created_by_user_id=user.id,
            created_at=now,
            updated_at=now,
        )
    )
    await connection.execute(
        insert(chat_members),
        [
            {
                "chat_id": chat_id,
                "user_id": person_id,
                "member_role": "owner"
                if person_id == user.id and payload.kind == "group"
                else "member",
                "permissions": ChatPermissions().model_dump(),
                "joined_at": now,
                "muted_until": None,
            }
            for person_id in sorted(ids)
        ],
    )
    await audit(connection, user, "chat.created", chat_id, {"kind": payload.kind})
    return await chat_summary(connection, user, chat_id)


async def update_chat(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    payload: UpdateChatRequest,
) -> ChatSummaryResponse:
    chat, member = await chat_access(connection, user, chat_id, lock=True)
    require_group(chat)
    if not member_permissions(member).edit_info:
        raise WorkspaceRepositoryError(403, "Нет права изменять описание группы")
    await connection.execute(
        update(chats)
        .where(chats.c.id == chat_id)
        .values(
            title=payload.title,
            description=payload.description,
            updated_at=datetime.now(UTC),
        )
    )
    await audit(connection, user, "chat.updated", chat_id, payload.model_dump())
    return await chat_summary(connection, user, chat_id)


async def update_chat_avatar(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    payload: UpdateChatAvatarRequest,
) -> ChatSummaryResponse:
    chat, member = await chat_access(connection, user, chat_id, lock=True)
    if not can_edit_chat_avatar(chat, member, user.id):
        raise WorkspaceRepositoryError(403, "Нет права изменять иконку этого чата")
    await connection.execute(update(chats).where(chats.c.id == chat_id).values(
        avatar_icon_key=payload.avatar_icon_key, updated_at=datetime.now(UTC),
    ))
    await audit(connection, user, "chat.avatar_updated", chat_id, payload.model_dump())
    return await chat_summary(connection, user, chat_id)


async def delete_chat(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
) -> None:
    chat, member = await chat_access(connection, user, chat_id, lock=True)
    if chat["context_type"] is not None or chat["kind"] not in {"direct", "group"}:
        raise WorkspaceRepositoryError(409, "Служебный чат нельзя удалить")
    is_creator = chat["created_by_user_id"] == user.id
    if not (is_creator if chat["kind"] == "group" else member["user_id"] == user.id):
        raise WorkspaceRepositoryError(
            403, "Удалить группу может только её создатель" if chat["kind"] == "group"
            else "Удаление личного чата доступно только участникам диалога"
        )
    now = datetime.now(UTC)
    await connection.execute(
        update(chats)
        .where(chats.c.id == chat_id, chats.c.deleted_at.is_(None))
        .values(
            deleted_at=now,
            deleted_by_user_id=user.id,
            direct_key=None,
            updated_at=now,
        )
    )
    await audit(connection, user, "chat.deleted", chat_id, {"kind": chat["kind"]})


async def add_chat_members(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    payload: AddChatMembersRequest,
) -> ChatSummaryResponse:
    chat, member = await chat_access(connection, user, chat_id, lock=True)
    managed = chat["context_type"] in OBJECT_CHAT_CONTEXTS
    if not managed:
        require_group(chat)
    if not (
        object_chat_rights(chat, member, user)[0] if managed
        else member_permissions(member).invite_members
    ):
        raise WorkspaceRepositoryError(403, "Нет права добавлять участников")
    ids = set(payload.member_ids)
    await active_people(connection, ids)
    joined_at = datetime.now(UTC)
    if managed:
        # An invitation outweighs an earlier exit or removal from this chat.
        await connection.execute(delete(chat_dismissals).where(
            chat_dismissals.c.chat_id == chat_id, chat_dismissals.c.user_id.in_(ids),
        ))
    await connection.execute(
        pg_insert(chat_members)
        .values(
            [
                {
                    "chat_id": chat_id,
                    "user_id": person_id,
                    "member_role": "member",
                    "permissions": ChatPermissions().model_dump(),
                    "joined_at": joined_at,
                    "added_manually": managed,
                    "history_visible_from": None if payload.show_history else joined_at,
                }
                for person_id in sorted(ids)
            ]
        )
        .on_conflict_do_nothing()
    )
    await audit(
        connection, user, "chat.members_added", chat_id,
        {"user_ids": sorted(map(str, ids)), "show_history": payload.show_history},
    )
    return await chat_summary(connection, user, chat_id)


async def set_chat_member(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    member_id: UUID,
    payload: SetChatMemberRequest,
) -> ChatSummaryResponse:
    chat, actor = await chat_access(connection, user, chat_id, lock=True)
    require_group(chat)
    if actor["member_role"] != "owner" or member_id == user.id:
        raise WorkspaceRepositoryError(
            403, "Только владелец назначает роли и права других участников"
        )
    target = await connection.scalar(
        select(chat_members.c.user_id).where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id == member_id,
        )
    )
    if target is None:
        raise WorkspaceRepositoryError(404, "Участник не найден")
    await connection.execute(
        update(chat_members)
        .where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id == member_id,
        )
        .values(member_role=payload.role, permissions=payload.permissions.model_dump())
    )
    await audit(
        connection,
        user,
        "chat.member_permissions",
        chat_id,
        {
            "user_id": str(member_id),
            **payload.model_dump(),
        },
    )
    return await chat_summary(connection, user, chat_id)


async def remove_chat_member(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    member_id: UUID,
) -> None:
    # Match object edits' lock order (object, then chat), including reopening a
    # completed project concurrently with a queued leave.
    preview, viewer = await chat_access(connection, user, chat_id)
    removed_by_admin = (
        member_id != user.id and object_chat_rights(preview, viewer, user)[1]
    )
    if preview["context_type"] is not None and not removed_by_admin and (
        member_id != user.id or not await context_chat_finished(connection, preview, lock=True)
    ):
        raise WorkspaceRepositoryError(
            409, "Выйти можно только после завершения проекта или поездки",
        )
    chat, actor = await chat_access(connection, user, chat_id, lock=True)
    managed = chat["context_type"] is not None
    if managed:
        if not removed_by_admin and not await can_leave_chat(connection, chat, user.id):
            raise WorkspaceRepositoryError(409, "Выход из этого чата недоступен")
        # Keeps the next edit of the object from bringing this person back.
        await connection.execute(pg_insert(chat_dismissals).values(
            chat_id=chat_id, user_id=member_id, dismissed_at=datetime.now(UTC),
        ).on_conflict_do_nothing())
    else:
        require_group(chat)
    target = (
        (
            await connection.execute(
                select(chat_members).where(
                    chat_members.c.chat_id == chat_id,
                    chat_members.c.user_id == member_id,
                )
            )
        )
        .mappings()
        .first()
    )
    if target is None:
        raise WorkspaceRepositoryError(404, "Участник не найден")
    next_owner_id: UUID | None = None
    if target["member_role"] == "owner" and not managed:
        if member_id != user.id:
            raise WorkspaceRepositoryError(403, "Нельзя исключить владельца группы")
        next_owner_id = await connection.scalar(
            select(chat_members.c.user_id)
            .join(users, users.c.id == chat_members.c.user_id)
            .where(
                chat_members.c.chat_id == chat_id,
                chat_members.c.user_id != user.id,
                users.c.status == "active",
            )
            .order_by(chat_members.c.joined_at, chat_members.c.user_id)
            .limit(1)
        )
        if next_owner_id is None:
            raise WorkspaceRepositoryError(409, "Нет участников для передачи владения")
    if member_id != user.id and not removed_by_admin and (
        not member_permissions(actor).manage_members
        or (target["member_role"] == "moderator" and actor["member_role"] != "owner")
    ):
        raise WorkspaceRepositoryError(403, "Нет права исключить этого участника")
    await connection.execute(
        delete(chat_members).where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id == member_id,
        )
    )
    if next_owner_id is not None:
        await connection.execute(
            update(chat_members)
            .where(chat_members.c.chat_id == chat_id, chat_members.c.user_id == next_owner_id)
            .values(member_role="owner", permissions=FULL_PERMISSIONS.model_dump())
        )
    await connection.execute(
        delete(message_receipts).where(
            message_receipts.c.user_id == member_id,
            message_receipts.c.message_id.in_(
                select(messages.c.id).where(messages.c.chat_id == chat_id)
            ),
        )
    )
    await connection.execute(
        update(workspace_notifications)
        .where(
            workspace_notifications.c.user_id == member_id,
            workspace_notifications.c.section == "messenger",
            workspace_notifications.c.entity_id == chat_id,
        )
        .values(read_at=datetime.now(UTC), resolved_at=datetime.now(UTC))
    )
    leaver_name = await connection.scalar(
        select(users.c.full_name).where(users.c.id == member_id)
    ) or "Сотрудник"
    system_events: list[tuple[str, str, UUID | None]] = [
        ("member_left", f"{leaver_name} больше не в группе", None)
    ]
    if next_owner_id is not None:
        system_events.append((
            "ownership_transferred",
            "Вам автоматически передалось право управления данной группой",
            next_owner_id,
        ))
    recipients = list((await connection.execute(
        select(chat_members.c.user_id)
        .join(users, users.c.id == chat_members.c.user_id)
        .where(chat_members.c.chat_id == chat_id, users.c.status == "active")
    )).scalars().all())
    for kind, body, target_user_id in system_events:
        event_id, occurred_at = uuid4(), datetime.now(UTC)
        await connection.execute(insert(messages).values(
            id=event_id,
            chat_id=chat_id,
            author_user_id=member_id,
            body=body,
            reply_to_message_id=None,
            mention_user_ids=[],
            created_at=occurred_at,
            edited_at=None,
            deleted_at=None,
            revision=1,
            system_kind=kind,
            system_target_user_id=target_user_id,
        ))
        await connection.execute(insert(message_versions).values(
            message_id=event_id,
            body=body,
            mention_user_ids=[],
            actor_user_id=user.id,
            change_reason="system",
            created_at=occurred_at,
        ))
        receipts = [
            {
                "message_id": event_id,
                "user_id": recipient,
                "delivered_at": occurred_at,
                "read_at": occurred_at if recipient == user.id else None,
            }
            for recipient in recipients
            if target_user_id is None or recipient == target_user_id
        ]
        # An admin may remove the last person from the chat of a task or project.
        if receipts:
            await connection.execute(insert(message_receipts), receipts)
    await connection.execute(
        update(chats).where(chats.c.id == chat_id).values(updated_at=datetime.now(UTC))
    )
    await audit(connection, user, "chat.member_removed", chat_id, {
        "user_id": str(member_id),
        "new_owner_id": str(next_owner_id) if next_owner_id else None,
    })


async def transfer_chat_owner(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    payload: TransferChatOwnerRequest,
) -> ChatSummaryResponse:
    chat, actor = await chat_access(connection, user, chat_id, lock=True)
    require_group(chat)
    if actor["member_role"] != "owner" or payload.user_id == user.id:
        raise WorkspaceRepositoryError(403, "Владение передаёт только текущий владелец")
    await active_people(connection, {payload.user_id})
    target = await connection.scalar(
        select(chat_members.c.user_id).where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id == payload.user_id,
        )
    )
    if target is None:
        raise WorkspaceRepositoryError(422, "Сначала добавьте нового владельца в группу")
    await connection.execute(
        update(chat_members)
        .where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id == user.id,
        )
        .values(member_role="moderator", permissions=FULL_PERMISSIONS.model_dump())
    )
    await connection.execute(
        update(chat_members)
        .where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id == payload.user_id,
        )
        .values(member_role="owner", permissions=FULL_PERMISSIONS.model_dump())
    )
    await audit(
        connection, user, "chat.owner_transferred", chat_id, {"user_id": str(payload.user_id)}
    )
    return await chat_summary(connection, user, chat_id)


async def message_detail_maps(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    message_ids: list[UUID],
) -> tuple[dict[UUID, list[MessageReactionResponse]], dict[UUID, Record]]:
    if not message_ids:
        return {}, {}
    reaction_rows = (
        (
            await connection.execute(
                select(message_reactions)
                .where(message_reactions.c.message_id.in_(message_ids))
                .order_by(
                    message_reactions.c.message_id,
                    message_reactions.c.created_at,
                    message_reactions.c.user_id,
                )
            )
        )
        .mappings()
        .all()
    )
    grouped: dict[UUID, dict[str, list[UUID]]] = {}
    for reaction in reaction_rows:
        grouped.setdefault(reaction["message_id"], {}).setdefault(
            reaction["emoji"], []
        ).append(reaction["user_id"])
    reactions = {
        message_id: [
            MessageReactionResponse(
                emoji=emoji,
                count=len(users_for_emoji),
                reacted_by_current_user=user.id in users_for_emoji,
                reactor_user_ids=[str(user_id) for user_id in users_for_emoji],
            )
            for emoji in REACTION_EMOJIS
            if (users_for_emoji := values.get(emoji))
        ]
        for message_id, values in grouped.items()
    }
    pin_rows = (
        (
            await connection.execute(
                select(pinned_messages, pin_dismissals.c.pinned_at.label("dismissed_pin_at"),
                       users.c.job_title.label("pinner_title"))
                .join(users, users.c.id == pinned_messages.c.pinned_by_user_id)
                .outerjoin(pin_dismissals, and_(
                    pin_dismissals.c.message_id == pinned_messages.c.message_id,
                    pin_dismissals.c.user_id == user.id,
                )).where(pinned_messages.c.message_id.in_(message_ids))
            )
        )
        .mappings()
        .all()
    )
    return reactions, {row["message_id"]: {
        **row, "protected": bool(row["protected"]) or is_executive_leader(row["pinner_title"]),
    } for row in pin_rows}


async def reply_quote_map(
    connection: AsyncConnection, user: AuthenticatedUser, rows: Sequence[Record],
) -> dict[UUID, Any]:
    """Do not leak an older message through a reply after restricted-history join."""
    parent_ids = {row["reply_to_message_id"] for row in rows if row.get("reply_quote")}
    if not parent_ids:
        return {}
    visible = set((await connection.execute(
        select(messages.c.id).join(chat_members, and_(
            chat_members.c.chat_id == messages.c.chat_id, chat_members.c.user_id == user.id,
        )).where(messages.c.id.in_(parent_ids), messages.c.deleted_at.is_(None),
                 or_(chat_members.c.history_visible_from.is_(None),
                     messages.c.created_at >= chat_members.c.history_visible_from),
                 or_(messages.c.system_target_user_id.is_(None),
                     messages.c.system_target_user_id == user.id))
    )).scalars())
    return {row["id"]: row["reply_quote"] for row in rows
            if row.get("reply_quote") and row["reply_to_message_id"] in visible}


async def forward_detail_map(
    connection: AsyncConnection, user: AuthenticatedUser, rows: Sequence[Record],
) -> dict[UUID, ForwardedContentResponse]:
    forwarded = {row["id"]: row["forwarded"] for row in rows if row.get("forwarded")}
    feed_ids = {UUID(value["post_id"]) for value in forwarded.values() if value["kind"] == "feed"}
    available: set[UUID] = set()
    if feed_ids and (await module_permissions_for_user(connection, user))["feed"]["view"]:
        available = set((await connection.execute(select(feed_posts.c.id).where(
            feed_posts.c.id.in_(feed_ids),
            feed_posts.c.deleted_at.is_(None),
        ))).scalars())
    result: dict[UUID, ForwardedContentResponse] = {}
    for message_id, value in forwarded.items():
        content = ForwardedContentResponse.model_validate(value)
        if content.kind == "feed" and UUID(value["post_id"]) not in available:
            content = content.model_copy(update={
                "available": False, "title": None, "author_id": None,
                "author_name": "Объявление недоступно",
            })
        result[message_id] = content
    return result


async def load_message_readers(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    message_id: UUID,
) -> list[MessageReadReceiptResponse]:
    _, member = await chat_access(connection, user, chat_id)
    created_at = await connection.scalar(select(messages.c.created_at).where(
        messages.c.id == message_id,
        messages.c.chat_id == chat_id,
        messages.c.author_user_id == user.id,
        messages.c.deleted_at.is_(None),
        messages.c.system_kind.is_(None),
        message_access_filter(member, user.id),
    ))
    if created_at is None or member.get("implicit_membership"):
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")

    rows = (await connection.execute(
        select(message_receipts.c.user_id, users.c.full_name, message_receipts.c.read_at)
        .join(users, users.c.id == message_receipts.c.user_id)
        .join(chat_members, and_(
            chat_members.c.user_id == message_receipts.c.user_id,
            chat_members.c.chat_id == chat_id,
        ))
        .where(
            message_receipts.c.message_id == message_id,
            message_receipts.c.user_id != user.id,
            message_receipts.c.read_at.is_not(None),
            or_(chat_members.c.history_visible_from.is_(None),
                chat_members.c.history_visible_from <= created_at),
        )
        .order_by(message_receipts.c.read_at.desc(), message_receipts.c.user_id)
    )).all()
    return [
        MessageReadReceiptResponse(
            user_id=str(row.user_id), name=row.full_name, read_at=row.read_at,
        )
        for row in rows
    ]


async def read_message_ids(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    message_ids: list[UUID],
) -> set[UUID]:
    """Only an author's own messages reveal whether another recipient has read them."""
    if not message_ids:
        return set()
    return set(
        (
            await connection.execute(
                select(message_receipts.c.message_id)
                .join(messages, messages.c.id == message_receipts.c.message_id)
                .where(
                    message_receipts.c.message_id.in_(message_ids),
                    messages.c.author_user_id == user.id,
                    message_receipts.c.user_id != user.id,
                    message_receipts.c.read_at.is_not(None),
                )
                .distinct()
            )
        ).scalars().all()
    )


def message_response(
    row: Record,
    user: AuthenticatedUser,
    *,
    can_send: bool = True,
    can_pin: bool = False,
    can_delete_others: bool = False,
    reactions: list[MessageReactionResponse] | None = None,
    pin: Record | None = None,
    forwarded: ForwardedContentResponse | None = None,
    read_by_recipient: bool = False,
    zoom_invitation: ZoomInvitationResponse | None = None,
    reply_quote: Any = None,
) -> ChatMessageResponse:
    own = row["author_user_id"] == user.id
    deleted = row["deleted_at"] is not None
    protected = bool(pin and pin.get("protected"))
    redacted = deleted or bool(forwarded and not forwarded.available)
    return ChatMessageResponse(
        entities=[] if redacted else (row.get("entities") or []),
        reply_quote=None if deleted else reply_quote,
        pin_protected=protected,
        pin_hidden_for_me=pin_hidden_for_user(pin),
        can_unpin_for_self=bool(pin) and not deleted and not protected,
        can_unpin_for_all=bool(pin) and not deleted and not protected and can_pin,
        id=str(row["id"]),
        chat_id=str(row["chat_id"]),
        author_id=str(row["author_user_id"]),
        body=(
            "" if deleted else "Приглашение недоступно"
            if zoom_invitation and not zoom_invitation.available else "Объявление недоступно"
            if forwarded and not forwarded.available else row["body"]
        ),
        forwarded=None if deleted else forwarded,
        zoom_invitation=None if deleted else zoom_invitation,
        system_kind=row["system_kind"],
        own=own,
        read_by_recipient=own and read_by_recipient,
        time=row["created_at"].astimezone(ZoneInfo("Asia/Tashkent")).strftime("%H:%M"),
        created_at=row["created_at"],
        edited_at=row["edited_at"],
        deleted_at=row["deleted_at"],
        reply_to_message_id=str(row["reply_to_message_id"]) if row["reply_to_message_id"] else None,
        mention_user_ids=[] if deleted else (row["mention_user_ids"] or []),
        revision=row["revision"],
        can_edit=own
        and not deleted
        and row["system_kind"] is None
        and not row.get("forwarded")
        and not row.get("zoom_meeting_id")
        and can_send
        and datetime.now(UTC) < row["created_at"] + timedelta(hours=24),
        can_delete=not protected and not deleted and row["system_kind"] is None and (
            own or user.role in {"admin", "superadmin"} or can_delete_others
        ),
        reactions=[] if deleted else (reactions or []),
        is_pinned=not deleted and pin is not None,
        pinned_at=None if deleted or pin is None else pin["pinned_at"],
        pinned_by_user_id=(
            None if deleted or pin is None else str(pin["pinned_by_user_id"])
        ),
        can_pin=not deleted and row["system_kind"] is None and can_pin,
    )


def pin_hidden_for_user(pin: Record | None) -> bool:
    return bool(
        pin and pin["pinned_at"] is not None
        and not (pin.get("protected") or is_executive_leader(pin.get("pinner_title")))
        and pin.get("dismissed_pin_at") == pin["pinned_at"]
    )


async def messages_with_details(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    rows: Sequence[Record],
    chat: Record,
    member: Record,
) -> list[ChatMessageResponse]:
    message_ids = [row["id"] for row in rows]
    reactions, pins = await message_detail_maps(connection, user, message_ids)
    forwards = await forward_detail_map(connection, user, rows)
    read_ids = await read_message_ids(connection, user, message_ids)
    invitations = await invitation_detail_map(connection, user, rows)
    quotes = await reply_quote_map(connection, user, rows)
    permissions = member_permissions(member)
    can_pin = can_pin_messages(
        chat["kind"], permissions, is_member=not member.get("implicit_membership", False)
    )
    can_delete_others = can_manage_messages(chat["kind"], permissions)
    return [message_response(
        row,
        user,
        can_send=permissions.send_messages,
        can_pin=can_pin,
        can_delete_others=can_delete_others,
        reactions=reactions.get(row["id"]),
        pin=pins.get(row["id"]),
        forwarded=forwards.get(row["id"]),
        read_by_recipient=row["id"] in read_ids,
        zoom_invitation=invitations.get(row["id"]),
        reply_quote=quotes.get(row["id"]),
    ) for row in rows]


async def message_with_details(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    row: Record,
    chat: Record,
    member: Record,
) -> ChatMessageResponse:
    if not message_visible_to_member(row, member):
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    return (await messages_with_details(connection, user, [row], chat, member))[0]


async def respond_zoom_invitation(
    connection: AsyncConnection, user: AuthenticatedUser, message_id: UUID,
    payload: ZoomInvitationReplyRequest,
) -> ChatMessageResponse:
    row = (await connection.execute(select(messages).where(
        messages.c.id == message_id, messages.c.deleted_at.is_(None),
    ))).mappings().first()
    if row is None or not row["zoom_meeting_id"]:
        raise WorkspaceRepositoryError(404, "Приглашение недоступно")
    chat, member = await chat_access(connection, user, row["chat_id"])
    if not message_visible_to_member(row, member):
        raise WorkspaceRepositoryError(404, "Приглашение недоступно")
    await reply_to_zoom_invitation(connection, user, row["zoom_meeting_id"], payload.response)
    return await message_with_details(connection, user, row, chat, member)


async def validate_mentions(
    connection: AsyncConnection,
    chat_id: UUID,
    ids: list[UUID],
) -> list[str]:
    unique = set(ids)
    member_ids = set(
        (
            await connection.execute(
                select(chat_members.c.user_id)
                .join(
                    users,
                    users.c.id == chat_members.c.user_id,
                )
                .where(chat_members.c.chat_id == chat_id, users.c.status == "active")
            )
        )
        .scalars()
        .all()
    )
    if not unique.issubset(member_ids):
        raise WorkspaceRepositoryError(422, "Упоминать можно только участников этого чата")
    return sorted(map(str, unique))


async def notify_message(
    connection: AsyncConnection,
    chat: Record,
    author: AuthenticatedUser,
    row: Record,
    recipients: list[UUID],
    *,
    edited_mention: bool = False,
) -> None:
    recipients = [recipient for recipient in recipients if recipient != author.id]
    if not recipients:
        return
    author_name = await connection.scalar(select(users.c.full_name).where(users.c.id == author.id))
    key = f"mention:{row['id']}:{row['revision']}" if edited_mention else f"message:{row['id']}"
    body = (
        f"{author_name}: Приглашение на Zoom"
        if row.get("zoom_meeting_id")
        else f"{author_name}: {row['body']}"
    )[:4000]
    occurred_at = datetime.now(UTC)
    notifications = []
    for recipient in recipients:
        mentioned = str(recipient) in row["mention_user_ids"]
        notice = "Упоминание в чате" if mentioned else "Новое сообщение"
        notifications.append({
            "id": uuid4(),
            "user_id": recipient,
            "event_key": key,
            "kind": "message",
            "priority": "attention" if mentioned else "normal",
            "title": f"{notice} · {chat['title'] or author_name}"[:240],
            "body": body,
            "section": "messenger",
            "entity_id": chat["id"],
            "requires_action": False,
            "is_reminder": False,
            "occurred_at": occurred_at,
        })
    await connection.execute(
        pg_insert(workspace_notifications).on_conflict_do_nothing(), notifications
    )


async def send_chat_message(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    chat_id: UUID,
    payload: SendMessageRequest,
    *,
    message_id: UUID | None = None,
    forwarded: dict[str, Any] | None = None,
    zoom_meeting_id: UUID | None = None,
) -> ChatMessageResponse:
    chat, member = await chat_access(connection, user, chat_id, lock=True)
    if not member_permissions(member).send_messages:
        raise WorkspaceRepositoryError(403, "Доступно только чтение сообщений")
    mentions = await validate_mentions(connection, chat_id, payload.mention_user_ids)
    if payload.reply_to_message_id is not None:
        parent = (await connection.execute(
            select(messages.c.id, messages.c.body, messages.c.forwarded).where(
                messages.c.id == payload.reply_to_message_id,
                messages.c.chat_id == chat_id,
                messages.c.deleted_at.is_(None),
                messages.c.system_kind.is_(None),
                message_access_filter(member, user.id),
            )
        )).mappings().first()
        if parent is None:
            raise WorkspaceRepositoryError(422, "Сообщение для ответа недоступно в этом чате")
        if payload.reply_quote:
            quote = payload.reply_quote
            encoded = parent["body"].encode("utf-16-le")
            start = quote.offset * 2
            end = start + len(quote.text.encode("utf-16-le"))
            if (parent["forwarded"] and parent["forwarded"].get("kind") == "feed") or (
                encoded[start:end] != quote.text.encode("utf-16-le")
            ):
                raise WorkspaceRepositoryError(422, "Выделенная цитата не соответствует сообщению")
    now = datetime.now(UTC)
    row = (
        (
            await connection.execute(
                insert(messages)
                .values(
                    id=message_id or uuid4(),
                    chat_id=chat_id,
                    author_user_id=user.id,
                    body=payload.body,
                    entities=[item.model_dump(exclude_none=True) for item in payload.entities],
                    reply_quote=payload.reply_quote.model_dump() if payload.reply_quote else None,
                    forwarded=forwarded,
                    zoom_meeting_id=zoom_meeting_id,
                    reply_to_message_id=payload.reply_to_message_id,
                    mention_user_ids=mentions,
                    created_at=now,
                    edited_at=None,
                    deleted_at=None,
                    revision=1,
                )
                .returning(messages)
            )
        )
        .mappings()
        .one()
    )
    await connection.execute(
        insert(message_versions).values(
            message_id=row["id"],
            body=payload.body,
            entities=[item.model_dump(exclude_none=True) for item in payload.entities],
            mention_user_ids=mentions,
            actor_user_id=user.id,
            change_reason="initial",
            created_at=now,
        )
    )
    recipients = list(
        (
            await connection.execute(
                select(chat_members.c.user_id)
                .join(
                    users,
                    users.c.id == chat_members.c.user_id,
                )
                .where(chat_members.c.chat_id == chat_id, users.c.status == "active")
            )
        )
        .scalars()
        .all()
    )
    if recipients:
        await connection.execute(
            insert(message_receipts),
            [
                {
                    "message_id": row["id"],
                    "user_id": recipient,
                    "delivered_at": now,
                    "read_at": now if recipient == user.id else None,
                }
                for recipient in recipients
            ],
        )
    await connection.execute(update(chats).where(chats.c.id == chat_id).values(updated_at=now))
    if chat["kind"] == "direct" and chat["context_type"] is None:
        await connection.execute(delete(chat_dismissals).where(
            chat_dismissals.c.chat_id == chat_id,
        ))
    await notify_message(connection, chat, user, row, recipients)
    return await message_with_details(connection, user, row, chat, member)


async def toggle_message_reaction(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    message_id: UUID,
    payload: MessageReactionRequest,
) -> ChatMessageResponse:
    if payload.emoji not in REACTION_EMOJIS:
        raise WorkspaceRepositoryError(422, "Unsupported reaction")
    row = (
        (await connection.execute(select(messages).where(messages.c.id == message_id)))
        .mappings()
        .first()
    )
    if row is None or row["deleted_at"] is not None or row["system_kind"] is not None:
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    chat, member = await chat_access(connection, user, row["chat_id"], lock=True)
    if not message_visible_to_member(row, member):
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    if not member_permissions(member).send_messages:
        raise WorkspaceRepositoryError(403, "Доступно только чтение сообщений")
    existing = await connection.scalar(
        select(message_reactions.c.message_id).where(
            message_reactions.c.message_id == message_id,
            message_reactions.c.user_id == user.id,
            message_reactions.c.emoji == payload.emoji,
        )
    )
    if existing is None:
        await connection.execute(
            insert(message_reactions).values(
                message_id=message_id,
                user_id=user.id,
                emoji=payload.emoji,
                created_at=datetime.now(UTC),
            )
        )
    else:
        await connection.execute(
            delete(message_reactions).where(
                message_reactions.c.message_id == message_id,
                message_reactions.c.user_id == user.id,
                message_reactions.c.emoji == payload.emoji,
            )
        )
    return await message_with_details(connection, user, row, chat, member)


async def set_message_pin(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    message_id: UUID,
    payload: PinMessageRequest,
) -> ChatMessageResponse:
    chat_id = await connection.scalar(select(messages.c.chat_id).where(messages.c.id == message_id))
    if chat_id is None:
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    chat, member = await chat_access(connection, user, chat_id, lock=True)
    row = (
        (await connection.execute(select(messages).where(messages.c.id == message_id)))
        .mappings()
        .first()
    )
    if row is None or row["deleted_at"] is not None or row["system_kind"] is not None:
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    if not message_visible_to_member(row, member):
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    _, pins = await message_detail_maps(connection, user, [message_id])
    existing = pins.get(message_id)
    if existing and existing["protected"] and not payload.pinned:
        raise WorkspaceRepositoryError(403, "Закреп председателя нельзя снять или скрыть")
    if payload.scope == "self":
        if existing is None:
            raise WorkspaceRepositoryError(409, "Закреп уже снят")
        await connection.execute(
            pg_insert(pin_dismissals)
            .values(
                message_id=message_id,
                user_id=user.id,
                pinned_at=existing["pinned_at"],
            )
            .on_conflict_do_update(
                index_elements=[pin_dismissals.c.message_id, pin_dismissals.c.user_id],
                set_={"pinned_at": existing["pinned_at"]},
            )
        )
    else:
        if not can_pin_messages(
            chat["kind"],
            member_permissions(member),
            is_member=not member.get("implicit_membership", False),
        ):
            raise WorkspaceRepositoryError(403, "Нет права управлять закрепами для всех")
        if payload.pinned:
            if existing is None:
                count = await connection.scalar(
                    select(func.count())
                    .select_from(pinned_messages)
                    .where(pinned_messages.c.chat_id == row["chat_id"])
                )
                if int(count or 0) >= 50:
                    raise WorkspaceRepositoryError(
                        409, "Лимит закрепов: 50 сообщений"
                    )
                await connection.execute(
                    insert(pinned_messages).values(
                        message_id=message_id,
                        chat_id=row["chat_id"],
                        pinned_by_user_id=user.id,
                        pinned_at=datetime.now(UTC),
                        protected=is_executive_leader(user.job_title),
                    )
                )
            # Idempotent pin never replaces its creator or removes chairman protection.
        else:
            await connection.execute(
                delete(pinned_messages).where(pinned_messages.c.message_id == message_id)
            )
    await audit(
        connection,
        user,
        "message.pin_hidden"
        if payload.scope == "self"
        else "message.pinned"
        if payload.pinned
        else "message.unpinned",
        message_id,
        {"chat_id": str(row["chat_id"]), "scope": payload.scope},
        target_type="message",
    )
    return await message_with_details(connection, user, row, chat, member)


async def change_message(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    message_id: UUID,
    payload: EditMessageRequest | DeleteMessageRequest,
) -> ChatMessageResponse:
    chat_id = await connection.scalar(select(messages.c.chat_id).where(messages.c.id == message_id))
    if chat_id is None:
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    chat, member = await chat_access(connection, user, chat_id, lock=True)
    row = (
        (
            await connection.execute(
                select(messages)
                .where(
                    messages.c.id == message_id,
                )
                .with_for_update()
            )
        )
        .mappings()
        .one()
    )
    if not message_visible_to_member(row, member):
        raise WorkspaceRepositoryError(404, "Сообщение не найдено")
    if row["system_kind"] is not None:
        raise WorkspaceRepositoryError(403, "Системную запись нельзя изменить или удалить")
    deleting = isinstance(payload, DeleteMessageRequest)
    _, pins = await message_detail_maps(connection, user, [message_id])
    if deleting and pins.get(message_id, {}).get("protected"):
        raise WorkspaceRepositoryError(403, "Закреплённое председателем сообщение нельзя удалить")
    permissions = member_permissions(member)
    may_moderate = user.role in {"admin", "superadmin"} or can_manage_messages(
        chat["kind"], permissions
    )
    response = message_response(row, user, can_send=permissions.send_messages)
    if (deleting and not (response.own or may_moderate)) or (
        not deleting and not response.can_edit
    ):
        raise WorkspaceRepositoryError(403, "Недостаточно прав для изменения сообщения")
    if payload.expected_revision != row["revision"]:
        raise WorkspaceRepositoryError(409, "Сообщение уже изменилось. Обновите переписку")
    deleted = deleting
    if isinstance(payload, EditMessageRequest):
        mentions = await validate_mentions(connection, chat_id, payload.mention_user_ids)
        body = payload.body
        entities = [item.model_dump(exclude_none=True) for item in payload.entities]
    else:
        mentions = []
        body = ""
        entities = []
    now = datetime.now(UTC)
    changed = (
        (
            await connection.execute(
                update(messages)
                .where(messages.c.id == message_id)
                .values(
                    body=body,
                    entities=entities,
                    mention_user_ids=mentions,
                    revision=row["revision"] + 1,
                    edited_at=row["edited_at"] if deleted else now,
                    deleted_at=now if deleted else None,
                )
                .returning(messages)
            )
        )
        .mappings()
        .one()
    )
    await connection.execute(
        insert(message_versions).values(
            message_id=message_id,
            body=body,
            entities=entities,
            mention_user_ids=mentions,
            actor_user_id=user.id,
            change_reason="deleted" if deleted else "edited",
            created_at=now,
        )
    )
    await audit(
        connection,
        user,
        "message.deleted" if deleted else "message.edited",
        message_id,
        {"revision": changed["revision"], "chat_id": str(chat_id)},
        target_type="message",
    )
    # Never expose removed text through the notification preview.
    values: dict[str, Any] = {"body": "Сообщение удалено" if deleted else body[:4000]}
    if deleted:
        await connection.execute(
            delete(message_reactions).where(message_reactions.c.message_id == message_id)
        )
        await connection.execute(
            delete(pinned_messages).where(pinned_messages.c.message_id == message_id)
        )
        values.update(title="Сообщение удалено", read_at=now, resolved_at=now)
    await connection.execute(
        update(workspace_notifications)
        .where(
            (workspace_notifications.c.event_key == f"message:{message_id}")
            | workspace_notifications.c.event_key.startswith(f"mention:{message_id}:"),
        )
        .values(**values)
    )
    if not deleted:
        new_mentions = [UUID(item) for item in mentions if item not in row["mention_user_ids"]]
        await notify_message(connection, chat, user, changed, new_mentions, edited_mention=True)
    return await message_with_details(connection, user, changed, chat, member)
