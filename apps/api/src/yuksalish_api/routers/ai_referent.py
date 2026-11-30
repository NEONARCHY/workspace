import asyncio
import hashlib
import secrets
from datetime import UTC, datetime
from io import BytesIO
from typing import Annotated, Literal, cast
from urllib.parse import quote
from uuid import UUID
from zipfile import BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import ParseError
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncConnection

from yuksalish_api.access_control import ensure_module_action
from yuksalish_api.ai_referent_authority import (
    read_authority_status,
    require_workspace_write,
)
from yuksalish_api.ai_referent_configuration_schemas import (
    ReviewerConfigurationResponse,
    ReviewerConfigurationUpdate,
    ReviewerRuntimeAcknowledgement,
)
from yuksalish_api.ai_referent_configuration_service import (
    acknowledge_configuration,
    read_configuration,
    require_configuration_admin,
    save_configuration,
)
from yuksalish_api.ai_referent_files_service import read_limited_packet
from yuksalish_api.ai_referent_incoming_access import (
    IncomingAccessConfiguration,
    IncomingAccessRule,
    IncomingAccessUpdate,
    IncomingVisibility,
    incoming_visibility,
    read_incoming_access,
    save_incoming_access,
)
from yuksalish_api.ai_referent_incoming_service import (
    latest_journal,
    load_incoming_letters,
    save_journal_metadata,
    sync_incoming_letters,
)
from yuksalish_api.ai_referent_schemas import (
    AIReferentActionRequest,
    AIReferentIncomingRegistryResponse,
    AIReferentIncomingSyncRequest,
    AIReferentIncomingSyncResponse,
    AIReferentJournalResponse,
    AIReferentLetterResponse,
    AIReferentRegistryResponse,
    AIReferentStatus,
    AIReferentWorkflowKind,
    CreateAIReferentLetterRequest,
    OfflineAuthorityStatus,
    UpdateAIReferentLetterRequest,
)
from yuksalish_api.ai_referent_service import (
    AIReferentServiceError,
    act_on_letter,
    create_letter,
    load_letter,
    load_letters,
    update_letter,
)
from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.file_preview import OfficePreview, preview_office
from yuksalish_api.object_storage import ObjectStorage, ObjectStorageError
from yuksalish_api.office_pdf_preview import render_word_pdf

router = APIRouter(prefix="/ai-referent", tags=["ai-referent"])
_local_preview_slots = asyncio.Semaphore(2)


@router.post("/file-preview", response_model=OfficePreview)
async def preview_local_file(
    request: Request,
    response: Response,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    file_name: Annotated[str, Query(alias="fileName", min_length=1, max_length=500)],
    sheet: Annotated[int, Query(ge=0, le=1000)] = 0,
    offset: Annotated[int, Query(ge=0, le=150000)] = 0,
    render: bool = False,
) -> OfficePreview | Response:
    """Read an unsaved document without creating letters, files or robot jobs."""
    await ensure_module_action(connection, current_user, "ai_referent", "view")
    response.headers["Cache-Control"] = "private, no-store"
    try:
        async with _local_preview_slots:
            content = await read_limited_packet(request.stream(), 25 * 1024 * 1024)
            if render and file_name.lower().endswith((".doc", ".docx")):
                return await render_word_pdf(request.app.state.settings, file_name, content)
            return await asyncio.to_thread(preview_office, file_name, content, sheet, offset)
    except (ValueError, BadZipFile, ParseError, DefusedXmlException, KeyError) as error:
        raise HTTPException(422, "Документ недоступен для просмотра. Скачайте оригинал.") from error


