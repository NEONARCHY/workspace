import asyncio
import hashlib
import re
from collections.abc import AsyncIterator
from contextlib import suppress
from datetime import UTC, datetime
from io import BytesIO
from pathlib import PurePosixPath
from typing import Annotated, Literal, cast
from urllib.parse import quote
from uuid import UUID, uuid4
from zipfile import BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import ParseError
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from PIL import Image, ImageOps, UnidentifiedImageError
from pillow_heif.as_plugin import register_heif_opener
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine
from starlette.datastructures import UploadFile

from yuksalish_api.absence_service import (
    AbsenceError,
    act_on_absence,
    create_absence,
    update_absence,
)
from yuksalish_api.access_control import ModuleAction, ensure_module_action
from yuksalish_api.ai_referent_authority import workspace_write_guard
from yuksalish_api.ai_referent_docx_safety import has_disallowed_external_relationships
from yuksalish_api.auth import (
    AuthenticatedUser,
    InvalidTokenError,
    authenticate_access_token,
    require_user,
)
from yuksalish_api.database import get_connection
from yuksalish_api.efficiency_service import load_efficiency_overview, load_personal_efficiency
from yuksalish_api.events import WorkspaceEventBus
from yuksalish_api.file_preview import OfficePreview, preview_office
from yuksalish_api.object_storage import ObjectStorage, ObjectStorageError
from yuksalish_api.office_pdf_preview import render_word_pdf
from yuksalish_api.payment_submission import (
    MAX_FILE_BYTES,
    MAX_FILES,
    MAX_PAYLOAD_BYTES,
    MAX_TOTAL_BYTES,
    MAX_TOTAL_MIB,
    PaymentSourceFile,
    submit_payment,
)
from yuksalish_api.repository import (
    WorkspaceRepositoryError,
    accept_task_result,
    act_on_request,
    add_feed_comment,
    add_task_checklist_item,
    add_task_comment,
    cancel_calendar_event,
    change_project_stage,
    change_task_status,
    create_approval_request,
    create_attachment,
    create_calendar_event,
    create_feed_post,
    create_project,
    create_task,
    create_trip_request,
    decide_task_deadline_extension,
    delete_approval_attachment,
    delete_approval_request,
    delete_feed_comment,
    delete_feed_post,
    delete_task,
    delete_task_attachment,
    delete_task_checklist_item,
    delete_trip_request,
    dismiss_notification,
    extend_task_deadline,
    get_attachment,
    list_task_project_options,
    load_feed_post,
    load_payment_archive,
    load_payment_archive_counts,
    load_payment_archive_years,
    load_task_history,
    load_trip_archive,
    load_trip_archive_counts,
    load_trip_map,
    load_workspace,
    mark_all_notifications_read,
    mark_chat_read,
    mark_notification_desktop_delivered,
    mark_notification_read,
    pin_feed_post,
    publish_workflow,
    read_approval_request,
    read_trip_request,
    remove_task_dependency,
    remove_task_participant,
    reopen_completed_task,
    request_task_deadline_extension,
    respond_to_calendar_event,
    return_task_for_revision,
    save_workflow,
    search_messages,
    send_message,
    set_feed_like,
    set_task_cycle,
    set_task_dependency,
    set_task_efficiency_exclusion,
    set_task_participant,
    submit_task_result,
    toggle_feed_reaction,
    toggle_task_comment_reaction,
    update_approval_request,
    update_calendar_event,
    update_notification_preferences,
    update_project,
    update_task,
    update_task_checklist_item,
    update_trip_request,
    validate_attachment_owner,
)
from yuksalish_api.saas_policy import tenant_can_write
from yuksalish_api.settings import Settings
from yuksalish_api.tables import ai_referent_letters, attachments, users
from yuksalish_api.trip_actions_service import perform_trip_action
from yuksalish_api.web_security import is_allowed_web_origin
from yuksalish_api.work_item_files import (
    FILE_MODULES,
    FileOwnerType,
    WorkItemFilesPage,
    get_work_item_file,
    list_work_item_files,
    resolve_file_target,
)
from yuksalish_api.workspace_schemas import (
    AbsenceActionRequest,
    AbsenceRequestResponse,
    AbsenceWriteRequest,
    ApprovalActionRequest,
    ApprovalArchiveCounts,
    ApprovalArchiveScope,
    ApprovalArchiveStatus,
    ApprovalRequestDetail,
    ApprovalRequestResponse,
    ArchivePage,
    AttachmentOwnerType,
    AttachmentResponse,
    CalendarEventResponse,
    ChangeProjectStageRequest,
    ChangeTaskStatusRequest,
    ChatMessageResponse,
    CreateApprovalRequest,
    CreateCalendarEventRequest,
    CreateChecklistItemRequest,
    CreateFeedCommentRequest,
    CreateFeedPostRequest,
    CreateProjectRequest,
    CreateTaskCommentRequest,
    CreateTaskRequest,
    CreateTripRequest,
    DecideTaskDeadlineExtension,
    EfficiencyOverviewResponse,
    ExtendTaskDeadline,
    FeedPostResponse,
    NotificationPreferencesResponse,
    NotificationPreferencesUpdate,
    NotificationResponse,
    PaymentArchiveYears,
    PersonalEfficiencyResponse,
    PinFeedPostRequest,
    ProfileAvatarResponse,
    ProjectResponse,
    ReopenTaskRequest,
    RequestTaskDeadlineExtension,
    RespondCalendarEventRequest,
    ReturnTaskForRevisionRequest,
    SaveWorkflowRequest,
    SendMessageRequest,
    SubmitApprovalRequest,
    SubmitTaskResultRequest,
    TaskCycleRequest,
    TaskDependencyRequest,
    TaskEfficiencyExclusionRequest,
    TaskHistoryResponse,
    TaskParticipantRequest,
    TaskProjectOption,
    TaskResponse,
    TripActionRequest,
    TripMapResponse,
    TripRequestResponse,
    UpdateApprovalRequest,
    UpdateCalendarEventRequest,
    UpdateChecklistItemRequest,
    UpdateProjectRequest,
    UpdateTaskRequest,
    UpdateTripRequest,
    WorkflowResponse,
    WorkspaceBootstrapResponse,
)

