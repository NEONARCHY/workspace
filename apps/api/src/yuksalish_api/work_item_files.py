"""Private task and project file listings shared by the web app and the connector."""

from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from sqlalchemy import BigInteger, String, cast, column, func, select, true, union_all
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql import Subquery

from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError
from .project_hub_service import (
    _can_view_project,
    project_can_edit,
    require_portfolio_project,
)
from .repository import _task_access_row
from .tables import attachments, project_document_imports
from .workspace_schemas import ApiModel

FileOwnerType = Literal["task", "project"]
FILE_MODULES = {"task": "tasks", "project": "project_hub"}


@dataclass(frozen=True)
class FileTarget:
    kind: FileOwnerType
    id: UUID
    title: str
    can_upload: bool
    include_archive: bool = False


class WorkItemFile(ApiModel):
    id: UUID
    name: str
    content_type: str
    byte_size: int


class WorkItemFilesPage(ApiModel):
    title: str
    can_upload: bool
    items: list[WorkItemFile]
    next_offset: int | None


@dataclass(frozen=True)
class StoredWorkItemFile:
    file: WorkItemFile
    storage_key: str


async def resolve_file_target(
    connection: AsyncConnection, user: AuthenticatedUser, kind: FileOwnerType, owner_id: UUID,
    *, allow_upload: bool,
) -> FileTarget:
    if kind == "project":
        project = await require_portfolio_project(connection, user, owner_id)
        return FileTarget(
            kind, owner_id, project["title"], allow_upload and project_can_edit(user, project),
            await _can_view_project(connection, user, project),
        )

    if allow_upload:
        try:
            row = await _task_access_row(connection, user, owner_id, edit=True)
            return FileTarget(kind, owner_id, row["title"], True)
        except WorkspaceRepositoryError as error:
            if error.status_code != 403:
                raise
    row = await _task_access_row(connection, user, owner_id)
    return FileTarget(kind, owner_id, row["title"], False)


def _file_rows(target: FileTarget) -> Subquery:
    attached = select(
        cast(attachments.c.id, String).label("id"),
        attachments.c.file_name.label("name"),
        attachments.c.content_type,
        attachments.c.byte_size,
        attachments.c.storage_key,
    ).where(
        attachments.c.owner_type == target.kind,
        attachments.c.owner_id == target.id,
    )
    if not target.include_archive:
        return attached.subquery()

    archive = project_document_imports
    files = func.jsonb_array_elements(archive.c.documents).table_valued(
        column("value", JSONB)
    ).render_derived()
    document = files.c.value
    # Published import source files are still stored under the existing project archive.
    imported = select(
        document["id"].astext.label("id"),
        document["name"].astext.label("name"),
        document["mime_type"].astext.label("content_type"),
        cast(document["size"].astext, BigInteger).label("byte_size"),
        document["storage_key"].astext.label("storage_key"),
    ).select_from(archive.join(files, true())).where(
        archive.c.project_id == target.id,
        archive.c.state == "published",
    )
    return union_all(attached, imported).subquery()


async def list_work_item_files(
    connection: AsyncConnection, target: FileTarget, *, offset: int, limit: int,
) -> WorkItemFilesPage:
    rows = _file_rows(target)
    result = (await connection.execute(
        select(rows.c.id, rows.c.name, rows.c.content_type, rows.c.byte_size)
        .order_by(rows.c.name, rows.c.id).offset(offset).limit(limit + 1)
    )).mappings().all()
    return WorkItemFilesPage(
        title=target.title, can_upload=target.can_upload,
        items=[WorkItemFile.model_validate(dict(row)) for row in result[:limit]],
        next_offset=offset + limit if len(result) > limit else None,
    )


async def get_work_item_file(
    connection: AsyncConnection, target: FileTarget, file_id: UUID,
) -> StoredWorkItemFile:
    rows = _file_rows(target)
    row = (await connection.execute(
        select(rows).where(rows.c.id == str(file_id)).limit(1)
    )).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Attachment was not found")
    return StoredWorkItemFile(WorkItemFile.model_validate(dict(row)), row["storage_key"])
