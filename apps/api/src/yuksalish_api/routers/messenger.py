from typing import Annotated, cast
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncConnection

from yuksalish_api import messenger_service as service
from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.events import WorkspaceEventBus
from yuksalish_api.forward_service import forward_message
from yuksalish_api.link_preview import UnsafePreviewUrl, load_link_preview
from yuksalish_api.object_storage import ObjectStorage, ObjectStorageError
from yuksalish_api.repository import load_chat_message_page, search_chat_ids_by_message
from yuksalish_api.workspace_schemas import (
    CHAT_MESSAGE_PAGE_SIZE,
    CHAT_MESSAGE_PREVIEW_LENGTH,
    AddChatMembersRequest,
    ChatMessagePageResponse,
    ChatMessageResponse,
    ChatMessageSearchResponse,
    ChatSummaryResponse,
    CreateChatRequest,
    DeleteMessageRequest,
    EditMessageRequest,
    ForwardMessageRequest,
    LinkPreviewResponse,
    MessageReactionRequest,
    MessageReadReceiptResponse,
    PinMessageRequest,
    SetChatMemberRequest,
    TransferChatOwnerRequest,
    UpdateChatAvatarRequest,
    UpdateChatRequest,
    ZoomInvitationReplyRequest,
)

router = APIRouter(tags=["messenger"])
User = Annotated[AuthenticatedUser, Depends(require_user)]
Connection = Annotated[AsyncConnection, Depends(get_connection)]


@router.get("/messenger/link-preview", response_model=LinkPreviewResponse)
async def link_preview(
    url: Annotated[str, Query(min_length=8, max_length=2048)], user: User
) -> LinkPreviewResponse:
    del user
    try:
        return await load_link_preview(url)
    except UnsafePreviewUrl as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except httpx.HTTPError:
        parsed = httpx.URL(url)
        host = parsed.host or "Ссылка"
        return LinkPreviewResponse(
            url=url,
            canonical_url=url,
            kind="page",
            title=host,
            site_name=host.removeprefix("www."),
        )


async def changed(connection: AsyncConnection, request: Request) -> None:
    # A client refreshing on the event must observe the committed membership/content.
    await connection.commit()
    await cast(WorkspaceEventBus, request.app.state.event_bus).publish(
        {"type": "messenger.changed"}
    )