_PROFILE_AVATAR_MAX_BYTES = 15 * 1024 * 1024
_PROFILE_AVATAR_SIGNATURES: dict[str, tuple[bytes, ...]] = {
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/heic": (b"\x00\x00\x00",),
    "image/heif": (b"\x00\x00\x00",),
    "image/svg+xml": (b"<",),
}
_SVG_FORBIDDEN = re.compile(
    rb"(?:<!DOCTYPE|<!ENTITY|<\s*script|<\s*foreignObject|\bon\w+\s*=|"
    rb"(?:href|src)\s*=\s*['\"]\s*(?:https?:|//|data:))",
    re.IGNORECASE,
)

register_heif_opener()


def _normalize_profile_avatar(content: bytes, content_type: str) -> tuple[bytes, str]:
    if content_type == "image/svg+xml":
        normalized = content.lstrip(b"\xef\xbb\xbf\x00\t\r\n ")
        if not normalized.startswith(b"<") or b"<svg" not in normalized[:1024].lower():
            raise ValueError("Содержимое файла не соответствует формату SVG")
        if _SVG_FORBIDDEN.search(content):
            raise ValueError("SVG содержит небезопасные или внешние элементы")
        return content, content_type
    try:
        with Image.open(BytesIO(content)) as source:
            source.load()
            image = ImageOps.exif_transpose(source)
            image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            if image.mode not in {"RGB", "RGBA"}:
                image = image.convert("RGBA" if "transparency" in image.info else "RGB")
            output = BytesIO()
            image.save(output, format="PNG", optimize=True)
            return output.getvalue(), "image/png"
    except (UnidentifiedImageError, OSError, ValueError) as error:
        raise ValueError("Содержимое файла не соответствует формату изображения") from error

router = APIRouter(tags=["workspace"])


def _translate(error: WorkspaceRepositoryError) -> HTTPException:
    return HTTPException(status_code=error.status_code, detail=error.detail)


def _translate_absence(error: AbsenceError) -> HTTPException:
    return HTTPException(status_code=error.status_code, detail=error.detail)


def _event_bus(request: Request) -> WorkspaceEventBus:
    return cast(WorkspaceEventBus, request.app.state.event_bus)


def _object_storage(request: Request) -> ObjectStorage:
    return cast(ObjectStorage, request.app.state.object_storage)


def _safe_file_name(value: str) -> str:
    normalized = PurePosixPath(value.replace("\\", "/")).name.strip()
    if (
        not normalized
        or normalized in {".", ".."}
        or len(normalized) > 255
        or any(ord(character) < 32 for character in normalized)
    ):
        raise HTTPException(status_code=422, detail="Invalid file name")
    return normalized


