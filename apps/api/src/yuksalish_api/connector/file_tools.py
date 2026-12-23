"""Bounded, consented file reads and token-free links to the Workspace web app."""

import asyncio
from io import BytesIO
from pathlib import PurePath
from typing import TYPE_CHECKING, cast
from urllib.parse import urlencode
from uuid import UUID
from zipfile import BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import ParseError
from pypdf import PdfReader
from pypdf.errors import PyPdfError

from ..file_preview import preview_office
from ..object_storage import ObjectStorage
from ..saas_policy import tenant_can_write
from ..work_item_files import (
    FILE_MODULES,
    FileOwnerType,
    FileTarget,
    WorkItemFile,
    get_work_item_file,
    list_work_item_files,
    resolve_file_target,
)
from .contracts import FILE_METHOD_SCOPES, FILE_OWNER_SCOPES, JsonDict, obj

if TYPE_CHECKING:
    from .read_model import ReadModel

MAX_BYTES = 5 * 1024 * 1024
MAX_OFFICE_EXPANDED_BYTES = 16 * 1024 * 1024
TEXT_LIMIT = 20_000
TEXT_TYPES = {".txt", ".csv", ".tsv", ".md", ".log"}
OFFICE_TYPES = {".docx", ".xlsx"}


def _browser_link(
    model: "ReadModel", target: FileTarget, operation: str, file_id: UUID | None = None,
) -> str:
    values = {"workspaceFiles": operation, "ownerType": target.kind, "ownerId": str(target.id)}
    if file_id is not None:
        values["fileId"] = str(file_id)
    return model.settings.connector_issuer + "/#" + urlencode(values)


def _file_summary(model: "ReadModel", target: FileTarget, file: WorkItemFile) -> JsonDict:
    return obj({
        **file.model_dump(mode="json", by_alias=True),
        "downloadUrl": _browser_link(model, target, "download", file.id),
    })


def _extract(name: str, content: bytes, offset: int, sheet_index: int) -> JsonDict:
    suffix = PurePath(name).suffix.lower()
    truncated = False
    next_offset = None
    sheet_names: list[str] = []
    if suffix == ".pdf":
        if not content.startswith(b"%PDF-"):
            raise ValueError("Invalid PDF")
        reader = PdfReader(BytesIO(content))
        if reader.is_encrypted:
            raise ValueError("Encrypted PDF")
        pages = reader.pages
        text = (pages[offset].extract_text() or "") if offset < len(pages) else ""
        next_offset = offset + 1 if offset + 1 < len(pages) else None
        truncated = len(text) > TEXT_LIMIT
        text = text[:TEXT_LIMIT]
    elif suffix in OFFICE_TYPES:
        with ZipFile(BytesIO(content)) as package:
            if sum(item.file_size for item in package.infolist()) > MAX_OFFICE_EXPANDED_BYTES:
                return _unread("too_large")
        preview = preview_office(name, content, sheet_index, offset if suffix == ".xlsx" else 0)
        truncated = preview.truncated
        if suffix == ".docx":
            text = "\n".join(
                block.text if block.kind == "paragraph" else
                "\n".join("\t".join(row) for row in block.rows)
                for block in preview.blocks
            )
            next_offset = offset + TEXT_LIMIT if offset + TEXT_LIMIT < len(text) else None
            text = text[offset:offset + TEXT_LIMIT]
        else:
            sheet_names = preview.sheets[:100]
            truncated |= len(preview.sheets) > len(sheet_names)
            lines: list[str] = []
            length = 0
            for row in preview.rows:
                line = "\t".join(row)
                if lines and length + len(line) + 1 > TEXT_LIMIT:
                    break
                truncated |= len(line) > TEXT_LIMIT
                lines.append(line[:TEXT_LIMIT])
                length += len(lines[-1]) + 1
            text = "\n".join(lines)
            end = offset + len(lines)
            next_offset = end if lines and end < preview.total_rows else None
    else:
        text = content.decode("utf-8-sig")
        if "\x00" in text:
            raise ValueError("Invalid UTF-8 text")
        next_offset = offset + TEXT_LIMIT if offset + TEXT_LIMIT < len(text) else None
        text = text[offset:offset + TEXT_LIMIT]
    return obj({
        "status": "ok" if text.strip() else "empty", "text": text,
        "nextOffset": next_offset, "truncated": truncated, "sheets": sheet_names,
    })


def _unread(status: str) -> JsonDict:
    return {"status": status, "text": "", "nextOffset": None, "truncated": False, "sheets": []}


async def query_files(
    model: "ReadModel", method: str, query: JsonDict, storage: ObjectStorage | None,
) -> JsonDict:
    from .read_model import ConnectorError

    kind = cast(FileOwnerType, query["ownerType"])
    module = FILE_MODULES[kind]
    model.demand([FILE_METHOD_SCOPES[method], FILE_OWNER_SCOPES[kind]], module)
    upload = method == "open_file_upload"
    allow_upload = upload and model.can(module, "edit") and tenant_can_write(model.settings, module)
    target = await resolve_file_target(
        model.c, model.user, kind, UUID(str(query["ownerId"])), allow_upload=allow_upload,
    )
    if upload:
        if not target.can_upload:
            raise ConnectorError(403, "permission_denied", "Загрузка в этот объект недоступна.")
        return obj({"data": {"title": target.title, "uploadUrl": _browser_link(
            model, target, "upload",
        )}})
    offset = cast(int, query.get("offset", 0))
    if method == "list_files":
        page = await list_work_item_files(
            model.c, target, offset=offset, limit=cast(int, query.get("limit", 25)),
        )
        return obj({"data": {
            "title": page.title,
            "items": [_file_summary(model, target, file) for file in page.items],
            "nextOffset": page.next_offset,
        }})
    stored = await get_work_item_file(model.c, target, UUID(str(query["fileId"])))
    suffix = PurePath(stored.file.name).suffix.lower()
    if suffix not in TEXT_TYPES | OFFICE_TYPES | {".pdf"}:
        content_result = _unread("unsupported")
    elif stored.file.byte_size > MAX_BYTES:
        content_result = _unread("too_large")
    else:
        if storage is None:
            raise ConnectorError(503, "temporarily_unavailable", "Хранилище недоступно.")
        content = await storage.get(
            stored.storage_key,
            max_bytes=MAX_BYTES + 1,
        )
        if len(content) > MAX_BYTES:
            content_result = _unread("too_large")
        else:
            try:
                content_result = await asyncio.to_thread(
                    _extract, stored.file.name, content, offset,
                    cast(int, query.get("sheetIndex", 0)),
                )
            except (ValueError, PyPdfError, BadZipFile, DefusedXmlException, ParseError, KeyError):
                content_result = _unread("unreadable")
    return obj({"data": {"file": _file_summary(model, target, stored.file), **content_result}})