@router.post("/messages/{message_id}/zoom-response", response_model=ChatMessageResponse)
async def zoom_response(
    message_id: UUID, payload: ZoomInvitationReplyRequest, user: User,
    connection: Connection, request: Request,
) -> ChatMessageResponse:
    try:
        result = await service.respond_zoom_invitation(connection, user, message_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    await request.app.state.event_bus.publish({"type": "zoom.updated"})
    return result


@router.post("/chats/{chat_id}/forwards", response_model=ChatMessageResponse, status_code=201)
async def forward(
    chat_id: UUID, payload: ForwardMessageRequest, user: User,
    connection: Connection, request: Request,
) -> ChatMessageResponse:
    try:
        result = await forward_message(
            connection, user, chat_id, payload,
            cast(ObjectStorage, request.app.state.object_storage),
        )
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    except ObjectStorageError as error:
        raise HTTPException(503, "Ошибка копирования вложений. Повторите пересылку.") from error
    await changed(connection, request)
    return result


@router.get("/chats/message-search", response_model=ChatMessageSearchResponse)
async def chat_message_search(
    user: User,
    connection: Connection,
    query: Annotated[str, Query(min_length=1, max_length=CHAT_MESSAGE_PREVIEW_LENGTH)],
) -> ChatMessageSearchResponse:
    return ChatMessageSearchResponse(
        chat_ids=await search_chat_ids_by_message(connection, user, query),
    )


@router.get("/chats/{chat_id}/messages", response_model=ChatMessagePageResponse)
async def chat_messages(
    chat_id: UUID,
    user: User,
    connection: Connection,
    limit: Annotated[int, Query(ge=1, le=CHAT_MESSAGE_PAGE_SIZE)] = CHAT_MESSAGE_PAGE_SIZE,
    before: UUID | None = None,
    after: UUID | None = None,
    around: UUID | None = None,
    pinned: bool = False,
    own: bool = False,
    query: Annotated[str | None, Query(max_length=CHAT_MESSAGE_PREVIEW_LENGTH)] = None,
) -> ChatMessagePageResponse:
    try:
        return await load_chat_message_page(
            connection, user, chat_id,
            limit=limit, before=before, after=after, around=around,
            pinned=pinned, own=own, query=query,
        )
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error


@router.get("/chats/{chat_id}/messages/{message_id}/readers",
            response_model=list[MessageReadReceiptResponse])
async def message_readers(
    chat_id: UUID, message_id: UUID, user: User, connection: Connection,
) -> list[MessageReadReceiptResponse]:
    try:
        return await service.load_message_readers(connection, user, chat_id, message_id)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error


@router.post("/chats", response_model=ChatSummaryResponse, status_code=201)
async def create_chat(
    payload: CreateChatRequest, user: User, connection: Connection, request: Request
) -> ChatSummaryResponse:
    try:
        result = await service.create_chat(connection, user, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.patch("/chats/{chat_id}", response_model=ChatSummaryResponse)
async def update_chat(
    chat_id: UUID, payload: UpdateChatRequest, user: User, connection: Connection, request: Request
) -> ChatSummaryResponse:
    try:
        result = await service.update_chat(connection, user, chat_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.put("/chats/{chat_id}/avatar-icon", response_model=ChatSummaryResponse)
async def update_chat_avatar(
    chat_id: UUID, payload: UpdateChatAvatarRequest,
    user: User, connection: Connection, request: Request,
) -> ChatSummaryResponse:
    try:
        result = await service.update_chat_avatar(connection, user, chat_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.delete("/chats/{chat_id}", status_code=204)
async def delete_chat(
    chat_id: UUID, user: User, connection: Connection, request: Request
) -> Response:
    try:
        await service.delete_chat(connection, user, chat_id)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return Response(status_code=204)


@router.delete("/chats/{chat_id}/visibility", status_code=204)
async def dismiss_direct_chat(
    chat_id: UUID, user: User, connection: Connection, request: Request,
) -> Response:
    try:
        await service.dismiss_direct_chat(connection, user, chat_id)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return Response(status_code=204)


@router.post("/chats/{chat_id}/members", response_model=ChatSummaryResponse)
async def add_members(
    chat_id: UUID,
    payload: AddChatMembersRequest,
    user: User,
    connection: Connection,
    request: Request,
) -> ChatSummaryResponse:
    try:
        result = await service.add_chat_members(connection, user, chat_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.put("/chats/{chat_id}/members/{member_id}", response_model=ChatSummaryResponse)
async def set_member(
    chat_id: UUID,
    member_id: UUID,
    payload: SetChatMemberRequest,
    user: User,
    connection: Connection,
    request: Request,
) -> ChatSummaryResponse:
    try:
        result = await service.set_chat_member(connection, user, chat_id, member_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.delete("/chats/{chat_id}/members/{member_id}", status_code=204)
async def remove_member(
    chat_id: UUID, member_id: UUID, user: User, connection: Connection, request: Request
) -> Response:
    try:
        await service.remove_chat_member(connection, user, chat_id, member_id)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return Response(status_code=204)


@router.post("/chats/{chat_id}/owner", response_model=ChatSummaryResponse)
async def transfer_owner(
    chat_id: UUID,
    payload: TransferChatOwnerRequest,
    user: User,
    connection: Connection,
    request: Request,
) -> ChatSummaryResponse:
    try:
        result = await service.transfer_chat_owner(connection, user, chat_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.patch("/messages/{message_id}", response_model=ChatMessageResponse)
async def edit_message(
    message_id: UUID,
    payload: EditMessageRequest,
    user: User,
    connection: Connection,
    request: Request,
) -> ChatMessageResponse:
    try:
        result = await service.change_message(connection, user, message_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.delete("/messages/{message_id}", response_model=ChatMessageResponse)
async def delete_message(
    message_id: UUID,
    payload: DeleteMessageRequest,
    user: User,
    connection: Connection,
    request: Request,
) -> ChatMessageResponse:
    try:
        result = await service.change_message(connection, user, message_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.post("/messages/{message_id}/reactions", response_model=ChatMessageResponse)
async def toggle_message_reaction(
    message_id: UUID,
    payload: MessageReactionRequest,
    user: User,
    connection: Connection,
    request: Request,
) -> ChatMessageResponse:
    try:
        result = await service.toggle_message_reaction(connection, user, message_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result


@router.put("/messages/{message_id}/pin", response_model=ChatMessageResponse)
async def set_message_pin(
    message_id: UUID,
    payload: PinMessageRequest,
    user: User,
    connection: Connection,
    request: Request,
) -> ChatMessageResponse:
    try:
        result = await service.set_message_pin(connection, user, message_id, payload)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail) from error
    await changed(connection, request)
    return result
