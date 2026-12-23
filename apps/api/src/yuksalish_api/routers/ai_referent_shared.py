# ruff: noqa: RUF001
"""Narrow agent API with Russian errors; Telegram is never a general Workspace session."""

import asyncio
import hashlib
from collections.abc import Callable, Coroutine
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import PurePath
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import NAMESPACE_URL, UUID, uuid5
from zipfile import BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import ParseError
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.routing import APIRoute
from pydantic import Field
from sqlalchemy import String, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from ..access_control import ensure_module_action
from ..ai_referent_agent_service import claim_job, complete_job, heartbeat_job
from ..ai_referent_audio import save_audio
from ..ai_referent_authority import (
    complete_authority_replay,
    heartbeat_authority,
    require_workspace_write,
    retire_authority,
    start_authority,
)
from ..ai_referent_configuration_schemas import ReviewerConfigurationResponse
from ..ai_referent_configuration_service import read_configuration, require_configuration_admin
from ..ai_referent_deletion import request_deletion
from ..ai_referent_files_service import (
    file_metadata,
    packet_download_filename,
    packet_entries,
    packet_zip,
    read_limited_packet,
    require_packet_access,
    store_packet_file,
)
from ..ai_referent_incoming_access import require_full_incoming_access
from ..ai_referent_mailing import is_recipient_command
from ..ai_referent_offline_blobs import stage_offline_blob
from ..ai_referent_offline_numbers import reserve_offline_numbers
from ..ai_referent_offline_replay import replay_offline_operation
from ..ai_referent_offline_rights import export_offline_rights
from ..ai_referent_preflight import (
    check_response,
    checked_lease,
    claim_check,
    ensure_check,
    finish_check,
    reviewer_names,
)
from ..ai_referent_progress import list_other_letter_progress, load_letter_progress
from ..ai_referent_recipient_service import (
    ManualRecipientInput,
    RecipientEntry,
    RecipientRegistry,
    RecipientSnapshot,
    add_manual_recipient,
    list_manual_recipients,
    load_recipients,
    remove_manual_recipient,
    sync_recipients,
)
from ..ai_referent_schemas import (
    AIReferentActionRequest,
    AIReferentCommentAudio,
    AIReferentDocumentCheck,
    AIReferentLetterResponse,
    AIReferentProgressItem,
    AIReferentProgressResponse,
    AIReferentRegistryResponse,
    CreateAIReferentLetterRequest,
    OfflineAuthorityHeartbeat,
    OfflineAuthorityLease,
    OfflineAuthorityRetirement,
    OfflineBlobReceipt,
    OfflineNumberReservationRequest,
    OfflineNumberReservationResponse,
    OfflineReplayCompleteRequest,
    OfflineReplayOperation,
    OfflineReplayReceipt,
    OfflineRightsSnapshot,
    OfflineRightsSnapshotRequest,
    UpdateAIReferentLetterRequest,
)
from ..ai_referent_service import (
    AIReferentServiceError,
    act_on_letter,
    create_letter,
    load_letter,
    load_letters,
    update_letter,
)
from ..ai_referent_shared_service import (
    claim_notifications,
    consume_link_code,
    issue_link_code,
    telegram_actor,
    verified_telegram_id_for,
)
from ..auth import AuthenticatedUser, require_user
from ..database import get_connection
from ..errors import WorkspaceRepositoryError
from ..file_preview import OfficePreview, preview_office
from ..object_storage import ObjectStorageError
from ..office_pdf_preview import render_word_pdf
from ..project_import_documents import MAX_FILE_BYTES
from ..tables import (
    ai_referent_archive,
    ai_referent_configuration,
    ai_referent_events,
    ai_referent_files,
    ai_referent_incoming_letters,
    ai_referent_letters,
    ai_referent_number_counters,
    ai_referent_reviewers,
    ai_referent_telegram_links,
    ai_referent_telegram_outbox,
    attachments,
)
from ..tables import (
    ai_referent_comment_audio as audio,
)
from ..tables import (
    ai_referent_delivery_commands as commands,
)
from ..tables import (
    ai_referent_document_checks as checks,
)
from ..telegram_notification_service import notice_url
from ..workspace_schemas import ApiModel, AttachmentResponse
from .ai_referent import _storage, require_agent_token
from .workspace import put_attachment


class SharedRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[object, object, Response]]:
        original = super().get_route_handler()

        async def handler(request: Request) -> Response:
            try:
                return await original(request)
            except AIReferentServiceError as error:
                raise HTTPException(error.status_code, error.detail) from error
            except ObjectStorageError as error:
                raise HTTPException(503, "Хранилище файлов временно недоступно.") from error

        return handler


router = APIRouter(prefix="/ai-referent", tags=["ai-referent-shared"], route_class=SharedRoute)
Connection = Annotated[AsyncConnection, Depends(get_connection)]
User = Annotated[AuthenticatedUser, Depends(require_user)]
Kind = Literal["outgoing", "incoming", "archive", "journal"]


class LinkRequest(ApiModel):
    telegram_id: str = Field(pattern=r"^[1-9][0-9]{0,15}$")
    code: str = Field(min_length=20, max_length=100)


class AgentLease(ApiModel):
    agent_id: str = Field(pattern=r"^[A-Za-z0-9_.-]{1,128}$")
    lease_token: UUID


