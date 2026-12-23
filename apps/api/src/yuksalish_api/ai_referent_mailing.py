"""Official mailing recipients and their fenced delivery commands."""

import re
from collections.abc import Sequence
from datetime import UTC, datetime
from hashlib import sha256
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import delete, insert, or_, select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql.elements import ColumnElement

from .access_control import module_permissions_for_user
from .ai_referent_recipient_service import load_recipients
from .ai_referent_schemas import AIReferentMailingRecipient, AIReferentMailingRecipientInput
from .auth import load_authenticated_user
from .tables import ai_referent_delivery_command_recipients as command_recipients
from .tables import ai_referent_delivery_commands as commands
from .tables import ai_referent_mailing_recipients as recipients

EMAIL = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._%+-]*@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}")
GROUP_SEND = "send_group"


def is_recipient_command(job: RowMapping) -> bool:
    return job.get("recipient_id") is not None or job.get("kind") == GROUP_SEND


def recipient_command_filter() -> ColumnElement[bool]:
    return or_(commands.c.recipient_id.is_not(None), commands.c.kind == GROUP_SEND)


async def replace_recipients(
    connection: AsyncConnection,
    letter_id: UUID,
    inputs: list[AIReferentMailingRecipientInput],
) -> list[AIReferentMailingRecipient]:
    values = []
    for position, item in enumerate(inputs):
        address = item.address
        if item.directory_id:
            directory = await load_recipients(connection, address, "", 0, 2000)
            entry = next(
                (entry for entry in directory.entries
                 if entry.id == item.directory_id and address in entry.addresses),
                None,
            )
            if entry is None:
                raise HTTPException(422, f"Адрес {address} изменился в справочнике.")
            organization = entry.address_book_organization or entry.name
        else:
            entry = None
            organization = item.organization
        if EMAIL.fullmatch(address):
            route = "exat" if address.lower().endswith("@exat.uz") else "webmail"
        elif entry is not None and "@" not in address:
            route = entry.route
        else:
            raise HTTPException(422, f"Укажите корректный адрес: {address}")
        values.append(dict(
            id=uuid4(), letter_id=letter_id, position=position, organization=organization,
            address=address, address_key=address.casefold(), directory_id=item.directory_id,
            route=route, status="draft", detail="", attempts=0,
        ))
    await connection.execute(delete(recipients).where(recipients.c.letter_id == letter_id))
    await connection.execute(insert(recipients), values)
    return [AIReferentMailingRecipient.model_validate(value) for value in values]


async def load_recipients_for_letter(
    connection: AsyncConnection, letter_id: UUID
) -> list[AIReferentMailingRecipient]:
    rows = (await connection.execute(
        select(recipients).where(recipients.c.letter_id == letter_id)
        .order_by(recipients.c.position)
    )).mappings().all()
    return [AIReferentMailingRecipient.model_validate(dict(row)) for row in rows]


async def enqueue_recipient(
    connection: AsyncConnection, letter: RowMapping, recipient: AIReferentMailingRecipient,
    actor_id: UUID, *, auto_dispatch_id: UUID | None = None,
) -> None:
    now = datetime.now(UTC)
    await connection.execute(insert(commands).values(
        id=uuid4(), letter_id=letter["id"], recipient_id=recipient.id,
        requested_by=actor_id, approved_pdf_id=letter["final_pdf_file_id"],
        route=recipient.route, status="pending", kind="send",
        idempotency_key=_delivery_key(
            f"recipient:{recipient.id}:attempt:{recipient.attempts + 1}", auto_dispatch_id,
        ),
        created_at=now, updated_at=now,
    ))
    await set_recipient_status(connection, recipient.id, "queued", "")


async def enqueue_mailing(
    connection: AsyncConnection, letter: RowMapping,
    mailing: Sequence[AIReferentMailingRecipient], actor_id: UUID,
    *, auto_dispatch_id: UUID | None = None,
) -> None:
    groups: dict[str, list[AIReferentMailingRecipient]] = {}
    for recipient in mailing:
        if EMAIL.fullmatch(recipient.address):
            groups.setdefault(recipient.route, []).append(recipient)
    queued_routes = set()
    options = {"auto_dispatch_id": auto_dispatch_id} if auto_dispatch_id else {}
    for recipient in mailing:
        group = groups.get(recipient.route, [])
        if len(group) < 2 or not EMAIL.fullmatch(recipient.address):
            await enqueue_recipient(connection, letter, recipient, actor_id, **options)
        elif recipient.route not in queued_routes:
            await _enqueue_group(connection, letter, group, actor_id, **options)
            queued_routes.add(recipient.route)


async def _enqueue_group(
    connection: AsyncConnection, letter: RowMapping,
    group: Sequence[AIReferentMailingRecipient], actor_id: UUID,
    *, auto_dispatch_id: UUID | None = None,
) -> None:
    job_id, now = uuid4(), datetime.now(UTC)
    route = group[0].route
    attempt = ",".join(f"{item.id}:{item.attempts + 1}" for item in group)
    fingerprint = sha256(attempt.encode()).hexdigest()
    await connection.execute(insert(commands).values(
        id=job_id, letter_id=letter["id"], requested_by=actor_id,
        approved_pdf_id=letter["final_pdf_file_id"], route=route, status="pending", kind=GROUP_SEND,
        idempotency_key=_delivery_key(
            f"group:{letter['id']}:{route}:{fingerprint}", auto_dispatch_id,
        ),
        created_at=now, updated_at=now,
    ))
    await connection.execute(insert(command_recipients), [
        {"command_id": job_id, "recipient_id": recipient.id} for recipient in group
    ])
    await set_recipient_statuses(connection, [item.id for item in group], "queued", "")


