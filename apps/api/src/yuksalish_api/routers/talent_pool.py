"""Authenticated, no-store HR reserve endpoints."""

import asyncio
from collections.abc import AsyncGenerator, Awaitable
from typing import Annotated, TypeVar
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncConnection
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .. import talent_pool as service
from ..auth import AuthenticatedUser, require_user
from ..database import get_connection
from ..errors import WorkspaceRepositoryError

PRIVATE = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
MAX_REQUEST = service.MAX_RESUME_BYTES + 64 * 1024
router = APIRouter(prefix="/hr/talent-pool", tags=["hr-talent-pool"])
User = Annotated[AuthenticatedUser, Depends(require_user)]
Connection = Annotated[AsyncConnection, Depends(get_connection)]
Result = TypeVar("Result")


async def _call(operation: Awaitable[Result]) -> Result:
    try:
        return await operation
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail, headers=PRIVATE) from error


class UploadTooLarge(MultiPartException):
    pass


async def _bounded_stream(request: Request) -> AsyncGenerator[bytes, None]:
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_REQUEST:
            raise UploadTooLarge("Резюме должно быть не больше 10 МиБ")
        yield chunk


@router.post("/search", response_model=service.CandidatePage)
async def listing(
    user: User, connection: Connection, request: Request, response: Response,
) -> service.CandidatePage:
    await _call(service.require_access(connection, user))
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 4096:
            raise HTTPException(413, "Слишком длинный поиск", headers=PRIVATE)
        raw.extend(chunk)
    try:
        search = service.CandidateSearch.model_validate_json(raw)
    except ValidationError as error:
        raise HTTPException(422, "Проверьте условия поиска", headers=PRIVATE) from error
    response.headers.update(PRIVATE)
    return await _call(service.listing(connection, user, search))


@router.get("/{identity}", response_model=service.CandidateDetail)
async def detail(
    identity: UUID, user: User, connection: Connection, response: Response,
) -> service.CandidateDetail:
    response.headers.update(PRIVATE)
    return await _call(service.detail(connection, user, identity))


@router.put("/{identity}", response_model=service.CandidateDetail)
async def save(
    identity: UUID, user: User, connection: Connection, request: Request, response: Response,
) -> service.CandidateDetail:
    await _call(service.require_access(connection, user, edit=True))
    if not request.headers.get("Content-Type", "").lower().startswith("multipart/form-data;"):
        raise HTTPException(415, "Передайте карточку и резюме", headers=PRIVATE)
    try:
        form = await MultiPartParser(
            request.headers, _bounded_stream(request), max_files=1, max_fields=1,
            max_part_size=32 * 1024,
        ).parse()
    except UploadTooLarge as error:
        raise HTTPException(413, error.message, headers=PRIVATE) from error
    except (MultiPartException, ValueError) as error:
        raise HTTPException(422, "Проверьте формат вложения", headers=PRIVATE) from error
    try:
        raw = form.get("candidate")
        file = form.get("resume")
        if not isinstance(raw, str) or (file is not None and not isinstance(file, UploadFile)):
            raise HTTPException(422, "Проверьте карточку кандидата и файл", headers=PRIVATE)
        try:
            payload = service.CandidateWrite.model_validate_json(raw)
        except ValidationError as error:
            raise HTTPException(
                422, "Проверьте ФИО, направление, дату и длину полей", headers=PRIVATE,
            ) from error
        resume = None
        if isinstance(file, UploadFile):
            resume = await _call_resume(file)
        result = await _call(service.save(connection, user, identity, payload, resume))
        response.headers.update(PRIVATE)
        return result
    finally:
        await form.close()


async def _call_resume(file: UploadFile) -> service.Resume:
    data = await file.read(service.MAX_RESUME_BYTES + 1)
    try:
        return await asyncio.to_thread(service.validate_resume, file.filename or "", data)
    except WorkspaceRepositoryError as error:
        raise HTTPException(error.status_code, error.detail, headers=PRIVATE) from error


@router.get("/{identity}/resume")
async def download(
    identity: UUID, user: User, connection: Connection, revision: int = Query(ge=1),
) -> Response:
    resume = await _call(service.download(connection, user, identity, revision))
    extension = ".pdf" if resume.content_type == service.PDF else ".docx"
    return Response(resume.content, media_type=resume.content_type, headers={
        **PRIVATE, "Content-Disposition": f'attachment; filename="resume{extension}"; '
        f"filename*=UTF-8''{quote(resume.name, safe='')}",
    })