class AgentResult(AgentLease):
    outcome: Literal[
        "prepared", "ready", "sent", "failed", "unknown", "cancelled", "revision_needed", "deleted"
    ]
    detail: str = Field(default="", max_length=2000)
    signed_pages: int | None = Field(default=None, ge=1, le=100)
    auto_send: bool = False


class NotificationAck(ApiModel):
    lease_token: UUID
    delivered: bool
    error: str = Field(default="", max_length=500)


class ArchiveItem(ApiModel):
    external_id: str = Field(min_length=1, max_length=160)
    display_number: str = Field(max_length=100)
    outgoing_number: int = Field(ge=1, le=99999999)
    year_suffix: str = Field(pattern=r"^[0-9]{2}$")
    subject: str = Field(max_length=500)
    sender_name: str = Field(max_length=300)
    recipient_organization: str = Field(max_length=500)
    route: str = Field(max_length=32)
    status: str = Field(max_length=64)
    sent_at: datetime | None = None


async def agent_actor(
    connection: Connection,
    telegram_id: Annotated[
        str, Header(alias="X-AI-Referent-Telegram-Id", pattern=r"^[1-9][0-9]{0,15}$")
    ],
    _: Annotated[None, Depends(require_agent_token)],
) -> AuthenticatedUser:
    return await telegram_actor(connection, telegram_id)


Actor = Annotated[AuthenticatedUser, Depends(agent_actor)]


@router.delete("/letters/{letter_id}", dependencies=[Depends(require_workspace_write)])
async def delete_letter(
    letter_id: UUID,
    connection: Connection,
    user: User,
    expected_revision: Annotated[int, Query(alias="expectedRevision", ge=1)],
) -> dict[str, bool]:
    return await request_deletion(connection, user, letter_id, expected_revision)


@router.delete("/agent/letters/{letter_id}", dependencies=[Depends(require_workspace_write)])
async def delete_agent_letter(
    letter_id: UUID,
    connection: Connection,
    actor: Actor,
    expected_revision: Annotated[int, Query(alias="expectedRevision", ge=1)],
) -> dict[str, bool]:
    return await request_deletion(connection, actor, letter_id, expected_revision)


async def upload_comment_audio(
    letter_id: UUID,
    request: Request,
    connection: AsyncConnection,
    user: AuthenticatedUser,
    expected_revision: int,
    duration_ms: int,
) -> AIReferentCommentAudio:
    content = await read_limited_packet(request.stream(), 10 * 1024 * 1024)
    return await save_audio(
        connection,
        _storage(request),
        user,
        letter_id,
        expected_revision,
        duration_ms,
        content,
        request.headers.get("content-type", "").split(";")[0],
    )


@router.put(
    "/letters/{letter_id}/comment-audio", response_model=AIReferentCommentAudio,
    dependencies=[Depends(require_workspace_write)],
)
async def put_comment_audio(
    letter_id: UUID,
    request: Request,
    connection: Connection,
    user: User,
    expected_revision: Annotated[int, Query(alias="expectedRevision", ge=1)],
    duration_ms: Annotated[int, Query(alias="durationMs", ge=1, le=300000)],
) -> AIReferentCommentAudio:
    return await upload_comment_audio(
        letter_id, request, connection, user, expected_revision, duration_ms
    )


@router.put(
    "/agent/letters/{letter_id}/comment-audio",
    response_model=AIReferentCommentAudio,
    dependencies=[Depends(require_workspace_write)],
)
async def put_agent_comment_audio(
    letter_id: UUID,
    request: Request,
    connection: Connection,
    actor: Actor,
    expected_revision: Annotated[int, Query(alias="expectedRevision", ge=1)],
    duration_ms: Annotated[int, Query(alias="durationMs", ge=1, le=300000)],
) -> AIReferentCommentAudio:
    await _require_single_telegram_letter(connection, letter_id)
    return await upload_comment_audio(
        letter_id, request, connection, actor, expected_revision, duration_ms
    )


