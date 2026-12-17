"""Private trip brief upload, signature confirmation, and immutable documents."""

import asyncio
from typing import Annotated, cast
from urllib.parse import quote
from uuid import UUID
from zipfile import BadZipFile

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import ParseError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncConnection
from starlette.concurrency import run_in_threadpool

from yuksalish_api.access_control import ensure_module_action
from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.events import WorkspaceEventBus
from yuksalish_api.file_preview import OfficePreview, preview_office
from yuksalish_api.object_storage import ObjectStorage, ObjectStorageError
from yuksalish_api.office_pdf_preview import render_word_pdf
from yuksalish_api.repository import get_trip_request
from yuksalish_api.trip_certificate import CertificateState, CertificateWrite, render_certificate
from yuksalish_api.trip_certificate_service import certificate
from yuksalish_api.trip_document_service import (
    MAX_ATTACHMENT_BYTES,
    MAX_SIGNATURE_BYTES,
    DocumentKind,
    confirm_original_signature,
    put_attachment,
    put_employee_signature,
    read_document,
    remove_attachment,
)
from yuksalish_api.workspace_schemas import TripRequestResponse

router = APIRouter(prefix="/trip-requests", tags=["trip-documents"])
User = Annotated[AuthenticatedUser, Depends(require_user)]
Connection = Annotated[AsyncConnection, Depends(get_connection)]
PRIVATE = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
_preview_slots = asyncio.Semaphore(2)


class OriginalSignatureConfirmation(BaseModel):
    confirmed: bool


def _storage(request: Request) -> ObjectStorage:
    return cast(ObjectStorage, request.app.state.object_storage)


async def _body(request: Request, limit: int) -> bytes:
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > limit:
            raise HTTPException(413, "Файл превышает допустимый размер", headers=PRIVATE)
        content.extend(chunk)
    return bytes(content)


def _failure(error: WorkspaceRepositoryError | ObjectStorageError) -> HTTPException:
    if isinstance(error, ObjectStorageError):
        return HTTPException(503, "Хранилище документов недоступно", headers=PRIVATE)
    return HTTPException(error.status_code, error.detail, headers=PRIVATE)


async def _publish(request: Request, request_id: UUID) -> None:
    bus = cast(WorkspaceEventBus, request.app.state.event_bus)
    await bus.publish({"type": "trip.updated", "entityId": str(request_id)})


@router.put("/{request_id}/brief-attachment", response_model=TripRequestResponse)
async def upload_brief_attachment(
    request_id: UUID,
    request: Request,
    user: User,
    connection: Connection,
    file_name: str = Query(alias="fileName", min_length=1, max_length=240),
) -> TripRequestResponse:
    await ensure_module_action(connection, user, "trip_approvals", "edit")
    content = await _body(request, MAX_ATTACHMENT_BYTES)
    try:
        await put_attachment(connection, user, _storage(request), request_id, file_name, content)
        result = await get_trip_request(connection, user, request_id)
    except (WorkspaceRepositoryError, ObjectStorageError) as error:
        raise _failure(error) from error
    await _publish(request, request_id)
    return result


@router.delete("/{request_id}/brief-attachment", response_model=TripRequestResponse)
async def delete_brief_attachment(
    request_id: UUID, request: Request, user: User, connection: Connection,
) -> TripRequestResponse:
    await ensure_module_action(connection, user, "trip_approvals", "edit")
    try:
        await remove_attachment(connection, user, request_id)
        result = await get_trip_request(connection, user, request_id)
    except WorkspaceRepositoryError as error:
        raise _failure(error) from error
    await _publish(request, request_id)
    return result


@router.put("/{request_id}/signature", response_model=TripRequestResponse)
async def upload_employee_signature(
    request_id: UUID, request: Request, user: User, connection: Connection,
) -> TripRequestResponse:
    await ensure_module_action(connection, user, "trip_approvals", "edit")
    content = await _body(request, MAX_SIGNATURE_BYTES)
    try:
        await put_employee_signature(connection, user, _storage(request), request_id, content)
        result = await get_trip_request(connection, user, request_id)
    except (WorkspaceRepositoryError, ObjectStorageError) as error:
        raise _failure(error) from error
    await _publish(request, request_id)
    return result


