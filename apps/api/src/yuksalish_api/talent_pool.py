"""Private reserve records for HR, with atomic resume and metadata changes."""

from dataclasses import dataclass
from datetime import UTC, date, datetime
from io import BytesIO
from typing import Literal
from uuid import UUID, uuid4
from zipfile import BadZipFile, ZipFile

import sqlalchemy as sa
from pydantic import ConfigDict, Field
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.postgresql.dml import Insert
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql.dml import Update

from .access_control import module_permissions_for_user
from .ai_referent_docx_safety import has_disallowed_external_relationships
from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError as Error
from .tables import audit_events, hr_settings, metadata, uuid_type
from .workspace_schemas import ApiModel

MAX_RESUME_BYTES = 10 * 1024 * 1024
PAGE_SIZE = 25
Status = Literal["reserve", "contacted", "archived"]
WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"

candidates = sa.Table(
    "hr_talent_candidates", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("full_name", sa.String(200), nullable=False),
    sa.Column("direction", sa.String(160), nullable=False),
    sa.Column("contact", sa.String(250), nullable=False),
    sa.Column("notes", sa.Text, nullable=False),
    sa.Column("status", sa.String(16), nullable=False),
    sa.Column("received_on", sa.Date, nullable=False),
    sa.Column("resume_name", sa.String(200), nullable=False),
    sa.Column("resume_type", sa.String(100), nullable=False),
    sa.Column("resume_content", sa.LargeBinary, nullable=False),
    sa.Column("revision", sa.Integer, nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
)
SUMMARY = (
    candidates.c.id, candidates.c.full_name, candidates.c.direction, candidates.c.status,
    candidates.c.received_on, candidates.c.updated_at,
)
DETAIL = (*SUMMARY, candidates.c.contact, candidates.c.notes,
          candidates.c.resume_name, candidates.c.revision)


class CandidateFields(ApiModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    full_name: str = Field(min_length=1, max_length=200)
    direction: str = Field(min_length=1, max_length=160)
    contact: str = Field(default="", max_length=250)
    notes: str = Field(default="", max_length=4000)
    status: Status = "reserve"
    received_on: date


class CandidateWrite(CandidateFields):
    revision: int = Field(ge=0, lt=2**31 - 1)


class CandidateSummary(ApiModel):
    id: UUID
    full_name: str
    direction: str
    status: Status
    received_on: date
    updated_at: datetime


class CandidateDetail(CandidateSummary):
    contact: str
    notes: str
    resume_name: str
    revision: int


class CandidateSearch(ApiModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    query: str = Field(default="", max_length=160)
    direction: str = Field(default="", max_length=160)
    status: Status | None = None
    offset: int = Field(default=0, ge=0)


class CandidatePage(ApiModel):
    items: list[CandidateSummary]
    directions: list[str]
    total: int
    offset: int
    limit: int
    can_edit: bool


@dataclass(frozen=True)
class Resume:
    name: str
    content_type: str
    content: bytes


async def rights(connection: AsyncConnection, actor: AuthenticatedUser) -> tuple[bool, bool]:
    if actor.role not in {"admin", "superadmin"}:
        assigned = await connection.scalar(
            sa.select(hr_settings.c.hr_user_id).where(hr_settings.c.id == 1),
        )
        if assigned != actor.id:
            return False, False
    module = (await module_permissions_for_user(connection, actor))["hr"]
    view = module.get("view", False)
    return view, view and module.get("edit", False)


async def require_access(
    connection: AsyncConnection, actor: AuthenticatedUser, *, edit: bool = False,
) -> bool:
    can_view, can_edit = await rights(connection, actor)
    if not can_view or (edit and not can_edit):
        raise Error(403, "Кадровый резерв доступен назначенному кадровику и администраторам")
    return can_edit


def validate_resume(filename: str, content: bytes) -> Resume:
    name = filename.replace(chr(92), "/").rsplit("/", 1)[-1].strip()
    if not name or len(name) > 200 or any(ord(char) < 32 or ord(char) == 127 for char in name):
        raise Error(422, "Проверьте имя файла резюме")
    if len(content) > MAX_RESUME_BYTES:
        raise Error(413, "Резюме должно быть не больше 10 МиБ")
    if name.lower().endswith(".pdf") and content.startswith(b"%PDF-"):
        return Resume(name, PDF, content)
    if name.lower().endswith(".docx") and content.startswith(b"PK\x03\x04"):
        try:
            with ZipFile(BytesIO(content)) as archive:
                entries = archive.infolist()
                names = {entry.filename for entry in entries}
                if (
                    len(names) == len(entries) <= 3000
                    and {"[Content_Types].xml", "word/document.xml"} <= names
                    and sum(entry.file_size for entry in entries) <= 80_000_000
                    and not any(entry.flag_bits & 1 or "vbaproject" in entry.filename.casefold()
                                or "/embeddings/" in entry.filename.casefold()
                                for entry in entries)
                    and not any(entry.filename.casefold().endswith(".rels")
                                and entry.file_size > 65_536 for entry in entries)
                    and not has_disallowed_external_relationships(archive)
                ):
                    return Resume(name, WORD, content)
        except (BadZipFile, NotImplementedError, RuntimeError):
            pass
    raise Error(422, "Прикрепите резюме в формате PDF или DOCX")


async def listing(
    connection: AsyncConnection, actor: AuthenticatedUser, search: CandidateSearch,
) -> CandidatePage:
    can_edit = await require_access(connection, actor)
    query, direction, status = search.query, search.direction, search.status
    filters: list[sa.ColumnElement[bool]] = []
    if query:
        matches = [column.icontains(query, autoescape=True) for column in
                   (candidates.c.full_name, candidates.c.direction, candidates.c.contact)]
        filters.append(sa.or_(*matches))
    if direction:
        filters.append(sa.func.lower(candidates.c.direction) == sa.func.lower(direction))
    if status:
        filters.append(candidates.c.status == status)
    total = await connection.scalar(sa.select(sa.func.count()).select_from(candidates)
                                    .where(*filters)) or 0
    offset = min(search.offset, max(0, (total - 1) // PAGE_SIZE * PAGE_SIZE))
    rows = (await connection.execute(sa.select(*SUMMARY).where(*filters).order_by(
        candidates.c.received_on.desc(), candidates.c.id.desc(),
    ).offset(offset).limit(PAGE_SIZE))).mappings()
    directions = (await connection.scalars(sa.select(sa.func.min(candidates.c.direction))
                  .group_by(sa.func.lower(candidates.c.direction))
                  .order_by(sa.func.lower(candidates.c.direction)))).all()
    return CandidatePage(items=[CandidateSummary.model_validate(row) for row in rows],
                         directions=list(directions), total=total, offset=offset,
                         limit=PAGE_SIZE, can_edit=can_edit)


async def detail(
    connection: AsyncConnection, actor: AuthenticatedUser, identity: UUID,
) -> CandidateDetail:
    await require_access(connection, actor)
    row = (await connection.execute(sa.select(*DETAIL).where(
        candidates.c.id == identity,
    ))).mappings().one_or_none()
    if row is None:
        raise Error(404, "Кандидат не найден")
    return CandidateDetail.model_validate(row)


async def _audit(
    connection: AsyncConnection, actor: AuthenticatedUser, identity: UUID,
    action: str, revision: int,
) -> None:
    if connection.info.get("saas_read_only") is True:
        return
    await connection.execute(audit_events.insert().values(
        id=uuid4(), actor_user_id=actor.id, action=f"hr.talent_{action}",
        target_type="hr_talent_candidate", target_id=identity,
        details={"revision": revision}, created_at=datetime.now(UTC),
    ))


async def save(
    connection: AsyncConnection, actor: AuthenticatedUser, identity: UUID,
    payload: CandidateWrite, resume: Resume | None,
) -> CandidateDetail:
    await require_access(connection, actor, edit=True)
    now = datetime.now(UTC)
    values = payload.model_dump(exclude={"revision"})
    if resume is not None:
        values.update(resume_name=resume.name, resume_type=resume.content_type,
                      resume_content=resume.content)
    values.update(revision=payload.revision + 1, updated_at=now)
    statement: Insert | Update
    if payload.revision == 0:
        if resume is None:
            raise Error(422, "Прикрепите резюме кандидата")
        statement = pg_insert(candidates).values(
            id=identity, created_at=now, **values,
        ).on_conflict_do_nothing(index_elements=[candidates.c.id])
    else:
        statement = candidates.update().where(
            candidates.c.id == identity, candidates.c.revision == payload.revision,
        ).values(**values)
    row = (await connection.execute(statement.returning(*DETAIL))).mappings().one_or_none()
    if row is None:
        raise Error(409, "Запись уже изменилась. Откройте её заново перед сохранением")
    result = CandidateDetail.model_validate(row)
    await _audit(connection, actor, identity, "saved", result.revision)
    return result


async def download(
    connection: AsyncConnection, actor: AuthenticatedUser, identity: UUID, revision: int,
) -> Resume:
    await require_access(connection, actor)
    row = (await connection.execute(sa.select(
        candidates.c.resume_name, candidates.c.resume_type, candidates.c.resume_content,
        candidates.c.revision,
    ).where(candidates.c.id == identity))).mappings().one_or_none()
    if row is None:
        raise Error(404, "Резюме не найдено")
    if row["revision"] != revision:
        raise Error(409, "Резюме изменилось. Откройте карточку заново")
    await _audit(connection, actor, identity, "resume_downloaded", revision)
    return Resume(row["resume_name"], row["resume_type"], row["resume_content"])