@router.get("/visibility", response_model=IncomingVisibility)
async def get_visibility(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> IncomingVisibility:
    return await incoming_visibility(connection, current_user)


@router.get("/incoming-access", response_model=IncomingAccessConfiguration)
async def get_incoming_access(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> IncomingAccessConfiguration:
    return await read_incoming_access(connection, current_user)


@router.put("/incoming-access/{user_id}", response_model=IncomingAccessRule)
async def put_incoming_access(
    user_id: UUID,
    payload: IncomingAccessUpdate,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> IncomingAccessRule:
    # Workspace-only viewing preference: no robot reconfiguration or mail mutation.
    return await save_incoming_access(connection, current_user, user_id, payload)


@router.get("/authority", response_model=OfflineAuthorityStatus)
async def get_authority_status(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> OfflineAuthorityStatus:
    await ensure_module_action(connection, current_user, "ai_referent", "view")
    result = await read_authority_status(connection)
    result.mailing_enabled = request.app.state.settings.ai_referent_mailing_enabled
    return result


def _translate(error: AIReferentServiceError) -> HTTPException:
    return HTTPException(status_code=error.status_code, detail=error.detail)


def _storage(request: Request) -> ObjectStorage:
    return cast(ObjectStorage, request.app.state.object_storage)


async def require_agent_token(
    request: Request,
    supplied: Annotated[str | None, Header(alias="X-AI-Referent-Agent-Token")] = None,
) -> None:
    expected = request.app.state.settings.ai_referent_agent_token.get_secret_value()
    if not expected:
        raise HTTPException(status_code=503, detail="Синхронизация AI Referent не настроена.")
    if not supplied or not secrets.compare_digest(expected, supplied):
        raise HTTPException(status_code=401, detail="Недействительный ключ агента.")


@router.get("/configuration", response_model=ReviewerConfigurationResponse)
async def get_configuration(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ReviewerConfigurationResponse:
    require_configuration_admin(current_user)
    return await read_configuration(connection)


@router.put(
    "/configuration", response_model=ReviewerConfigurationResponse,
    dependencies=[Depends(require_workspace_write)],
)
async def put_configuration(
    payload: ReviewerConfigurationUpdate,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ReviewerConfigurationResponse:
    return await save_configuration(connection, current_user, payload)


@router.get("/reviewers", response_model=ReviewerConfigurationResponse)
async def get_reviewer_choices(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ReviewerConfigurationResponse:
    result = await read_configuration(connection)
    result.reviewers = [
        item.model_copy(update={"telegram_id": None})
        for item in result.reviewers
        if item.can_approve
    ]
    result.runtimes = []
    return result


@router.get(
    "/agent/configuration",
    response_model=ReviewerConfigurationResponse,
    dependencies=[Depends(require_agent_token)],
)
async def get_agent_configuration(
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> ReviewerConfigurationResponse:
    return await read_configuration(connection)


@router.post(
    "/agent/configuration:ack",
    status_code=204,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def post_configuration_ack(
    payload: ReviewerRuntimeAcknowledgement,
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    await acknowledge_configuration(connection, payload)
    return Response(status_code=204)


@router.post(
    "/agent/incoming:sync",
    response_model=AIReferentIncomingSyncResponse,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def post_incoming_sync(
    payload: AIReferentIncomingSyncRequest,
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AIReferentIncomingSyncResponse:
    return await sync_incoming_letters(connection, payload)


@router.put(
    "/agent/journal",
    response_model=AIReferentJournalResponse,
    dependencies=[Depends(require_agent_token), Depends(require_workspace_write)],
)
async def put_incoming_journal(
    request: Request,
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    agent_id: Annotated[
        str,
        Query(alias="agentId", min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_.-]+$"),
    ],
    agent_name: Annotated[str, Query(alias="agentName", min_length=1, max_length=200)],
    file_name: Annotated[
        str, Query(alias="fileName", min_length=1, max_length=255)
    ] = "register.xlsx",
    updated_at: Annotated[datetime | None, Query(alias="updatedAt")] = None,
) -> AIReferentJournalResponse:
    clean_agent_name = agent_name.strip()
    clean_file_name = file_name.strip()
    if not clean_agent_name or not clean_file_name:
        raise HTTPException(status_code=422, detail="Имя агента и файла обязательны.")
    if not clean_file_name.lower().endswith(".xlsx"):
        raise HTTPException(status_code=415, detail="Ожидается Excel-журнал XLSX.")
    limit = request.app.state.settings.ai_referent_journal_max_bytes
    content = bytearray()
    async for chunk in request.stream():
        content.extend(chunk)
        if len(content) > limit:
            raise HTTPException(status_code=413, detail="Excel-журнал превышает допустимый размер.")
    try:
        with ZipFile(BytesIO(content)) as workbook:
            names = set(workbook.namelist())
    except BadZipFile as error:
        raise HTTPException(
            status_code=422,
            detail="Файл не является корректным XLSX-журналом.",
        ) from error
    if "[Content_Types].xml" not in names or "xl/workbook.xml" not in names:
        raise HTTPException(status_code=422, detail="Файл не является корректным XLSX-журналом.")
    stored_at = updated_at or datetime.now(UTC)
    if stored_at.tzinfo is None:
        stored_at = stored_at.replace(tzinfo=UTC)
    digest = hashlib.sha256(content).hexdigest()
    content_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    storage_key = f"ai-referent/journals/{agent_id}/register.xlsx"
    storage = _storage(request)
    try:
        await storage.put(storage_key, bytes(content), content_type)
        await save_journal_metadata(
            connection,
            agent_id=agent_id,
            agent_name=clean_agent_name,
            storage_key=storage_key,
            file_name=clean_file_name,
            content_type=content_type,
            byte_size=len(content),
            sha256=digest,
            updated_at=stored_at,
        )
    except ObjectStorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return AIReferentJournalResponse(
        available=True,
        file_name=clean_file_name,
        byte_size=len(content),
        sha256=digest,
        updated_at=stored_at,
        agent_name=clean_agent_name,
    )


@router.get("/incoming", response_model=AIReferentIncomingRegistryResponse)
async def get_incoming_letters(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    query: Annotated[str, Query(max_length=200)] = "",
    status: Annotated[str | None, Query(max_length=64)] = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 100,
    category: Annotated[str, Query(pattern="^(all|registered|attention|attachments)$")] = "all",
) -> AIReferentIncomingRegistryResponse:
    return await load_incoming_letters(
        connection,
        current_user,
        query=query,
        status=status,
        offset=offset,
        limit=limit,
        category=category,
    )


@router.get("/journal/latest")
async def get_latest_journal(
    request: Request,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    try:
        metadata = await latest_journal(connection, current_user)
        content = await _storage(request).get(metadata["journal_storage_key"])
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except ObjectStorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    file_name = metadata["journal_file_name"] or "register.xlsx"
    return Response(
        content=content,
        media_type=metadata["journal_content_type"] or "application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(file_name)}",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/signature-inbox", response_model=AIReferentRegistryResponse)
async def get_signature_inbox(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    response: Response,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AIReferentRegistryResponse:
    response.headers["Cache-Control"] = "private, no-store"
    return await load_letters(
        connection, current_user, awaiting_my_signature=True, offset=offset, limit=20,
    )


@router.get("/letters", response_model=AIReferentRegistryResponse)
async def get_letters(
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    query: Annotated[str, Query(max_length=200)] = "",
    status: AIReferentStatus | None = None,
    workflow_kind: AIReferentWorkflowKind | None = None,
    participation: Literal["all", "mine"] = "all",
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AIReferentRegistryResponse:
    return await load_letters(
        connection, current_user, query=query, status=status,
        workflow_kind=workflow_kind, participation=participation, offset=offset, limit=limit
    )


@router.get("/letters/{letter_id}", response_model=AIReferentLetterResponse)
async def get_letter(
    letter_id: UUID,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AIReferentLetterResponse:
    try:
        return await load_letter(connection, current_user, letter_id)
    except AIReferentServiceError as error:
        raise _translate(error) from error


@router.post(
    "/letters", response_model=AIReferentLetterResponse, status_code=201,
    dependencies=[Depends(require_workspace_write)],
)
async def post_letter(
    request: Request,
    payload: CreateAIReferentLetterRequest,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AIReferentLetterResponse:
    if (payload.mailing_recipients is not None
            and not request.app.state.settings.ai_referent_mailing_enabled):
        raise HTTPException(409, "Рассылки пока отключены на сервере.")
    try:
        result = await create_letter(connection, current_user, payload)
    except AIReferentServiceError as error:
        raise _translate(error) from error
    await request.app.state.event_bus.publish(
        {"type": "ai_referent.created", "entityId": result.id}
    )
    return result


@router.patch(
    "/letters/{letter_id}", response_model=AIReferentLetterResponse,
    dependencies=[Depends(require_workspace_write)],
)
async def patch_letter(
    request: Request,
    letter_id: UUID,
    payload: UpdateAIReferentLetterRequest,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AIReferentLetterResponse:
    try:
        result = await update_letter(
            connection, current_user, letter_id, payload,
            mailing_enabled=request.app.state.settings.ai_referent_mailing_enabled,
        )
    except AIReferentServiceError as error:
        raise _translate(error) from error
    await request.app.state.event_bus.publish(
        {"type": "ai_referent.updated", "entityId": result.id}
    )
    return result


@router.post(
    "/letters/{letter_id}/actions", response_model=AIReferentLetterResponse,
    dependencies=[Depends(require_workspace_write)],
)
async def post_letter_action(
    request: Request,
    letter_id: UUID,
    payload: AIReferentActionRequest,
    current_user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> AIReferentLetterResponse:
    try:
        result = await act_on_letter(connection, current_user, letter_id, payload)
    except AIReferentServiceError as error:
        raise _translate(error) from error
    await request.app.state.event_bus.publish(
        {"type": "ai_referent.updated", "entityId": result.id}
    )
    return result