@router.put("/{request_id}/original-signature", response_model=TripRequestResponse)
async def set_original_signature(
    request_id: UUID, payload: OriginalSignatureConfirmation,
    request: Request, user: User, connection: Connection,
) -> TripRequestResponse:
    await ensure_module_action(connection, user, "trip_approvals", "edit")
    try:
        await confirm_original_signature(
            connection, user, request_id, confirmed=payload.confirmed,
        )
        result = await get_trip_request(connection, user, request_id)
    except WorkspaceRepositoryError as error:
        raise _failure(error) from error
    await _publish(request, request_id)
    return result


@router.get("/{request_id}/brief-attachment/preview", response_model=OfficePreview)
async def preview_brief_attachment(
    request_id: UUID, request: Request, response: Response, user: User, connection: Connection,
    sheet: int = Query(default=0, ge=0), offset: int = Query(default=0, ge=0),
    render: bool = False,
) -> OfficePreview | Response:
    await ensure_module_action(connection, user, "trip_approvals", "view")
    response.headers.update(PRIVATE)
    try:
        async with _preview_slots:
            content, media_type, name = await read_document(
                connection, user, _storage(request), request_id, "attachment",
            )
            if media_type != WORD_MIME:
                raise HTTPException(
                    415, "Предпросмотр текста доступен только для DOCX", headers=PRIVATE,
                )
            if render:
                return await render_word_pdf(request.app.state.settings, name, content)
            return await run_in_threadpool(preview_office, name, content, sheet, offset)
    except (WorkspaceRepositoryError, ObjectStorageError) as error:
        raise _failure(error) from error
    except (ValueError, BadZipFile, KeyError, ParseError, DefusedXmlException) as error:
        raise HTTPException(422, "Документ недоступен для просмотра", headers=PRIVATE) from error


@router.get("/{request_id}/certificate", response_model=CertificateState)
async def read_certificate(
    request_id: UUID, user: User, connection: Connection, response: Response,
) -> CertificateState:
    await ensure_module_action(connection, user, "trip_approvals", "view")
    try:
        _, state = await certificate(connection, user, request_id)
    except WorkspaceRepositoryError as error:
        raise _failure(error) from error
    response.headers.update(PRIVATE)
    return state


@router.put("/{request_id}/certificate", response_model=CertificateState)
async def update_certificate(
    request_id: UUID, payload: CertificateWrite, user: User, connection: Connection,
    response: Response,
) -> CertificateState:
    await ensure_module_action(connection, user, "trip_approvals", "edit")
    try:
        _, state = await certificate(connection, user, request_id, changes=payload)
    except WorkspaceRepositoryError as error:
        raise _failure(error) from error
    response.headers.update(PRIVATE)
    return state


@router.get("/{request_id}/documents/{kind}")
async def download_trip_document(
    request_id: UUID,
    kind: DocumentKind,
    request: Request,
    user: User,
    connection: Connection,
    preview: bool = False,
    revision_id: UUID | None = None,
) -> Response:
    await ensure_module_action(connection, user, "trip_approvals", "view")
    try:
        if kind == "certificate":
            front, state = await certificate(connection, user, request_id)
            content = await run_in_threadpool(render_certificate, front, state.marks)
            if preview:
                return await render_word_pdf(
                    request.app.state.settings, "travel-certificate.docx", content,
                )
            media_type, file_name = WORD_MIME, "Командировочное удостоверение.docx"
        else:
            content, media_type, file_name = await read_document(
                connection, user, _storage(request), request_id, kind, preview=preview,
                **({"revision_id": revision_id} if revision_id else {}),
            )
    except (WorkspaceRepositoryError, ObjectStorageError) as error:
        raise _failure(error) from error
    return Response(content, media_type=media_type, headers={
        **PRIVATE,
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(file_name)}",
    })