@router.get("/workspace/bootstrap", response_model=WorkspaceBootstrapResponse)
async def workspace_bootstrap(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    include_message_history: Annotated[bool, Query(alias="includeMessageHistory")] = True,
    approval_archive: Annotated[Literal["windowed"] | None, Query(alias="approvalArchive")] = None,
) -> WorkspaceBootstrapResponse:
    try:
        workspace = await load_workspace(
            connection, current_user, include_message_history=include_message_history,
            windowed_approval_archive=approval_archive == "windowed",
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    settings: Settings | None = getattr(request.app.state, "settings", None)
    if settings is None:
        return workspace
    console_url = settings.internal_owner_console_url
    if (
        console_url
        and console_url != f"https://{request.url.hostname}"
        and current_user.role in {"admin", "superadmin"}
        and current_user.id in settings.owner_console_user_ids
    ):
        workspace.owner_console_url = console_url
    return workspace


@router.get("/efficiency", response_model=EfficiencyOverviewResponse)
async def efficiency_overview(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    period: Annotated[str | None, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")] = None,
) -> EfficiencyOverviewResponse:
    try:
        result = await load_efficiency_overview(connection, current_user, period)
        return EfficiencyOverviewResponse.model_validate(result)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get("/profile/me/efficiency", response_model=PersonalEfficiencyResponse)
async def personal_efficiency(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    period: Annotated[str | None, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")] = None,
) -> PersonalEfficiencyResponse:
    try:
        result = await load_personal_efficiency(connection, current_user, period)
        return PersonalEfficiencyResponse.model_validate(result)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.patch("/notifications/{notification_id}/read", response_model=NotificationResponse)
async def patch_notification_read(
    notification_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> NotificationResponse:
    try:
        result = await mark_notification_read(connection, current_user, notification_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish(
        {"type": "notification.read", "entityId": result.id, "userId": str(current_user.id)}
    )
    return result


@router.delete("/notifications/{notification_id}", status_code=204)
async def delete_notification(
    notification_id: UUID, request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    try:
        await dismiss_notification(connection, current_user, notification_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    await _event_bus(request).publish({
        "type": "notification.dismissed", "entityId": str(notification_id),
        "userId": str(current_user.id),
    })
    return Response(status_code=204)


@router.post("/notifications/read-all", status_code=204)
async def post_notifications_read_all(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    await mark_all_notifications_read(connection, current_user)
    await _event_bus(request).publish(
        {"type": "notifications.read", "userId": str(current_user.id)}
    )
    return Response(status_code=204)


@router.patch(
    "/notifications/{notification_id}/desktop-delivered",
    response_model=NotificationResponse,
)
async def patch_notification_desktop_delivered(
    notification_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> NotificationResponse:
    try:
        return await mark_notification_desktop_delivered(connection, current_user, notification_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.put("/notification-preferences", response_model=NotificationPreferencesResponse)
async def put_notification_preferences(
    payload: NotificationPreferencesUpdate,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> NotificationPreferencesResponse:
    result = await update_notification_preferences(connection, current_user, payload)
    await _event_bus(request).publish(
        {"type": "notification.preferences", "userId": str(current_user.id)}
    )
    return result


@router.post("/chats/{chat_id}/messages", response_model=ChatMessageResponse, status_code=201)
async def post_message(
    chat_id: UUID,
    payload: SendMessageRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ChatMessageResponse:
    try:
        result = await send_message(connection, current_user, chat_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    background_tasks.add_task(
        _event_bus(request).publish, {"type": "message.created", "entityId": result.id}
    )
    return result


@router.post("/chats/{chat_id}/read", status_code=204)
async def post_chat_read(
    chat_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    try:
        changed = await mark_chat_read(connection, current_user, chat_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    if changed:
        await _event_bus(request).publish({"type": "message.read", "entityId": str(chat_id)})
    return Response(status_code=204)


@router.get("/messages/search", response_model=list[ChatMessageResponse])
async def get_message_search(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    q: Annotated[str, Query(min_length=1, max_length=240)],
) -> list[ChatMessageResponse]:
    return await search_messages(connection, current_user, q)


@router.get("/feed/posts/{post_id}", response_model=FeedPostResponse)
async def get_feed_post(
    post_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        return await load_feed_post(connection, current_user, post_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.post("/feed/posts", response_model=FeedPostResponse, status_code=201)
async def post_feed_post(
    payload: CreateFeedPostRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    result = await create_feed_post(connection, current_user, payload)
    # Refreshing peers must observe the post and its notifications in one committed state.
    await connection.commit()
    await _event_bus(request).publish({"type": "feed.created"})
    return result


@router.post("/feed/posts/{post_id}/comments", response_model=FeedPostResponse, status_code=201)
async def post_feed_comment(
    post_id: UUID,
    payload: CreateFeedCommentRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await add_feed_comment(connection, current_user, post_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.delete(
    "/feed/posts/{post_id}/comments/{comment_id}", response_model=FeedPostResponse
)
async def remove_feed_comment(
    post_id: UUID,
    comment_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await delete_feed_comment(connection, current_user, post_id, comment_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.put("/feed/posts/{post_id}/like", response_model=FeedPostResponse)
async def put_feed_like(
    post_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await set_feed_like(connection, current_user, post_id, True)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.delete("/feed/posts/{post_id}/like", response_model=FeedPostResponse)
async def delete_feed_like(
    post_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await set_feed_like(connection, current_user, post_id, False)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.put("/feed/posts/{post_id}/reactions/{emoji}", response_model=FeedPostResponse)
async def put_feed_reaction(
    post_id: UUID,
    emoji: str,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await toggle_feed_reaction(connection, current_user, post_id, emoji, True)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.delete("/feed/posts/{post_id}/reactions/{emoji}", response_model=FeedPostResponse)
async def delete_feed_reaction(
    post_id: UUID,
    emoji: str,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await toggle_feed_reaction(connection, current_user, post_id, emoji, False)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.put(
    "/feed/posts/{post_id}/comments/{comment_id}/reactions/{emoji}",
    response_model=FeedPostResponse,
)
async def put_feed_comment_reaction(
    post_id: UUID,
    comment_id: UUID,
    emoji: str,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await toggle_feed_reaction(
            connection, current_user, post_id, emoji, True, comment_id
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.delete(
    "/feed/posts/{post_id}/comments/{comment_id}/reactions/{emoji}",
    response_model=FeedPostResponse,
)
async def delete_feed_comment_reaction(
    post_id: UUID,
    comment_id: UUID,
    emoji: str,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await toggle_feed_reaction(
            connection, current_user, post_id, emoji, False, comment_id
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.delete("/feed/posts/{post_id}", status_code=204)
async def remove_feed_post(
    post_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> None:
    try:
        await delete_feed_post(connection, current_user, post_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    await _event_bus(request).publish({"type": "feed.deleted"})


@router.patch("/feed/posts/{post_id}/pin", response_model=FeedPostResponse)
async def patch_feed_pin(
    post_id: UUID,
    payload: PinFeedPostRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> FeedPostResponse:
    try:
        result = await pin_feed_post(connection, current_user, post_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "feed.updated", "entityId": result.id})
    return result


@router.post("/calendar/events", response_model=CalendarEventResponse, status_code=201)
async def post_calendar_event(
    payload: CreateCalendarEventRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> CalendarEventResponse:
    try:
        result = await create_calendar_event(connection, current_user, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "calendar.created", "entityId": result.id})
    return result


@router.patch("/calendar/events/{event_id}", response_model=CalendarEventResponse)
async def patch_calendar_event(
    event_id: UUID,
    payload: UpdateCalendarEventRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> CalendarEventResponse:
    try:
        result = await update_calendar_event(connection, current_user, event_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "calendar.updated", "entityId": result.id})
    return result


@router.post("/calendar/events/{event_id}/cancel", response_model=CalendarEventResponse)
async def post_calendar_cancel(
    event_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> CalendarEventResponse:
    try:
        result = await cancel_calendar_event(connection, current_user, event_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "calendar.updated", "entityId": result.id})
    return result


@router.post("/calendar/events/{event_id}/response", response_model=CalendarEventResponse)
async def post_calendar_response(
    event_id: UUID,
    payload: RespondCalendarEventRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> CalendarEventResponse:
    try:
        result = await respond_to_calendar_event(connection, current_user, event_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "calendar.updated", "entityId": result.id})
    return result


@router.get("/tasks/project-options", response_model=list[TaskProjectOption])
async def get_task_project_options(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> list[TaskProjectOption]:
    await ensure_module_action(connection, current_user, "tasks", "create")
    return await list_task_project_options(connection, current_user)


@router.post("/tasks", response_model=TaskResponse, status_code=201)
async def post_task(
    payload: CreateTaskRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await create_task(connection, current_user, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.created", "entityId": result.id})
    return result


@router.get("/tasks/{task_id}/history", response_model=TaskHistoryResponse)
async def get_task_history(
    task_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> TaskHistoryResponse:
    try:
        return await load_task_history(connection, current_user, task_id, offset=offset)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.patch("/tasks/{task_id}/status", response_model=TaskResponse)
async def patch_task_status(
    task_id: UUID,
    payload: ChangeTaskStatusRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await change_task_status(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/submit-result", response_model=TaskResponse)
async def post_task_submit_result(
    task_id: UUID,
    payload: SubmitTaskResultRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await submit_task_result(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/accept-result", response_model=TaskResponse)
async def post_task_accept_result(
    task_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await accept_task_result(connection, current_user, task_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/return-for-revision", response_model=TaskResponse)
async def post_task_return_for_revision(
    task_id: UUID,
    payload: ReturnTaskForRevisionRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await return_task_for_revision(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/reopen", response_model=TaskResponse)
async def post_task_reopen(
    task_id: UUID,
    payload: ReopenTaskRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await reopen_completed_task(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/deadline-requests", response_model=TaskResponse, status_code=201)
async def post_task_deadline_request(
    task_id: UUID,
    payload: RequestTaskDeadlineExtension,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await request_task_deadline_extension(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post(
    "/tasks/{task_id}/deadline-requests/{request_id}/decision", response_model=TaskResponse,
)
async def post_task_deadline_decision(
    task_id: UUID,
    request_id: UUID,
    payload: DecideTaskDeadlineExtension,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await decide_task_deadline_extension(
            connection, current_user, task_id, request_id, payload,
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/extend-deadline", response_model=TaskResponse)
async def post_task_extend_deadline(
    task_id: UUID,
    payload: ExtendTaskDeadline,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await extend_task_deadline(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.put("/tasks/{task_id}/efficiency-exclusion", response_model=TaskResponse)
async def put_task_efficiency_exclusion(
    task_id: UUID,
    payload: TaskEfficiencyExclusionRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await set_task_efficiency_exclusion(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.patch("/tasks/{task_id}", response_model=TaskResponse)
async def patch_task(
    task_id: UUID,
    payload: UpdateTaskRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await update_task(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.delete("/tasks/{task_id}", status_code=204)
async def remove_task(
    task_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> None:
    try:
        await delete_task(connection, current_user, task_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.deleted", "entityId": str(task_id)})


@router.put("/tasks/{task_id}/participants", response_model=TaskResponse)
async def put_task_participant(
    task_id: UUID,
    payload: TaskParticipantRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await set_task_participant(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.delete("/tasks/{task_id}/participants/{user_id}", response_model=TaskResponse)
async def delete_task_participant(
    task_id: UUID,
    user_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await remove_task_participant(connection, current_user, task_id, user_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/checklist", response_model=TaskResponse, status_code=201)
async def post_task_checklist_item(
    task_id: UUID,
    payload: CreateChecklistItemRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await add_task_checklist_item(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.patch("/tasks/{task_id}/checklist/{item_id}", response_model=TaskResponse)
async def patch_task_checklist_item(
    task_id: UUID,
    item_id: UUID,
    payload: UpdateChecklistItemRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await update_task_checklist_item(
            connection, current_user, task_id, item_id, payload
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.delete("/tasks/{task_id}/checklist/{item_id}", response_model=TaskResponse)
async def remove_task_checklist_item(
    task_id: UUID,
    item_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await delete_task_checklist_item(connection, current_user, task_id, item_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.post("/tasks/{task_id}/comments", response_model=TaskResponse, status_code=201)
async def post_task_comment(
    task_id: UUID,
    payload: CreateTaskCommentRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await add_task_comment(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.put(
    "/tasks/{task_id}/comments/{comment_id}/reactions/{emoji}",
    response_model=TaskResponse,
)
async def put_task_comment_reaction(
    task_id: UUID,
    comment_id: UUID,
    emoji: str,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await toggle_task_comment_reaction(
            connection, current_user, task_id, comment_id, emoji, True
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.delete(
    "/tasks/{task_id}/comments/{comment_id}/reactions/{emoji}",
    response_model=TaskResponse,
)
async def delete_task_comment_reaction(
    task_id: UUID,
    comment_id: UUID,
    emoji: str,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await toggle_task_comment_reaction(
            connection, current_user, task_id, comment_id, emoji, False
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.put("/tasks/{task_id}/dependencies", response_model=TaskResponse)
async def put_task_dependency(
    task_id: UUID,
    payload: TaskDependencyRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await set_task_dependency(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.delete("/tasks/{task_id}/dependencies/{depends_on_task_id}", response_model=TaskResponse)
async def delete_task_dependency(
    task_id: UUID,
    depends_on_task_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await remove_task_dependency(connection, current_user, task_id, depends_on_task_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.put("/tasks/{task_id}/cycle", response_model=TaskResponse)
async def put_task_cycle(
    task_id: UUID,
    payload: TaskCycleRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TaskResponse:
    try:
        result = await set_task_cycle(connection, current_user, task_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "task.updated", "entityId": result.id})
    return result


@router.put("/approval-templates/{template_id}/graph", response_model=WorkflowResponse)
async def put_workflow(
    template_id: UUID,
    payload: SaveWorkflowRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> WorkflowResponse:
    try:
        result = await save_workflow(connection, current_user, template_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "workflow.updated", "entityId": result.id})
    return result


@router.post("/approval-templates/{template_id}/publish", response_model=WorkflowResponse)
async def post_publish_workflow(
    template_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> WorkflowResponse:
    try:
        result = await publish_workflow(connection, current_user, template_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "workflow.published", "entityId": str(template_id)})
    return result


ArchiveQuery = Annotated[str, Query(alias="q", max_length=240)]
ArchiveOffset = Annotated[int, Query(ge=0)]
ArchiveYear = Annotated[int | None, Query(ge=1, le=9998)]


@router.get("/approval-requests/archive")
async def payment_archive(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    status: ApprovalArchiveStatus,
    query: ArchiveQuery = "",
    scope: ApprovalArchiveScope = "all",
    offset: ArchiveOffset = 0,
    year: ArchiveYear = None,
) -> ArchivePage[ApprovalRequestResponse]:
    try:
        return await load_payment_archive(
            connection, current_user, status, query, scope, offset, year,
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.get("/approval-requests/archive/counts")
async def payment_archive_counts(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    query: ArchiveQuery = "",
    scope: ApprovalArchiveScope = "all",
) -> ApprovalArchiveCounts:
    try:
        return await load_payment_archive_counts(connection, current_user, query, scope)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.get("/approval-requests/archive/years")
async def payment_archive_years(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> PaymentArchiveYears:
    try:
        return await load_payment_archive_years(connection, current_user)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.get("/approval-requests/{request_id}")
async def approval_request_detail(
    request_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ApprovalRequestDetail:
    try:
        return await read_approval_request(connection, current_user, request_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.post("/approval-requests", response_model=ApprovalRequestResponse, status_code=201)
async def post_approval_request(
    payload: CreateApprovalRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ApprovalRequestResponse:
    try:
        result = await create_approval_request(connection, current_user, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "approval.created", "entityId": result.id})
    return result


async def _payment_submission_body(
    request: Request,
) -> tuple[SubmitApprovalRequest, list[PaymentSourceFile]]:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type == "application/json":
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > MAX_PAYLOAD_BYTES:
                raise HTTPException(413, "Превышен размер заявки")
            data.extend(chunk)
        return SubmitApprovalRequest.model_validate_json(data), []
    if content_type != "multipart/form-data":
        raise HTTPException(415, "Используйте JSON или multipart/form-data")
    length = request.headers.get("content-length")
    if length is None or request.headers.get("transfer-encoding"):
        raise HTTPException(411, "Для файлов требуется известный размер запроса")
    if not length.isascii() or not length.isdecimal() or len(length) > 12:
        raise HTTPException(400, "Некорректный размер запроса")
    if int(length) > MAX_TOTAL_BYTES + MAX_PAYLOAD_BYTES + 1024 * 1024:
        raise HTTPException(413, f"Общий размер файлов должен быть не больше {MAX_TOTAL_MIB} МиБ")
    async with request.form(
        max_files=MAX_FILES, max_fields=1, max_part_size=MAX_PAYLOAD_BYTES,
    ) as form:
        raw_payload = form.get("payload")
        if not isinstance(raw_payload, str) or any(
            key not in {"payload", "primary", "additional"} for key in form
        ):
            raise HTTPException(422, "Передайте заявку и выбранные файлы")
        payload = SubmitApprovalRequest.model_validate_json(raw_payload)
        limit = min(request.app.state.settings.attachment_max_bytes, MAX_FILE_BYTES)
        files: list[PaymentSourceFile] = []
        total = 0
        roles: tuple[Literal["primary", "additional"], ...] = ("primary", "additional")
        for role in roles:
            for upload in form.getlist(role):
                if not isinstance(upload, UploadFile):
                    raise HTTPException(422, "Проверьте вложения заявки")
                content = await upload.read(limit + 1)
                total += len(content)
                if len(content) > limit or total > MAX_TOTAL_BYTES:
                    raise HTTPException(413, "Превышен допустимый размер файлов")
                if not content:
                    raise HTTPException(422, "Нельзя прикрепить пустой файл")
                files.append(PaymentSourceFile(
                    role, _safe_file_name(upload.filename or ""),
                    (upload.content_type or "application/octet-stream")[:160], content,
                ))
        return payload, files


@router.post("/approval-requests/submit", response_model=ApprovalRequestDetail, status_code=201)
async def post_payment_submission(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ApprovalRequestDetail:
    await ensure_module_action(connection, current_user, "payment_requests", "create")
    try:
        payload, files = await _payment_submission_body(request)
        result, created = await submit_payment(
            connection, current_user, payload, _object_storage(request), files,
        )
    except ValidationError as error:
        raise HTTPException(422, "Проверьте поля заявки на оплату") from error
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    except ObjectStorageError as error:
        raise HTTPException(
            503, "Не удалось сохранить файлы заявки. Повторите отправку.",  # noqa: RUF001
        ) from error
    await connection.commit()
    if created:
        await _event_bus(request).publish(
            {"type": "approval.created", "entityId": result.request.id},
        )
    return result


@router.patch("/approval-requests/{request_id}", response_model=ApprovalRequestResponse)
async def patch_approval_request(
    request_id: UUID,
    payload: UpdateApprovalRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ApprovalRequestResponse:
    try:
        result = await update_approval_request(connection, current_user, request_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "approval.updated", "entityId": result.id})
    return result


@router.delete("/approval-requests/{request_id}", status_code=204)
async def remove_approval_request(
    request_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> None:
    try:
        await delete_approval_request(connection, current_user, request_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "approval.deleted", "entityId": str(request_id)})


@router.post("/approval-requests/{request_id}/actions", response_model=ApprovalRequestResponse)
async def post_approval_action(
    request_id: UUID,
    payload: ApprovalActionRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ApprovalRequestResponse:
    permission_action: ModuleAction = (
        "edit" if payload.action in {"resubmit", "cancel"} else "approve"
    )
    await ensure_module_action(connection, current_user, "payment_requests", permission_action)
    try:
        result = await act_on_request(connection, current_user, request_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "approval.updated", "entityId": result.id})
    return result


@router.post("/projects", response_model=ProjectResponse, status_code=201)
async def post_project(
    payload: CreateProjectRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ProjectResponse:
    try:
        result = await create_project(connection, current_user, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "project.created", "entityId": result.id})
    return result


@router.patch("/projects/{project_id}", response_model=ProjectResponse)
async def patch_project(
    project_id: UUID,
    payload: UpdateProjectRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ProjectResponse:
    try:
        result = await update_project(connection, current_user, project_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "project.updated", "entityId": result.id})
    return result


@router.patch("/projects/{project_id}/stage", response_model=ProjectResponse)
async def patch_project_stage(
    project_id: UUID,
    payload: ChangeProjectStageRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ProjectResponse:
    try:
        result = await change_project_stage(connection, current_user, project_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "project.moved", "entityId": result.id})
    return result


@router.post("/absence-requests", response_model=AbsenceRequestResponse, status_code=201)
async def post_absence_request(
    payload: AbsenceWriteRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AbsenceRequestResponse:
    await ensure_module_action(connection, current_user, "absences", "create")
    try:
        result = await create_absence(connection, current_user, payload)
    except AbsenceError as error:
        raise _translate_absence(error) from error
    await _event_bus(request).publish({"type": "absence.created", "entityId": result.id})
    return result


@router.patch("/absence-requests/{request_id}", response_model=AbsenceRequestResponse)
async def patch_absence_request(
    request_id: UUID,
    payload: AbsenceWriteRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AbsenceRequestResponse:
    await ensure_module_action(connection, current_user, "absences", "edit")
    try:
        result = await update_absence(connection, current_user, request_id, payload)
    except AbsenceError as error:
        raise _translate_absence(error) from error
    await _event_bus(request).publish({"type": "absence.updated", "entityId": result.id})
    return result


@router.post("/absence-requests/{request_id}/actions", response_model=AbsenceRequestResponse)
async def post_absence_action(
    request_id: UUID,
    payload: AbsenceActionRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AbsenceRequestResponse:
    await ensure_module_action(
        connection,
        current_user,
        "absences",
        "approve" if payload.action in {"approve", "acknowledge", "reject"} else "edit",
    )
    try:
        result = await act_on_absence(connection, current_user, request_id, payload)
    except AbsenceError as error:
        raise _translate_absence(error) from error
    await _event_bus(request).publish({"type": "absence.updated", "entityId": result.id})
    return result


@router.get("/trip-requests/archive")
async def trip_archive(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    status: ApprovalArchiveStatus,
    query: ArchiveQuery = "",
    scope: ApprovalArchiveScope = "all",
    offset: ArchiveOffset = 0,
) -> ArchivePage[TripRequestResponse]:
    try:
        return await load_trip_archive(connection, current_user, status, query, scope, offset)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.get("/trip-requests/archive/counts")
async def trip_archive_counts(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    query: ArchiveQuery = "",
    scope: ApprovalArchiveScope = "all",
) -> ApprovalArchiveCounts:
    try:
        return await load_trip_archive_counts(connection, current_user, query, scope)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.get("/trip-requests/map")
async def trip_map(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TripMapResponse:
    try:
        return await load_trip_map(connection, current_user)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.get("/trip-requests/{request_id}")
async def trip_request_detail(
    request_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TripRequestResponse:
    try:
        return await read_trip_request(connection, current_user, request_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error


@router.post("/trip-requests", response_model=TripRequestResponse, status_code=201)
async def post_trip_request(
    payload: CreateTripRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TripRequestResponse:
    try:
        result = await create_trip_request(connection, current_user, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "trip.created", "entityId": result.id})
    return result


@router.patch("/trip-requests/{request_id}", response_model=TripRequestResponse)
async def patch_trip_request(
    request_id: UUID,
    payload: UpdateTripRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TripRequestResponse:
    try:
        result = await update_trip_request(connection, current_user, request_id, payload)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "trip.updated", "entityId": result.id})
    return result


@router.delete("/trip-requests/{request_id}", status_code=204)
async def remove_trip_request(
    request_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> None:
    await ensure_module_action(connection, current_user, "trip_approvals", "edit")
    try:
        await delete_trip_request(connection, current_user, request_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await _event_bus(request).publish({"type": "trip.deleted", "entityId": str(request_id)})


@router.post("/trip-requests/{request_id}/actions", response_model=TripRequestResponse)
async def post_trip_action(
    request_id: UUID,
    payload: TripActionRequest,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> TripRequestResponse:
    permission_action: ModuleAction = (
        "edit" if payload.action in {
            "submit", "resubmit", "withdraw", "annul", "revise_order", "cancel_revision",
            "update_order_details",
        } else "approve"
    )
    await ensure_module_action(connection, current_user, "trip_approvals", permission_action)
    try:
        result = await perform_trip_action(
            connection, current_user, _object_storage(request), request_id, payload,
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    except ObjectStorageError as error:
        raise HTTPException(503, "Хранилище приказов недоступно") from error
    except IntegrityError as error:
        if not any(name in str(error.orig) for name in (
            "uq_trip_hr_order_number", "uq_trip_order_registration",
        )):
            raise
        raise HTTPException(
            409, "Номер и серия приказа уже зарегистрированы в этом году",
        ) from error
    # Publish and acknowledge only after the signed order, stage, history and
    # calendar event are visible to independent workspace refresh connections.
    await connection.commit()
    await _event_bus(request).publish({"type": "trip.updated", "entityId": result.id})
    return result


@router.put("/profile/avatar", response_model=ProfileAvatarResponse)
async def put_profile_avatar(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ProfileAvatarResponse:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    signatures = _PROFILE_AVATAR_SIGNATURES.get(content_type)
    if signatures is None:
        raise HTTPException(status_code=415, detail="Поддерживаются JPG, JPEG, PNG, HEIC и SVG")
    content = bytearray()
    async for chunk in request.stream():
        content.extend(chunk)
        if len(content) > _PROFILE_AVATAR_MAX_BYTES:
            raise HTTPException(status_code=413, detail="Аватар должен быть не больше 15 МБ")
    if not content:
        raise HTTPException(status_code=422, detail="Файл аватара пуст")
    valid_signature = any(bytes(content).lstrip().startswith(signature) for signature in signatures)
    if not valid_signature:
        raise HTTPException(
            status_code=422,
            detail="Содержимое файла не соответствует формату изображения",
        )
    try:
        stored_content, stored_content_type = await asyncio.to_thread(
            _normalize_profile_avatar,
            bytes(content),
            content_type,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    row = (
        (await connection.execute(select(users).where(users.c.id == current_user.id)))
        .mappings()
        .one()
    )
    old_key = row["avatar_storage_key"]
    storage_key = f"profile-avatar/{current_user.id}/{uuid4()}"
    storage = _object_storage(request)
    try:
        await storage.put(storage_key, stored_content, stored_content_type)
        # A successful PUT is not enough if the configured bucket/volume is inconsistent.
        # Verify readability before publishing the new key through PostgreSQL.
        if await storage.get(storage_key) != stored_content:
            raise ObjectStorageError("Хранилище не подтвердило сохранение аватара")
        updated_at = datetime.now(UTC)
        await connection.execute(update(users).where(users.c.id == current_user.id).values(
            avatar_storage_key=storage_key,
            avatar_content_type=stored_content_type,
            avatar_updated_at=updated_at,
            updated_at=updated_at,
        ))
    except ObjectStorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    if old_key:
        with suppress(ObjectStorageError):
            await storage.delete(old_key)
    return ProfileAvatarResponse(avatar_version=updated_at.isoformat())


@router.get("/profile/avatar/{user_id}")
async def get_profile_avatar(
    user_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    del current_user
    row = (await connection.execute(select(
        users.c.avatar_storage_key,
        users.c.avatar_content_type,
    ).where(users.c.id == user_id, users.c.status == "active"))).mappings().one_or_none()
    if row is None or not row["avatar_storage_key"]:
        raise HTTPException(status_code=404, detail="Аватар не найден")
    try:
        content = await _object_storage(request).get(row["avatar_storage_key"])
    except ObjectStorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return Response(content=content, media_type=row["avatar_content_type"], headers={
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
    })


async def require_attachment_write(
    owner_type: AttachmentOwnerType,
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AsyncIterator[None]:
    if owner_type == "ai_referent_letter":
        async for _ in workspace_write_guard(connection):
            yield
    else:
        yield


@router.put(
    "/attachments/{owner_type}/{owner_id}",
    response_model=AttachmentResponse,
    status_code=201,
    dependencies=[Depends(require_attachment_write)],
)
async def put_attachment(
    owner_type: AttachmentOwnerType,
    owner_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    file_name: Annotated[str, Query(alias="fileName", min_length=1, max_length=500)],
    document_role: Annotated[
        Literal["general", "primary", "additional"],
        Query(alias="documentRole"),
    ] = "general",
    media_kind: Annotated[
        Literal["file", "voice"],
        Query(alias="mediaKind"),
    ] = "file",
    media_duration_ms: Annotated[
        int | None,
        Query(alias="mediaDurationMs", ge=500, le=600_000),
    ] = None,
    media_codec: Annotated[
        Literal["opus"] | None,
        Query(alias="mediaCodec"),
    ] = None,
    expected_revision: Annotated[int | None, Query(alias="expectedRevision", ge=1)] = None,
) -> AttachmentResponse:
    attachment_module = {
        "grant": "grants",
        "message": "messenger",
        "task": "tasks",
        "project": "project_hub",
        "approval_request": "payment_requests",
        "project_funding_request": "project_funding",
        "absence": "absences",
        "ai_referent_letter": "ai_referent",
    }[owner_type]
    await ensure_module_action(
        connection, current_user, attachment_module,
        "create" if owner_type == "project_funding_request" else "edit",
    )
    safe_name = _safe_file_name(file_name)
    sign_only = False
    operator_replacement = False
    try:
        await validate_attachment_owner(
            connection,
            current_user,
            owner_type,
            owner_id,
            write=True,
        )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error

    if owner_type == "ai_referent_letter":
        # Read the stage only after the ownership check locks the letter row.
        letter = (
            (
                await connection.execute(
                    select(ai_referent_letters).where(
                        ai_referent_letters.c.id == owner_id,
                    )
                )
            )
            .mappings()
            .one()
        )
        operator_replacement = letter["status"] == "operator_revision"
        if operator_replacement and (
            document_role != "primary" or not safe_name.lower().endswith((".docx", ".pdf"))
        ):
            raise HTTPException(422, "Для замены нужен основной DOCX или готовый PDF.")
        sign_only = letter["workflow_kind"] == "sign_only"
        if sign_only and (document_role != "primary" or not safe_name.lower().endswith(".docx")):
            raise HTTPException(422, "Для подписи загрузите только основной DOCX.")

    if owner_type == "ai_referent_letter" and expected_revision is not None:
        revision = await connection.scalar(
            select(ai_referent_letters.c.revision).where(
                ai_referent_letters.c.id == owner_id,
            )
        )
        if revision != expected_revision:
            raise HTTPException(409, "Письмо изменилось. Обновите карточку перед загрузкой файла.")

    settings = request.app.state.settings
    is_audio_hint = False
    if media_kind == "voice":
        if owner_type != "message" or document_role != "general":
            raise HTTPException(
                status_code=422,
                detail="Голосовая запись доступна только в сообщении",
            )
        if media_duration_ms is None or media_codec != "opus":
            raise HTTPException(
                status_code=422,
                detail="Не указаны параметры голосовой записи Opus",  # noqa: RUF001
            )
        voice_duration_ms = media_duration_ms
        if media_duration_ms > settings.voice_message_max_duration_ms:
            raise HTTPException(status_code=413, detail="Голосовое сообщение длиннее 10 минут")
        limit = settings.voice_message_max_bytes
    else:
        if media_duration_ms is not None or media_codec is not None:
            raise HTTPException(
                status_code=422,
                detail="Медиапараметры допустимы только для голоса",
            )
        audio_extensions = {
            ".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".oga", ".opus", ".webm"
        }
        content_type_hint = (
            request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        )
        is_audio_hint = (
            content_type_hint.startswith("audio/")
            or PurePosixPath(safe_name).suffix.lower() in audio_extensions
        )
        limit = (
            settings.audio_attachment_max_bytes
            if is_audio_hint
            else settings.attachment_max_bytes
        )
    content = bytearray()
    async for chunk in request.stream():
        content.extend(chunk)
        if len(content) > limit:
            raise HTTPException(
                status_code=413,
                detail=(
                    "Аудиофайл должен быть не больше 100 МБ"
                    if media_kind == "file" and is_audio_hint
                    else "Файл превышает допустимый размер"
                ),
            )
    if not content:
        raise HTTPException(status_code=422, detail="Attachment must not be empty")
    if (
        operator_replacement
        and safe_name.lower().endswith(".pdf")
        and not content.startswith(b"%PDF-")
    ):
        raise HTTPException(422, "Файл не является PDF.")
    if sign_only:
        try:
            with ZipFile(BytesIO(content)) as package:
                names = {name.lower() for name in package.namelist()}
                if sum(item.file_size for item in package.infolist()) > 100 * 1024 * 1024:
                    raise HTTPException(422, "DOCX слишком большой после распаковки.")
                if (
                    "word/document.xml" not in names
                    or any("vbaproject" in name for name in names)
                    or has_disallowed_external_relationships(package)
                ):
                    raise HTTPException(422, "DOCX повреждён или содержит недопустимые элементы.")
        except BadZipFile as error:
            raise HTTPException(422, "Файл не является DOCX.") from error

    content_type = request.headers.get("content-type", "application/octet-stream")[:160]
    if media_kind == "voice":
        base_content_type = content_type.split(";", 1)[0].strip().lower()
        if base_content_type != "audio/webm":
            raise HTTPException(status_code=415, detail="Голос отправляется только как WebM/Opus")
        if bytes(content[:4]) != b"\x1a\x45\xdf\xa3" or b"OpusHead" not in content[:65536]:
            raise HTTPException(
                status_code=422,
                detail="Файл не является корректной записью WebM/Opus",
            )
        duration_limit = max(64 * 1024, voice_duration_ms * 8)
        if len(content) > duration_limit:
            raise HTTPException(status_code=413, detail="Запись имеет слишком высокий битрейт")
    from ..image_metadata import image_dimensions

    image_width, image_height = await asyncio.to_thread(
        image_dimensions, bytes(content), content_type,
    )
    digest = hashlib.sha256(content).hexdigest()
    storage_key = f"{owner_type}/{owner_id}/{uuid4()}"
    if owner_type == "ai_referent_letter":
        # The letter row is locked. Reuse exact retries, including legacy keys,
        # but give renamed files and different document roles their own object.
        existing_key = await connection.scalar(
            select(attachments.c.storage_key).where(
                attachments.c.owner_type == owner_type,
                attachments.c.owner_id == owner_id,
                attachments.c.sha256 == digest,
                attachments.c.file_name == safe_name,
                attachments.c.document_role == document_role,
            ).limit(1)
        )
        storage_key = existing_key or f"{owner_type}/{owner_id}/{digest}/{uuid4()}"
    storage = _object_storage(request)
    try:
        await storage.put(storage_key, bytes(content), content_type)
        result = await create_attachment(
            connection,
            current_user,
            owner_type,
            owner_id,
            file_name=safe_name,
            content_type=content_type,
            byte_size=len(content),
            sha256=digest,
            storage_key=storage_key,
            document_role=document_role,
            media_kind=media_kind,
            media_duration_ms=media_duration_ms,
            media_codec=media_codec,
            image_width=image_width,
            image_height=image_height,
        )
    except WorkspaceRepositoryError as error:
        # Content-addressed AI Referent objects may already back a previous upload.
        if owner_type != "ai_referent_letter":
            await storage.delete(storage_key)
        raise _translate(error) from error
    except ObjectStorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    await _event_bus(request).publish({"type": "attachment.created", "entityId": result.id})
    return result


async def _attachment_content(
    attachment_id: UUID,
    request: Request,
    current_user: AuthenticatedUser,
    connection: AsyncConnection,
) -> tuple[AttachmentResponse, bytes]:
    try:
        metadata, storage_key = await get_attachment(
            connection,
            current_user,
            attachment_id,
        )
        attachment_module = {
            "grant": "grants",
            "message": "messenger",
            "task": "tasks",
            "project": "project_hub",
            "approval_request": "payment_requests",
            "project_funding_request": "project_funding",
            "absence": "absences",
            "ai_referent_letter": "ai_referent",
        }[metadata.owner_type]
        await ensure_module_action(connection, current_user, attachment_module, "view")
        content = await _object_storage(request).get(storage_key)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    except ObjectStorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return metadata, content


@router.delete("/approval-requests/{request_id}/attachments/{attachment_id}", status_code=204)
async def remove_approval_attachment(
    request_id: UUID,
    attachment_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    await ensure_module_action(connection, current_user, "payment_requests", "edit")
    try:
        await delete_approval_attachment(connection, current_user, request_id, attachment_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    await _event_bus(request).publish({
        "type": "attachment.deleted", "entityId": str(attachment_id),
    })
    return Response(status_code=204)


@router.delete("/tasks/{task_id}/attachments/{attachment_id}", status_code=204)
async def remove_task_attachment(
    task_id: UUID,
    attachment_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    await ensure_module_action(connection, current_user, "tasks", "view")
    try:
        await delete_task_attachment(connection, current_user, task_id, attachment_id)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    await connection.commit()
    await _event_bus(request).publish({
        "type": "attachment.deleted", "entityId": str(attachment_id),
    })
    return Response(status_code=204)


@router.get("/work-item-files/{kind}/{owner_id}", response_model=WorkItemFilesPage)
async def work_item_files(
    kind: FileOwnerType,
    owner_id: UUID,
    request: Request,
    response: Response,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
    file_id: Annotated[UUID | None, Query(alias="fileId")] = None,
) -> WorkItemFilesPage:
    module = FILE_MODULES[kind]
    await ensure_module_action(connection, current_user, module, "view")
    allow_upload = tenant_can_write(request.app.state.settings, module)
    if allow_upload:
        try:
            await ensure_module_action(connection, current_user, module, "edit")
        except HTTPException as error:
            if error.status_code != 403:
                raise
            allow_upload = False
    try:
        target = await resolve_file_target(
            connection, current_user, kind, owner_id, allow_upload=allow_upload,
        )
        if file_id is None:
            result = await list_work_item_files(connection, target, offset=offset, limit=50)
        else:
            stored = await get_work_item_file(connection, target, file_id)
            result = WorkItemFilesPage(
                title=target.title, can_upload=False, items=[stored.file], next_offset=None,
            )
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    response.headers["Cache-Control"] = "private, no-store"
    return result


@router.get("/work-item-files/{kind}/{owner_id}/{file_id}")
async def download_work_item_file(
    kind: FileOwnerType,
    owner_id: UUID,
    file_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    await ensure_module_action(connection, current_user, FILE_MODULES[kind], "view")
    try:
        target = await resolve_file_target(
            connection, current_user, kind, owner_id, allow_upload=False,
        )
        stored = await get_work_item_file(connection, target, file_id)
        content = await _object_storage(request).get(stored.storage_key)
    except WorkspaceRepositoryError as error:
        raise _translate(error) from error
    except ObjectStorageError as error:
        raise HTTPException(503, "File storage is unavailable") from error
    filename = quote(stored.file.name, safe="")
    return Response(
        content, media_type="application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/attachments/{attachment_id}")
async def download_attachment(
    attachment_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    metadata, content = await _attachment_content(attachment_id, request, current_user, connection)
    return Response(
        content=content,
        media_type=metadata.content_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(metadata.file_name)}",
            "Content-Length": str(len(content)),
            "Cache-Control": "private, no-store",
        },
    )


_office_preview_slots = asyncio.Semaphore(2)


@router.get("/attachments/{attachment_id}/preview", response_model=OfficePreview)
async def preview_attachment(
    attachment_id: UUID,
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    response: Response,
    sheet: Annotated[int, Query(ge=0, le=1000)] = 0,
    offset: Annotated[int, Query(ge=0, le=150_000)] = 0,
    render: bool = False,
) -> OfficePreview | Response:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        async with _office_preview_slots:
            metadata, content = await _attachment_content(
                attachment_id, request, current_user, connection,
            )
            if render and metadata.file_name.lower().endswith((".doc", ".docx")):
                return await render_word_pdf(
                    request.app.state.settings, metadata.file_name, content,
                )
            return await asyncio.to_thread(
                preview_office, metadata.file_name, content, sheet, offset,
            )
    except (ValueError, BadZipFile, ParseError, DefusedXmlException, KeyError) as error:
        raise HTTPException(
            status_code=422,
            detail="Unable to preview document; use DOCX/XLSX or download original",
        ) from error


@router.websocket("/events")
async def workspace_events(websocket: WebSocket) -> None:
    await websocket.accept()
    user_id: UUID | None = None
    event_bus: WorkspaceEventBus = websocket.app.state.event_bus
    try:
        authentication = await asyncio.wait_for(websocket.receive_json(), timeout=10)
        if authentication.get("type") != "authenticate":
            await websocket.close(code=4401, reason="Authentication required")
            return
        token = authentication.get("token")
        if not isinstance(token, str):
            await websocket.close(code=4401, reason="Authentication required")
            return
        engine: AsyncEngine = websocket.app.state.database_engine
        async with engine.connect() as connection:
            try:
                user = await authenticate_access_token(
                    connection,
                    token,
                    websocket.app.state.settings,
                )
            except InvalidTokenError:
                await websocket.close(code=4401, reason="Invalid token")
                return
        if user.client_kind == "web" and not is_allowed_web_origin(
            websocket.headers.get("origin"),
            websocket.headers.get("host"),
            websocket.app.state.settings,
        ):
            await websocket.close(code=4403, reason="Trusted web origin required")
            return
        user_id = user.id
        await event_bus.connect(user_id, websocket)
        await websocket.send_json({"type": "authenticated", "userId": str(user_id)})
        while True:
            message = await websocket.receive_json()
            if message.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    except (TimeoutError, WebSocketDisconnect):
        pass
    finally:
        if user_id is not None:
            event_bus.disconnect(user_id, websocket)