def _delivery_key(key: str, dispatch_id: UUID | None) -> str:
    # Record the server-issued authority for automatic jobs without changing the schema.
    return f"auto:{dispatch_id}:{sha256(key.encode()).hexdigest()}" if dispatch_id else key


async def load_command_recipients(
    connection: AsyncConnection, job: RowMapping, *, expected_status: str | None = None,
) -> Sequence[RowMapping]:
    statement = select(recipients)
    grouped = job.get("kind") == GROUP_SEND
    if grouped:
        statement = statement.join(
            command_recipients, command_recipients.c.recipient_id == recipients.c.id,
        ).where(command_recipients.c.command_id == job["id"])
    else:
        statement = statement.where(recipients.c.id == job["recipient_id"])
    rows = (await connection.execute(
        statement.order_by(recipients.c.position),
    )).mappings().all()
    if (
        (not 2 <= len(rows) <= 50 if grouped else len(rows) != 1)
        or any(
            row["letter_id"] != job["letter_id"] or row["route"] != job["route"]
            or (expected_status is not None and row["status"] != expected_status)
            or (grouped and not EMAIL.fullmatch(row["address"]))
            for row in rows
        )
    ):
        raise HTTPException(409, "Состав или состояние получателей задания изменились.")
    return rows


async def set_recipient_status(
    connection: AsyncConnection, recipient_id: UUID, status: str, detail: str,
) -> None:
    await set_recipient_statuses(connection, [recipient_id], status, detail)


async def set_recipient_statuses(
    connection: AsyncConnection, recipient_ids: Sequence[UUID], status: str, detail: str,
) -> None:
    values: dict[str, object] = {"status": status, "detail": detail}
    if status == "sending":
        values["attempts"] = recipients.c.attempts + 1
    await connection.execute(
        update(recipients).where(recipients.c.id.in_(recipient_ids)).values(**values)
    )


async def stop_pending(connection: AsyncConnection, letter_id: UUID) -> int:
    stopped = (await connection.execute(
        update(commands).where(
            commands.c.letter_id == letter_id, recipient_command_filter(),
            commands.c.status == "pending",
        ).values(status="cancelled", updated_at=datetime.now(UTC))
        .returning(commands.c.id, commands.c.recipient_id, commands.c.kind)
    )).mappings().all()
    ids = [job["recipient_id"] for job in stopped if job["recipient_id"] is not None]
    group_ids = [job["id"] for job in stopped if job["kind"] == GROUP_SEND]
    if group_ids:
        ids.extend((await connection.execute(
            select(command_recipients.c.recipient_id)
            .where(command_recipients.c.command_id.in_(group_ids)),
        )).scalars())
    if ids:
        await set_recipient_statuses(connection, ids, "stopped", "Отменено до начала отправки.")
    return len(ids)


async def mailing_status(connection: AsyncConnection, letter_id: UUID) -> str:
    states = set((await connection.execute(
        select(recipients.c.status).where(recipients.c.letter_id == letter_id)
    )).scalars())
    if "sending" in states:
        return "sending"
    if "unknown" in states:
        return "delivery_unknown"
    if "queued" in states:
        return "queued"
    if states == {"sent"}:
        return "sent"
    if states == {"stopped"}:
        return "cancelled"
    return "failed"


async def may_send_recipient(
    connection: AsyncConnection, job: RowMapping, letter: RowMapping
) -> bool:
    if not job["approved_pdf_id"] or job["approved_pdf_id"] != letter["final_pdf_file_id"]:
        return False
    checks: tuple[tuple[UUID | None, Literal["admin", "edit"]], ...] = (
        (job["requested_by"], "admin"), (letter["created_by_user_id"], "edit"),
    )
    key = str(job.get("idempotency_key") or "")
    if key.startswith("auto:"):
        try:
            dispatch_id = UUID(key.split(":", 2)[1])
        except ValueError:
            return False
        if job["requested_by"] != letter["created_by_user_id"]:
            return False
        result = await connection.scalar(select(commands.c.result).where(
            commands.c.id == dispatch_id, commands.c.letter_id == letter["id"],
            commands.c.kind == "dispatch", commands.c.status == "completed",
            commands.c.requested_by == job["requested_by"],
            commands.c.approved_pdf_id == job["approved_pdf_id"],
        ))
        if (
            not isinstance(result, dict)
            or result.get("autoSend") is not True
            or result.get("outcome") != "ready"
        ):
            return False
        checks = ((letter["created_by_user_id"], "edit"),)
    for user_id, action in checks:
        if user_id is None:
            return False
        user = await load_authenticated_user(connection, user_id)
        if user is None:
            return False
        permissions = await module_permissions_for_user(connection, user)
        if not permissions.get("ai_referent", {}).get(action, False):
            return False
    return True