async def download_comment_audio(
    audio_id: UUID,
    request: Request,
    connection: AsyncConnection,
    user: AuthenticatedUser,
) -> Response:
    await ensure_module_action(connection, user, "ai_referent", "view")
    row = (await connection.execute(select(audio).where(audio.c.id == audio_id))).mappings().first()
    if row is None:
        raise HTTPException(404, "Голосовой комментарий не найден.")
    await load_letter(connection, user, row["letter_id"])
    published = await connection.scalar(
        select(ai_referent_events.c.id)
        .where(
            ai_referent_events.c.letter_id == row["letter_id"],
            ai_referent_events.c.metadata["audioId"].astext == str(audio_id),
        )
        .limit(1)
    )
    if row["user_id"] != user.id and not published:
        raise HTTPException(404, "Голосовой комментарий ещё не опубликован.")
    return Response(
        await _storage(request).get(row["storage_key"]),
        media_type=row["content_type"],
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/comment-audio/{audio_id}")
async def get_comment_audio(
    audio_id: UUID, request: Request, connection: Connection, user: User
) -> Response:
    return await download_comment_audio(audio_id, request, connection, user)


@router.get("/agent/comment-audio/{audio_id}")
async def get_agent_comment_audio(
    audio_id: UUID, request: Request, connection: Connection, actor: Actor
) -> Response:
    return await download_comment_audio(audio_id, request, connection, actor)


@router.put(
    "/document-checks", response_model=AIReferentDocumentCheck,
    dependencies=[Depends(require_workspace_write)],
)
async def upload_document_check(
    request: Request,
    connection: Connection,
    user: User,
    file_name: Annotated[str, Query(alias="fileName", min_length=1, max_length=500)],
    workflow_kind: Annotated[
        Literal["delivery", "sign_only"], Query(alias="workflowKind")
    ] = "delivery",
) -> AIReferentDocumentCheck:
    await ensure_module_action(connection, user, "ai_referent", "create")
    content = await read_limited_packet(request.stream(), 20 * 1024 * 1024)
    if not file_name.lower().endswith(".docx"):
        raise HTTPException(422, "Для проверки загрузите DOCX.")
    try:
        with ZipFile(BytesIO(content)) as document:
            if (
                "word/document.xml" not in document.namelist()
                or any(item.file_size > 50 * 1024 * 1024 for item in document.infolist())
                or sum(item.file_size for item in document.infolist()) > 100 * 1024 * 1024
            ):
                raise HTTPException(422, "Некорректный или слишком большой DOCX.")
    except BadZipFile as error:
        raise HTTPException(422, "Файл не является DOCX.") from error
    await connection.execute(select(ai_referent_configuration).with_for_update())
    pending = await connection.scalar(
        select(func.count())
        .select_from(checks)
        .where(
            checks.c.user_id == user.id,
            checks.c.status.in_(["pending", "checking"]),
        )
    )
    if int(pending or 0) >= 10:
        raise HTTPException(429, "Дождитесь завершения предыдущих проверок.")
    digest = hashlib.sha256(content).hexdigest()
    key = f"ai-referent/preflight/{user.id}/{digest}.docx"
    await _storage(request).put(
        key, content, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    row = await ensure_check(connection, user.id, digest, workflow_kind, file_name, key)
    if row["status"] == "failed":
        row = (
            (
                await connection.execute(
                    update(checks)
                    .where(checks.c.id == row["id"])
                    .values(
                        status="pending",
                        detail="",
                        updated_at=datetime.now(UTC),
                    )
                    .returning(checks)
                )
            )
            .mappings()
            .one()
        )
    return check_response(row)


@router.get("/document-checks/{check_id}", response_model=AIReferentDocumentCheck)
async def get_document_check(
    check_id: UUID, connection: Connection, user: User
) -> AIReferentDocumentCheck:
    await ensure_module_action(connection, user, "ai_referent", "view")
    row = (
        (
            await connection.execute(
                select(checks).where(
                    checks.c.id == check_id,
                    checks.c.user_id == user.id,
                )
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise HTTPException(404, "Проверка не найдена.")
    return check_response(row)


@router.post(
    "/agent/document-checks/claim",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def claim_document_check(
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", max_length=128)],
) -> dict[str, object]:
    row = await claim_check(connection, agent_id)
    return {
        "check": None
        if row is None
        else {
            "id": str(row["id"]),
            "leaseToken": str(row["lease_token"]),
            "sha256": row["sha256"],
            "workflowKind": row["workflow_kind"],
            "reviewers": await reviewer_names(connection),
        }
    }


@router.get("/agent/document-checks/{check_id}/file", dependencies=[Depends(require_agent_token)])
async def check_file(
    check_id: UUID,
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId")],
    lease_token: Annotated[UUID, Query(alias="leaseToken")],
) -> Response:
    row = await checked_lease(connection, check_id, agent_id, lease_token)
    return Response(
        await _storage(request).get(row["storage_key"]), media_type="application/octet-stream"
    )


@router.post(
    "/agent/document-checks/{check_id}/heartbeat",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def check_heartbeat(
    check_id: UUID, payload: AgentLease, connection: Connection
) -> dict[str, bool]:
    await checked_lease(connection, check_id, payload.agent_id, payload.lease_token)
    await connection.execute(
        update(checks)
        .where(checks.c.id == check_id)
        .values(
            lease_until=datetime.now(UTC) + timedelta(minutes=3),
        )
    )
    return {"ok": True}


class CheckResult(AgentLease):
    reviewer_keys: list[str] = Field(default_factory=list, max_length=20)


@router.post(
    "/agent/document-checks/{check_id}/result",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def check_result(
    check_id: UUID, payload: CheckResult, connection: Connection
) -> dict[str, bool]:
    await finish_check(
        connection, check_id, payload.agent_id, payload.lease_token, payload.reviewer_keys
    )
    return {"ok": True}


@router.put(
    "/agent/recipients",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def put_agent_recipients(
    payload: RecipientSnapshot, connection: Connection
) -> dict[str, str]:
    return {"revision": await sync_recipients(connection, payload)}


@router.get("/recipients", response_model=RecipientRegistry)
async def get_recipients(
    connection: Connection,
    user: User,
    query: Annotated[str, Query(max_length=160)] = "",
    category: Annotated[
        str, Query(pattern=r"^(|ministries|agencies|committees|other|international)$")
    ] = "",
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=30)] = 8,
) -> RecipientRegistry:
    await ensure_module_action(connection, user, "ai_referent", "view")
    return await load_recipients(connection, query, category, offset, limit)


@router.get("/recipients/manual", response_model=list[RecipientEntry])
async def get_manual_recipients(connection: Connection, user: User) -> list[RecipientEntry]:
    require_configuration_admin(user)
    await ensure_module_action(connection, user, "ai_referent", "view")
    return await list_manual_recipients(connection)


@router.post(
    "/recipients/manual", response_model=RecipientEntry, status_code=201,
    dependencies=[Depends(require_workspace_write)],
)
async def post_manual_recipient(
    payload: ManualRecipientInput, connection: Connection, user: User
) -> RecipientEntry:
    await ensure_module_action(connection, user, "ai_referent", "create")
    if user.role not in {"admin", "superadmin"} and payload.category_key != "other":
        raise HTTPException(403, "Новый адресат сотрудника относится к категории «Другие».")
    return await add_manual_recipient(connection, user.id, payload)


@router.delete(
    "/recipients/manual/{recipient_id}", status_code=204,
    dependencies=[Depends(require_workspace_write)],
)
async def delete_manual_recipient(
    recipient_id: UUID, connection: Connection, user: User
) -> Response:
    require_configuration_admin(user)
    await ensure_module_action(connection, user, "ai_referent", "view")
    await remove_manual_recipient(connection, user.id, recipient_id)
    return Response(status_code=204)


@router.get("/agent/recipients", response_model=RecipientRegistry)
async def get_agent_recipients(
    connection: Connection,
    actor: Actor,
    query: Annotated[str, Query(max_length=160)] = "",
    category: Annotated[
        str, Query(pattern=r"^(|ministries|agencies|committees|other|international)$")
    ] = "",
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=30)] = 8,
) -> RecipientRegistry:
    await ensure_module_action(connection, actor, "ai_referent", "view")
    return await load_recipients(connection, query, category, offset, limit)


@router.get("/agent/reviewers", response_model=ReviewerConfigurationResponse)
async def agent_reviewers(connection: Connection, actor: Actor) -> ReviewerConfigurationResponse:
    result = await read_configuration(connection)
    result.reviewers = [item.model_copy(update={"telegram_id": None}) for item in result.reviewers]
    return result.model_copy(update={"runtimes": []})


@router.get("/telegram-link")
async def get_link(connection: Connection, user: User) -> dict[str, object]:
    return {"telegramId": await verified_telegram_id_for(connection, user.id)}


@router.post("/telegram-link", dependencies=[Depends(require_workspace_write)])
async def post_link(connection: Connection, user: User) -> dict[str, object]:
    return await issue_link_code(connection, user)


@router.delete(
    "/telegram-link", status_code=204, dependencies=[Depends(require_workspace_write)]
)
async def delete_link(connection: Connection, user: User) -> Response:
    await connection.execute(
        select(ai_referent_configuration.c.id)
        .where(ai_referent_configuration.c.id == 1).with_for_update()
    )
    now = datetime.now(UTC)
    await connection.execute(
        update(ai_referent_telegram_links)
        .where(
            ai_referent_telegram_links.c.user_id == user.id,
        )
        .values(telegram_id=None, pending_telegram_id=None, verified_at=None,
                 verification_source=None, code_hash=None, code_expires_at=None,
                 revision=ai_referent_telegram_links.c.revision + 1, updated_at=now)
    )
    changed = await connection.execute(
        update(ai_referent_reviewers)
        .where(ai_referent_reviewers.c.user_id == user.id,
               ai_referent_reviewers.c.telegram_id.is_not(None))
        .values(telegram_id=None)
    )
    if changed.rowcount:
        await connection.execute(
            update(ai_referent_configuration)
            .where(ai_referent_configuration.c.id == 1)
            .values(revision=ai_referent_configuration.c.revision + 1, updated_at=now)
        )
    return Response(status_code=204)


@router.post(
    "/agent/telegram-link", status_code=204,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def bind_link(payload: LinkRequest, connection: Connection) -> Response:
    await consume_link_code(connection, payload.telegram_id, payload.code)
    return Response(status_code=204)


@router.get("/agent/letters", response_model=AIReferentRegistryResponse)
async def get_agent_letters(
    connection: Connection,
    actor: Actor,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    active_only: Annotated[bool, Query(alias="activeOnly")] = False,
    sent_only: Annotated[bool, Query(alias="sentOnly")] = False,
) -> AIReferentRegistryResponse:
    return await load_letters(
        connection, actor, offset=offset, limit=limit,
        active_only=active_only, history_only=sent_only, include_mailings=False,
    )


@router.get("/agent/letters/progress", response_model=AIReferentProgressResponse)
async def get_agent_letter_progress_list(
    connection: Connection,
    actor: Actor,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 10,
) -> AIReferentProgressResponse:
    return await list_other_letter_progress(connection, actor, offset=offset, limit=limit)


@router.get("/agent/letters/progress/{letter_id}", response_model=AIReferentProgressItem)
async def get_agent_letter_progress(
    letter_id: UUID, connection: Connection, actor: Actor
) -> AIReferentProgressItem:
    return await load_letter_progress(connection, actor, letter_id)


async def _require_single_telegram_letter(connection: AsyncConnection, letter_id: UUID) -> None:
    if await connection.scalar(select(ai_referent_letters.c.is_mailing).where(
        ai_referent_letters.c.id == letter_id,
    )):
        raise HTTPException(403, "Откройте рассылку в Workspace.")


@router.get("/agent/letters/{letter_id}", response_model=AIReferentLetterResponse)
async def get_agent_letter(
    letter_id: UUID, connection: Connection, actor: Actor
) -> AIReferentLetterResponse:
    await _require_single_telegram_letter(connection, letter_id)
    return await load_letter(connection, actor, letter_id)


@router.post(
    "/agent/letters", response_model=AIReferentLetterResponse,
    dependencies=[Depends(require_workspace_write)],
)
async def create_agent_letter(
    payload: CreateAIReferentLetterRequest, request: Request, connection: Connection, actor: Actor
) -> AIReferentLetterResponse:
    result = await create_letter(connection, actor, payload, workspace=False)
    if result.source == "workspace":
        await connection.execute(
            update(ai_referent_letters)
            .where(ai_referent_letters.c.id == UUID(result.id))
            .values(source="telegram")
        )
        result.source = "telegram"
    await request.app.state.event_bus.publish(
        {"type": "ai_referent.updated", "entityId": result.id}
    )
    return result


@router.patch(
    "/agent/letters/{letter_id}", response_model=AIReferentLetterResponse,
    dependencies=[Depends(require_workspace_write)],
)
async def patch_agent_letter(
    letter_id: UUID,
    payload: UpdateAIReferentLetterRequest,
    request: Request,
    connection: Connection,
    actor: Actor,
) -> AIReferentLetterResponse:
    result = await update_letter(connection, actor, letter_id, payload, workspace=False)
    await request.app.state.event_bus.publish(
        {"type": "ai_referent.updated", "entityId": result.id}
    )
    return result


@router.post(
    "/agent/letters/{letter_id}/actions", response_model=AIReferentLetterResponse,
    dependencies=[Depends(require_workspace_write)],
)
async def agent_letter_action(
    letter_id: UUID,
    payload: AIReferentActionRequest,
    request: Request,
    connection: Connection,
    actor: Actor,
) -> AIReferentLetterResponse:
    result = await act_on_letter(connection, actor, letter_id, payload, workspace=False)
    await request.app.state.event_bus.publish(
        {"type": "ai_referent.updated", "entityId": result.id}
    )
    return result


@router.put(
    "/agent/letters/{letter_id}/attachment", response_model=AttachmentResponse,
    dependencies=[Depends(require_workspace_write)],
)
async def agent_attachment(
    letter_id: UUID,
    request: Request,
    connection: Connection,
    actor: Actor,
    file_name: Annotated[str, Query(alias="fileName", min_length=1, max_length=500)],
    role: Literal["primary", "additional"] = "primary",
    expected_revision: Annotated[int | None, Query(alias="expectedRevision", ge=1)] = None,
) -> AttachmentResponse:
    await _require_single_telegram_letter(connection, letter_id)
    # Exact-content retry does not create a second attachment. Stream bounds and
    # owner/permission checks are shared with the regular upload endpoint.
    return await put_attachment(
        "ai_referent_letter",
        letter_id,
        request,
        actor,
        connection,
        file_name,
        role,
        "file",
        None,
        None,
        expected_revision,
    )


@router.get("/packets/{kind}/{owner_id}")
async def get_packet(
    kind: Kind, owner_id: UUID, connection: Connection, user: User
) -> dict[str, object]:
    await require_packet_access(connection, user, kind, owner_id)
    return {"files": await packet_entries(connection, kind, owner_id)}


@router.get("/agent/packets/{kind}/{owner_id}")
async def agent_packet(
    kind: Kind, owner_id: UUID, connection: Connection, actor: Actor
) -> dict[str, object]:
    if kind == "archive":
        raise HTTPException(403, "Архив доступен только в Workspace.")
    if kind == "outgoing":
        await _require_single_telegram_letter(connection, owner_id)
    return await get_packet(kind, owner_id, connection, actor)


@router.get("/packets/{kind}/{owner_id}/zip")
async def download_packet(
    kind: Kind, owner_id: UUID, request: Request, connection: Connection, user: User
) -> Response:
    await require_packet_access(connection, user, kind, owner_id)
    filename = await packet_download_filename(connection, kind, owner_id)
    return Response(
        await packet_zip(connection, _storage(request), kind, owner_id),
        media_type="application/zip",
        headers={
            "Content-Disposition": "attachment; filename=\"letter.zip\"; filename*=UTF-8''"
            + quote(filename),
            "X-Content-Type-Options": "nosniff",
        },
    )


async def _read_packet_file(
    kind: Kind,
    owner_id: UUID,
    file_id: UUID,
    request: Request,
    connection: Connection,
    user: User,
    source: Literal["packet", "attachment"],
    max_bytes: int | None = None,
) -> tuple[RowMapping, bytes]:
    await require_packet_access(connection, user, kind, owner_id)
    row = await file_metadata(connection, kind, owner_id, file_id, source)
    if max_bytes is not None and row["byte_size"] > max_bytes:
        raise HTTPException(413, "Документ больше 25 МБ. Скачайте оригинал.")
    content = await _storage(request).get(row["storage_key"])
    if max_bytes is not None and len(content) > max_bytes:
        raise HTTPException(413, "Документ больше 25 МБ. Скачайте оригинал.")
    if hashlib.sha256(content).hexdigest() != row["sha256"]:
        raise HTTPException(503, "Контрольная сумма файла не совпала.")
    return row, content


@router.get("/packets/{kind}/{owner_id}/files/{file_id}")
async def download_packet_file(
    kind: Kind,
    owner_id: UUID,
    file_id: UUID,
    request: Request,
    connection: Connection,
    user: User,
    source: Literal["packet", "attachment"] = "packet",
) -> Response:
    row, content = await _read_packet_file(
        kind, owner_id, file_id, request, connection, user, source
    )
    name = row.get("file_name") or row.get("relative_path")
    return Response(
        content,
        media_type=row["content_type"],
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''"
            + quote(str(name).split("/")[-1]),
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/agent/packets/{kind}/{owner_id}/files/{file_id}")
async def agent_download_file(
    kind: Kind,
    owner_id: UUID,
    file_id: UUID,
    request: Request,
    connection: Connection,
    actor: Actor,
    source: Literal["packet", "attachment"] = "packet",
) -> Response:
    if kind == "archive":
        raise HTTPException(403, "Архив доступен только в Workspace.")
    if kind == "outgoing":
        await _require_single_telegram_letter(connection, owner_id)
    return await download_packet_file(kind, owner_id, file_id, request, connection, actor, source)


@router.get("/packets/{kind}/{owner_id}/files/{file_id}/preview", response_model=OfficePreview)
async def preview_packet_file(
    kind: Kind,
    owner_id: UUID,
    file_id: UUID,
    request: Request,
    connection: Connection,
    user: User,
    source: Literal["packet", "attachment"] = "packet",
    sheet: Annotated[int, Query(ge=0, le=1000)] = 0,
    offset: Annotated[int, Query(ge=0, le=150000)] = 0,
) -> OfficePreview | Response:
    # Reuse the download authorization, publication and integrity checks. In
    # particular, packet IDs are not general Workspace attachment IDs.
    row, content = await _read_packet_file(
        kind, owner_id, file_id, request, connection, user, source, MAX_FILE_BYTES
    )
    name = str(row.get("file_name") or row.get("relative_path"))
    try:
        if PurePath(name).suffix.lower() in {".doc", ".docx"}:
            return await render_word_pdf(request.app.state.settings, name, content)
        result = await asyncio.to_thread(preview_office, name, content, sheet, offset)
    except (ValueError, BadZipFile, ParseError, DefusedXmlException, KeyError) as error:
        raise HTTPException(422, "Документ недоступен для просмотра. Скачайте оригинал.") from error
    return Response(
        result.model_dump_json(by_alias=True),
        media_type="application/json",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.put(
    "/agent/files/{kind}/{owner_id}",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def upload_packet_file(
    kind: Kind,
    owner_id: UUID,
    request: Request,
    connection: Connection,
    name: Annotated[str, Query(min_length=1, max_length=500)],
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
    job_id: Annotated[UUID | None, Query(alias="jobId")] = None,
    lease_token: Annotated[UUID | None, Query(alias="leaseToken")] = None,
) -> dict[str, object]:
    if kind == "outgoing":
        if job_id is None or lease_token is None:
            raise HTTPException(403, "Требуется действующее задание.")
        await heartbeat_job(connection, job_id, lease_token, agent_id)
        job = (
            (await connection.execute(select(commands).where(commands.c.id == job_id)))
            .mappings().one_or_none()
        )
        job_owner = job["letter_id"] if job else None
        if job_owner != owner_id:
            raise HTTPException(403, "Файл не относится к заданию.")
        if job is not None and is_recipient_command(job):
            raise HTTPException(403, "Утверждённый пакет рассылки уже зафиксирован.")
        if job is not None and job["kind"] == "sign_only":
            prefix = f"signed/{job_id}/"
            suffix = name[len(prefix):] if name.startswith(prefix) else ""
            if not (len(suffix) == 7 and suffix[:3].isdigit() and suffix[3:] == ".pdf"):
                raise HTTPException(422, "В этом режиме принимаются только отдельные PDF-страницы.")
    elif kind == "journal":
        if owner_id != uuid5(NAMESPACE_URL, f"ai-journal:{agent_id}"):
            raise HTTPException(403, "Неверный владелец журнала.")
    else:
        table = ai_referent_incoming_letters if kind == "incoming" else ai_referent_archive
        exists = await connection.scalar(
            select(table.c.id).where(table.c.id == owner_id, table.c.agent_id == agent_id)
        )
        if not exists:
            raise HTTPException(404, "Сначала синхронизируйте запись реестра.")
    content = await read_limited_packet(
        request.stream(), request.app.state.settings.ai_referent_packet_max_bytes
    )
    if kind == "outgoing" and name.startswith("signed/") and not content.startswith(b"%PDF-"):
        raise HTTPException(422, "Ожидается подписанный PDF.")
    return await store_packet_file(
        connection,
        _storage(request),
        kind=kind,
        owner_id=owner_id,
        name=name,
        content=content,
        content_type=request.headers.get("content-type", "application/octet-stream")[:160],
    )


@router.post(
    "/agent/jobs/claim",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def post_claim(
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
    mailing_version: Annotated[int, Query(alias="mailingVersion", ge=0)] = 0,
    grouped_mailing_version: Annotated[int, Query(alias="groupedMailingVersion", ge=0)] = 0,
) -> dict[str, object]:
    mailing_supported = (
        mailing_version == 1 and request.app.state.settings.ai_referent_mailing_enabled
    )
    return {"job": await claim_job(
        connection, agent_id,
        mailing_supported=mailing_supported,
        grouped_mailing_supported=mailing_supported and grouped_mailing_version == 1,
    )}


@router.post(
    "/agent/ready", status_code=204,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def agent_ready(
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
) -> Response:
    assigned = await connection.scalar(
        select(ai_referent_configuration.c.execution_agent_id).with_for_update()
    )
    if assigned and assigned != agent_id:
        raise HTTPException(
            409, "Другой агент уже отвечает за отправку. Не запускайте второй робот."
        )
    await connection.execute(
        update(ai_referent_configuration)
        .where(ai_referent_configuration.c.id == 1)
        .values(execution_agent_id=agent_id)
    )
    return Response(status_code=204)


@router.post(
    "/agent/offline/authority:start",
    response_model=OfflineAuthorityLease,
    dependencies=[Depends(require_agent_token)],
)
async def start_agent_authority(
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
) -> OfflineAuthorityLease:
    return await start_authority(
        connection, agent_id=agent_id,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
    )


@router.post(
    "/agent/offline/authority:heartbeat",
    response_model=OfflineAuthorityLease,
    dependencies=[Depends(require_agent_token)],
)
async def heartbeat_agent_authority(
    payload: OfflineAuthorityHeartbeat,
    request: Request,
    connection: Connection,
) -> OfflineAuthorityLease:
    return await heartbeat_authority(
        connection, agent_id=payload.agent_id, epoch=payload.epoch,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
    )


@router.post(
    "/agent/offline/rights",
    response_model=OfflineRightsSnapshot,
    dependencies=[Depends(require_agent_token)],
)
async def get_agent_offline_rights(
    payload: OfflineRightsSnapshotRequest,
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
    epoch: UUID,
) -> OfflineRightsSnapshot:
    return await export_offline_rights(
        connection, agent_id=agent_id, epoch=epoch,
        snapshot_id=payload.snapshot_id,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
    )


@router.put(
    "/agent/offline/blobs/{sha256}",
    response_model=OfflineBlobReceipt,
    dependencies=[Depends(require_agent_token)],
)
async def upload_agent_offline_blob(
    sha256: str,
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
    epoch: UUID,
) -> OfflineBlobReceipt:
    content = await read_limited_packet(
        request.stream(), request.app.state.settings.ai_referent_packet_max_bytes
    )
    return await stage_offline_blob(
        connection, _storage(request), agent_id=agent_id, epoch=epoch,
        sha256=sha256, content=content,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
    )


@router.post(
    "/agent/offline/number-reservations",
    response_model=OfflineNumberReservationResponse,
    dependencies=[Depends(require_agent_token)],
)
async def reserve_agent_offline_numbers(
    payload: OfflineNumberReservationRequest,
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
    epoch: UUID,
) -> OfflineNumberReservationResponse:
    return await reserve_offline_numbers(
        connection,
        agent_id=agent_id,
        epoch=epoch,
        reservation_id=payload.reservation_id,
        count=payload.count,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
    )


@router.post(
    "/agent/offline/operations",
    response_model=OfflineReplayReceipt,
    dependencies=[Depends(require_agent_token)],
)
async def replay_agent_offline_operation(
    payload: OfflineReplayOperation,
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
    epoch: UUID,
) -> OfflineReplayReceipt:
    return await replay_offline_operation(
        connection, agent_id=agent_id, epoch=epoch, operation=payload,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
        storage=_storage(request),
    )


@router.post(
    "/agent/offline/authority:complete",
    response_model=OfflineAuthorityLease,
    dependencies=[Depends(require_agent_token)],
)
async def complete_agent_offline_replay(
    payload: OfflineReplayCompleteRequest,
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
) -> OfflineAuthorityLease:
    return await complete_authority_replay(
        connection, agent_id=agent_id, payload=payload,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
    )


@router.post(
    "/agent/offline/authority:retire",
    response_model=OfflineAuthorityRetirement,
    dependencies=[Depends(require_agent_token)],
)
async def retire_agent_authority(
    payload: OfflineReplayCompleteRequest,
    request: Request,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
) -> OfflineAuthorityRetirement:
    return await retire_authority(
        connection, agent_id=agent_id, payload=payload,
        enabled=request.app.state.settings.ai_referent_offline_authority_enabled,
    )


@router.post(
    "/agent/jobs/{job_id}/heartbeat", status_code=204,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def job_heartbeat(job_id: UUID, payload: AgentLease, connection: Connection) -> Response:
    await heartbeat_job(connection, job_id, payload.lease_token, payload.agent_id)
    return Response(status_code=204)


@router.post(
    "/agent/jobs/{job_id}/result", status_code=204,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def job_result(
    job_id: UUID, payload: AgentResult, request: Request, connection: Connection
) -> Response:
    await complete_job(
        connection,
        job_id,
        payload.lease_token,
        payload.agent_id,
        payload.outcome,
        payload.detail,
        payload.signed_pages,
        payload.auto_send,
    )
    await request.app.state.event_bus.publish(
        {"type": "ai_referent.updated", "entityId": str(job_id)}
    )
    return Response(status_code=204)


@router.get(
    "/agent/jobs/{job_id}/files/{file_id}",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def job_file(
    job_id: UUID,
    file_id: UUID,
    request: Request,
    connection: Connection,
    lease: Annotated[UUID, Query(alias="leaseToken")],
    agent_id: Annotated[str, Query(alias="agentId")],
) -> Response:
    await heartbeat_job(connection, job_id, lease, agent_id)
    owner = await connection.scalar(select(commands.c.letter_id).where(commands.c.id == job_id))
    row = (
        (
            await connection.execute(
                select(attachments).where(
                    attachments.c.id == file_id,
                    attachments.c.owner_type == "ai_referent_letter",
                    attachments.c.owner_id == owner,
                )
            )
        )
        .mappings()
        .one_or_none()
    )
    if row is None:
        raise HTTPException(404, "Файл задания не найден.")
    return Response(await _storage(request).get(row["storage_key"]), media_type=row["content_type"])


@router.post(
    "/agent/notifications/claim",
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def notification_claim(
    request: Request,
    connection: Connection,
    mailing_version: Annotated[int, Query(alias="mailingVersion", ge=0)] = 0,
) -> dict[str, object]:
    notifications = await claim_notifications(connection, mailing_supported=mailing_version == 1)
    for item in notifications:
        notice_id = item.pop("workspaceNoticeId", None)
        if isinstance(notice_id, UUID):
            # An installation without a public HTTPS origin can still notify.
            with suppress(WorkspaceRepositoryError):
                item["workspaceUrl"] = notice_url(request.app.state.settings, notice_id)
    return {"notifications": notifications}


@router.post(
    "/agent/notifications/{notification_id}/ack",
    status_code=204,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def notification_ack(
    notification_id: UUID, payload: NotificationAck, connection: Connection
) -> Response:
    result = await connection.execute(
        update(ai_referent_telegram_outbox)
        .where(
            ai_referent_telegram_outbox.c.id == notification_id,
            ai_referent_telegram_outbox.c.lease_token == payload.lease_token,
        )
        .values(
            delivered_at=datetime.now(UTC) if payload.delivered else None,
            last_error=payload.error,
            lease_until=datetime.now(UTC) + timedelta(minutes=2),
        )
    )
    if result.rowcount != 1:
        raise HTTPException(409, "Устаревшее подтверждение уведомления.")
    return Response(status_code=204)


@router.get("/archive")
async def get_archive(
    connection: Connection,
    user: User,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    query: Annotated[str, Query(max_length=200)] = "",
) -> dict[str, object]:
    await require_full_incoming_access(connection, user)
    statement = select(ai_referent_archive)
    if query.strip():
        statement = statement.where(
            ai_referent_archive.c.payload.cast(String).ilike(f"%{query.strip()}%")
        )
    rows = (
        (
            await connection.execute(
                statement.order_by(ai_referent_archive.c.updated_at.desc())
                .offset(offset)
                .limit(limit)
            )
        )
        .mappings()
        .all()
    )
    return {"letters": [{"id": str(row["id"]), **row["payload"]} for row in rows]}


@router.get("/agent/archive")
async def agent_archive(
    connection: Connection,
    actor: Actor,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> dict[str, object]:
    raise HTTPException(403, "Архив доступен только в Workspace.")


@router.put(
    "/agent/archive", dependencies=[Depends(require_agent_token), Depends(require_workspace_write)]
)
async def sync_archive(
    payload: ArchiveItem,
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId", pattern=r"^[A-Za-z0-9_.-]{1,128}$")],
) -> dict[str, object]:
    await connection.execute(select(ai_referent_configuration).with_for_update())
    record_id = uuid5(NAMESPACE_URL, f"ai-archive:{agent_id}:{payload.external_id}")
    statement = pg_insert(ai_referent_archive).values(
        id=record_id,
        agent_id=agent_id,
        external_id=payload.external_id,
        payload=payload.model_dump(mode="json", by_alias=True),
        updated_at=datetime.now(UTC),
    )
    await connection.execute(
        statement.on_conflict_do_update(
            index_elements=[ai_referent_archive.c.id],
            set_={
                "payload": statement.excluded.payload,
                "updated_at": statement.excluded.updated_at,
            },
            where=ai_referent_archive.c.payload != statement.excluded.payload,
        )
    )
    counter = pg_insert(ai_referent_number_counters).values(
        year_suffix=payload.year_suffix,
        last_number=payload.outgoing_number,
        updated_at=datetime.now(UTC),
    )
    await connection.execute(
        counter.on_conflict_do_update(
            index_elements=[ai_referent_number_counters.c.year_suffix],
            set_={
                "last_number": func.greatest(
                    ai_referent_number_counters.c.last_number, payload.outgoing_number
                )
            },
        )
    )
    return {"id": str(record_id)}


@router.get("/agent/incoming/lookup", dependencies=[Depends(require_agent_token)])
async def incoming_lookup(
    connection: Connection,
    agent_id: Annotated[str, Query(alias="agentId")],
    external_id: Annotated[str, Query(alias="externalId")],
) -> dict[str, object]:
    record_id = await connection.scalar(
        select(ai_referent_incoming_letters.c.id).where(
            ai_referent_incoming_letters.c.agent_id == agent_id,
            ai_referent_incoming_letters.c.external_id == external_id,
        )
    )
    if record_id is None:
        raise HTTPException(404, "Входящее ещё не синхронизировано.")
    return {"id": str(record_id)}


@router.get("/journals")
async def journals(connection: Connection, user: User) -> dict[str, object]:
    await require_full_incoming_access(connection, user)
    rows = (
        (
            await connection.execute(
                select(ai_referent_files)
                .where(ai_referent_files.c.kind == "journal")
                .order_by(ai_referent_files.c.created_at.desc())
                .limit(200)
            )
        )
        .mappings()
        .all()
    )
    return {
        "files": [
            {
                "id": str(row["id"]),
                "ownerId": str(row["owner_id"]),
                "name": row["relative_path"],
                "byteSize": row["byte_size"],
                "createdAt": row["created_at"].isoformat(),
            }
            for row in rows
        ]
    }
