# ruff: noqa: RUF001
"""Read the current original of an assigned approval without running the signing robot."""

import asyncio
from base64 import b64encode
from contextlib import suppress
from hashlib import sha256
from io import BytesIO
from pathlib import PurePath
from urllib.parse import urlencode
from uuid import UUID
from zipfile import BadZipFile

from pydantic import Field
from pypdf import PdfReader
from pypdf.errors import PyPdfError
from sqlalchemy import select

from ..ai_referent_service import AIReferentServiceError
from ..office_pdf_preview import render_word_pdf
from ..project_import_documents import MAX_FILE_BYTES
from ..settings import Settings
from ..tables import ai_referent_letters, attachments
from .action_types import ActionContext, ToolInput
from .config import ConnectorSettings
from .contracts import JsonDict, obj

TOOL_NAME = "open_referent_signature_original"
SCOPE = "workspace.referent.signatures.content.read"
UI_URI = "ui://yuksalish/signature-original"
UI_MIME = "text/html;profile=mcp-app"
_PREVIEW_SLOTS = asyncio.Semaphore(2)
_TEXT_LIMIT = 12000
_MAX_PAGE_BYTES = 2 * 1024 * 1024


class SignatureOriginalInput(ToolInput):
    letter_id: UUID
    expected_revision: int = Field(ge=1)
    page: int = Field(default=1, ge=1, le=100)


def review_url(settings: Settings, letter_id: str) -> str:
    if not isinstance(settings, ConnectorSettings) or not settings.connector_issuer:
        raise AIReferentServiceError(503, "Адрес Workspace для открытия писем не настроен.")
    return settings.oauth_issuer + "?" + urlencode({
        "mobileEmbedded": "1", "mobileModule": "ai_referent", "mobileEntity": letter_id,
    })


def page_text(pdf: bytes, page: int) -> tuple[int, str]:
    reader = PdfReader(BytesIO(pdf))
    page_count = len(reader.pages)
    if not 1 <= page_count <= 100 or page > page_count:
        raise AIReferentServiceError(422, "Эта страница недоступна. Откройте письмо в Workspace.")
    return page_count, reader.pages[page - 1].extract_text() or ""


async def page_image(pdf: bytes, page: int) -> bytes:
    process = await asyncio.create_subprocess_exec(
        "pdftoppm", "-f", str(page), "-l", str(page),
        "-scale-to", "1600", "-jpeg", "-singlefile", "-",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        image, _ = await process.communicate(pdf)
    finally:
        if process.returncode is None:
            with suppress(ProcessLookupError):
                process.kill()
            await process.communicate()
    if process.returncode or not image.startswith(b"\xff\xd8") or len(image) > _MAX_PAGE_BYTES:
        raise AIReferentServiceError(503, "Страницу не удалось открыть. Повторите попытку.")
    return image


async def open_signature_original(ctx: ActionContext, params: SignatureOriginalInput) -> JsonDict:
    await ctx.require("ai_referent", "approve")
    letters = ai_referent_letters
    letter = (await ctx.connection.execute(
        select(letters.c.revision, letters.c.subject).where(
            letters.c.id == params.letter_id,
            letters.c.reviewer_user_id == ctx.user.id,
            letters.c.status == "pending_review",
            letters.c.final_pdf_file_id.is_(None),
        ),
    )).mappings().one_or_none()
    if letter is None:
        raise AIReferentServiceError(404, "Письмо не ожидает вашего решения.")
    if letter["revision"] != params.expected_revision:
        raise AIReferentServiceError(
            409, "Письмо изменилось. Обновите очередь и откройте его снова.",
        )
    original = (await ctx.connection.execute(
        select(attachments.c.file_name, attachments.c.storage_key, attachments.c.sha256,
               attachments.c.byte_size)
        .where(
            attachments.c.owner_type == "ai_referent_letter",
            attachments.c.owner_id == params.letter_id,
            attachments.c.document_role == "primary",
        )
        .order_by(attachments.c.created_at.desc(), attachments.c.id)
        .limit(1),
    )).mappings().one_or_none()
    if original is None or PurePath(original["file_name"]).suffix.lower() != ".docx":
        raise AIReferentServiceError(404, "Оригинал DOCX не найден.")
    if not 0 < original["byte_size"] <= MAX_FILE_BYTES:
        raise AIReferentServiceError(422, "Размер оригинала превышает предел просмотра.")
    try:
        async with asyncio.timeout(23), _PREVIEW_SLOTS:
            content = await ctx.storage.get(original["storage_key"], max_bytes=MAX_FILE_BYTES)
            if sha256(content).hexdigest() != original["sha256"]:
                raise AIReferentServiceError(503, "Контрольная сумма оригинала не совпала.")
            preview = await render_word_pdf(ctx.settings, original["file_name"], content)
            pdf = bytes(preview.body)
            page_count, text = await asyncio.to_thread(page_text, pdf, params.page)
            image = await page_image(pdf, params.page)
    except TimeoutError as error:
        raise AIReferentServiceError(504, "Просмотр занял слишком много времени.") from error
    except (ValueError, BadZipFile, PyPdfError) as error:
        raise AIReferentServiceError(422, "Оригинал не удалось прочитать.") from error
    except OSError as error:
        raise AIReferentServiceError(503, "Просмотр письма временно недоступен.") from error

    return obj({
        "letterId": str(params.letter_id), "revision": params.expected_revision,
        "subject": letter["subject"], "fileName": original["file_name"],
        "page": params.page, "pageCount": page_count,
        "text": text[:_TEXT_LIMIT], "textTruncated": len(text) > _TEXT_LIMIT,
        "reviewUrl": review_url(ctx.settings, str(params.letter_id)),
        "pageJpeg": b64encode(image).decode("ascii"),
    })
