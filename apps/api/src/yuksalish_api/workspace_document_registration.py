"""Manual registration for a customer organization's document registry."""

import hashlib
import json
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import UTC, datetime, time
from mimetypes import guess_type
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import insert, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from .access_control import ensure_module_action
from .ai_referent_files_service import safe_relative_path
from .auth import AuthenticatedUser
from .incoming_document_schemas import IncomingDocumentDetail, RegisterDocument
from .incoming_document_service import (
    WORKSPACE_AGENT,
    WORKSPACE_PACKET,
    WORKSPACE_SOURCES,
    get_document,
)
from .object_storage import ObjectStorage, ObjectStorageError
from .saas_access import settings_from_connection
from .saas_policy import TenantWriteDisabled
from .tables import (
    ai_referent_agents,
    ai_referent_files,
    ai_referent_incoming_letters,
    audit_events,
)

MAX_REGISTRATION_FILES = 10
MAX_REGISTRATION_BYTES = 25 * 1024 * 1024


@dataclass(frozen=True, slots=True)
class RegistrationFile:
    name: str
    content: bytes
    sha256: str = field(init=False)
    content_type: str = field(init=False)

    def __post_init__(self) -> None:
        if "/" in self.name or not self.name.isprintable() or not self.name.strip():
            raise HTTPException(422, "Недопустимое имя файла.")
        safe_relative_path(self.name)
        if not self.content:
            raise HTTPException(422, "Пустой файл.")
        object.__setattr__(self, "sha256", hashlib.sha256(self.content).hexdigest())
        content_type = guess_type(self.name)[0] or "application/octet-stream"
        object.__setattr__(self, "content_type", content_type)


async def ensure_registration_access(connection: AsyncConnection, user: AuthenticatedUser) -> None:
    settings = settings_from_connection(connection)
    if settings is None or not settings.saas_enabled:
        raise HTTPException(404, "Ручная регистрация недоступна.")
    await ensure_module_action(connection, user, "incoming_letters", "create")


async def register_document(
    connection: AsyncConnection, user: AuthenticatedUser, storage: ObjectStorage,
    payload: RegisterDocument, files: list[RegistrationFile],
) -> IncomingDocumentDetail:
    """Persist a registration after the caller authorizes it and bounds the upload."""
    file_versions = [(item.name, item.sha256) for item in files]
    if len(set(file_versions)) != len(file_versions):
        raise HTTPException(422, "Уберите повторяющиеся файлы.")
    fingerprint = hashlib.sha256(json.dumps(
        [payload.model_dump(mode="json"), file_versions], ensure_ascii=False,
    ).encode()).hexdigest()
    now = datetime.now(UTC)
    registration_time = datetime.combine(payload.registration_date, time.min, UTC)
    external_id = f"{user.id}:{payload.operation_id}"
    registry = ai_referent_incoming_letters
    stored: list[str] = []
    commit_started = False

    try:
        await connection.execute(pg_insert(ai_referent_agents).values(
            agent_id=WORKSPACE_AGENT, display_name="Workspace", created_at=now,
            updated_at=now, last_seen_at=now,
        ).on_conflict_do_nothing(index_elements=[ai_referent_agents.c.agent_id]))
        # Reserve the operation in PostgreSQL before writing any objects. Concurrent
        # requests wait on this index and only the winning transaction writes files.
        source_id = await connection.scalar(pg_insert(registry).values(
            id=uuid4(), agent_id=WORKSPACE_AGENT, external_id=external_id,
            sequence_number=str(payload.operation_id)[:32],
            platform_incoming_number=payload.number, sender_organization=payload.counterparty,
            subject=payload.subject, platform_incoming_date=payload.registration_date,
            received_at=registration_time, registered_at=registration_time, status="registered",
            has_attachments=bool(files), attachments_count=len(files),
            main_document_filename=files[0].name if files else "",
            source=WORKSPACE_SOURCES[payload.direction], payload_sha256=fingerprint,
            revision=1, created_at=now, updated_at=now,
        ).on_conflict_do_nothing(constraint="uq_ai_incoming_agent_external").returning(registry.c.id))
        if source_id is None:
            previous = (await connection.execute(
                select(registry.c.id, registry.c.payload_sha256).where(
                    registry.c.agent_id == WORKSPACE_AGENT, registry.c.external_id == external_id,
                ),
            )).one()
            if previous.payload_sha256 != fingerprint:
                raise HTTPException(409, "Номер операции уже использован. Повторите сохранение.")
            return await get_document(connection, user, previous.id)

        for item in files:
            file_id = uuid4()
            key = f"workspace-documents/{source_id}/{file_id}"
            stored.append(key)
            await storage.put(key, item.content, item.content_type)
            await connection.execute(insert(ai_referent_files).values(
                id=file_id, kind=WORKSPACE_PACKET, owner_id=source_id, relative_path=item.name,
                storage_key=key, sha256=item.sha256, byte_size=len(item.content),
                content_type=item.content_type, created_at=now,
            ))
        await connection.execute(insert(audit_events).values(
            id=uuid4(), actor_user_id=user.id, action="incoming_document.registered",
            target_type="incoming_document", target_id=source_id,
            details={"direction": payload.direction, "number": payload.number},
            created_at=now,
        ))
        result = await get_document(connection, user, source_id)
        # Ambiguous commit failures retain objects for a safe idempotent retry.
        commit_started = True
        await connection.commit()
        return result
    except TenantWriteDisabled:
        commit_started = False
        raise
    except ObjectStorageError as error:
        raise HTTPException(503, "Хранилище недоступно. Письмо не зарегистрировано.") from error
    finally:
        if not commit_started:
            try:
                await connection.rollback()
            finally:
                for key in stored:
                    with suppress(ObjectStorageError):
                        await storage.discard_uncommitted_document(key)
