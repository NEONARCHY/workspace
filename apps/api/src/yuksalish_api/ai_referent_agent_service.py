"""Fenced jobs: never silently repeat a possibly completed external send."""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import insert, literal, or_, select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from .ai_referent_deletion import purge_letter
from .ai_referent_mailing import (
    GROUP_SEND,
    enqueue_mailing,
    is_recipient_command,
    load_command_recipients,
    load_recipients_for_letter,
    mailing_status,
    may_send_recipient,
    recipient_command_filter,
    set_recipient_statuses,
)
from .ai_referent_service import _display_number, _event, _letter_row
from .ai_referent_shared_service import notify_letter, telegram_id_for
from .tables import (
    ai_referent_configuration,
    ai_referent_document_checks,
    ai_referent_events,
    ai_referent_files,
    attachments,
    audit_events,
    users,
)
from .tables import (
    ai_referent_delivery_commands as commands,
)
from .tables import ai_referent_letters as letters


async def _record_recipient_result(
    connection: AsyncConnection, row: RowMapping, job: RowMapping, status: str, detail: str,
    recipient_rows: Sequence[RowMapping],
) -> None:
    await set_recipient_statuses(
        connection, [item["id"] for item in recipient_rows], status, detail,
    )
    next_status = await mailing_status(connection, row["id"])
    now = datetime.now(UTC)
    await connection.execute(update(letters).where(letters.c.id == row["id"]).values(
        status=next_status, revision=row["revision"] + 1, updated_at=now,
        sent_at=now if next_status == "sent" else row["sent_at"],
    ))
    for recipient in recipient_rows:
        await _event(
            connection, row["id"], None, f"mailing.recipient_{status}",
            from_status=row["status"], to_status=next_status, comment=detail,
            metadata={"recipientId": str(recipient["id"]), "jobId": str(job["id"])},
        )
    if next_status != "queued":
        title = "Результаты рассылки обновлены"
        if next_status == "delivery_unknown":
            title = "Рассылке требуется сверка результата"
        await notify_letter(connection, await _letter_row(connection, row["id"]), title)



async def expire_jobs(connection: AsyncConnection) -> int:
    await connection.execute(select(ai_referent_configuration).with_for_update())
    now = datetime.now(UTC)
    rows = (
        (
            await connection.execute(
                select(commands)
                .where(
                    commands.c.status == "claimed",
                    commands.c.lease_until < now,
                )
                .with_for_update()
            )
        )
        .mappings()
        .all()
    )
    for job in rows:
        status = (
            "delivery_unknown"
            if job["kind"] in {"send", "record_sent"}
            else "referent_review_pending"
            if job["kind"] in {"cancel", "replace"}
            else "operator_revision"
            if job["kind"] == "reprepare"
            else "delivery_unknown"
            if job["kind"] == "delete"
            else "failed"
        )
        await connection.execute(
            update(commands)
            .where(commands.c.id == job["id"])
            .values(
                status="failed",
                last_error="Агент перестал подтверждать выполнение.",
                updated_at=now,
            )
        )
        row = await _letter_row(connection, job["letter_id"], lock=True)
        if is_recipient_command(job):
            await _record_recipient_result(
                connection, row, job, "unknown", "Робот отключился. Сверьте внешний журнал.",
                await load_command_recipients(connection, job, expected_status="sending"),
            )
            continue
        if row["status"] != "sending":
            continue
        deleting = await connection.scalar(select(commands.c.id).where(
            commands.c.letter_id == row["id"], commands.c.kind == "delete",
            commands.c.status == "pending",
        ).limit(1))
        if deleting:
            status = "queued"
        await connection.execute(
            update(letters)
            .where(letters.c.id == row["id"])
            .values(
                status=status,
                revision=row["revision"] + 1,
                updated_at=now,
                delivery_error="Агент отключился. Проверьте журнал Exat перед повтором.",
            )
        )
        await _event(
            connection,
            row["id"],
            None,
            "agent.lease_expired",
            from_status="sending",
            to_status=status,
        )
        await notify_letter(
            connection,
            await _letter_row(connection, row["id"]),
            "Требуется проверка результата работы робота",
        )
    return len(rows)


async def claim_job(
    connection: AsyncConnection, agent_id: str, *, mailing_supported: bool = False,
    grouped_mailing_supported: bool = False,
) -> dict[str, object] | None:
    await connection.execute(select(ai_referent_configuration).with_for_update())
    assigned = await connection.scalar(select(ai_referent_configuration.c.execution_agent_id))
    if assigned != agent_id:
        raise HTTPException(409, "Сначала завершите сверку архива на назначенном ПК референта.")
    await expire_jobs(connection)
    # One physical Windows GUI/numbering journal, therefore one execution lane.
    active = await connection.scalar(
        select(commands.c.id).where(commands.c.status == "claimed").limit(1)
    )
    if active:
        return None
    if await connection.scalar(
        select(ai_referent_document_checks.c.id)
        .where(
            ai_referent_document_checks.c.status == "checking",
            ai_referent_document_checks.c.lease_until > datetime.now(UTC),
        )
        .limit(1)
    ):
        return None
    # A mailing prepares its PDF without opening an Exat compose window.
    # Only a single letter held for the operator blocks another prepare on this PC.
    waiting_for_operator = await connection.scalar(
        select(letters.c.id)
        .where(letters.c.status == "referent_review_pending", letters.c.is_mailing.is_(False))
        .limit(1)
    )
    job = (
        (
            await connection.execute(
                select(commands)
                .join(letters, letters.c.id == commands.c.letter_id)
                .where(commands.c.status == "pending")
                .where(or_(letters.c.is_mailing.is_(False), literal(mailing_supported)))
                .where(or_(
                    commands.c.kind.is_distinct_from(GROUP_SEND),
                    literal(mailing_supported and grouped_mailing_supported),
                ))
                .where(or_(~recipient_command_filter(), letters.c.status == "queued"))
                .where(
                    or_(
                        commands.c.kind.not_in(["prepare", "reprepare"]),
                        literal(waiting_for_operator is None),
                    )
                )
                .order_by(commands.c.created_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
        )
        .mappings()
        .one_or_none()
    )
    if job is None:
        return None
    row = await _letter_row(connection, job["letter_id"], lock=True)
    if row["status"] != "queued":
        await connection.execute(
            update(commands).where(commands.c.id == job["id"]).values(status="cancelled")
        )
        return None
    recipient_rows: Sequence[RowMapping] = []
    if is_recipient_command(job):
        recipient_rows = await load_command_recipients(connection, job, expected_status="queued")
        await set_recipient_statuses(
            connection, [item["id"] for item in recipient_rows], "sending", "",
        )
        if not await may_send_recipient(connection, job, row):
            detail = "Права отправки или согласованный PDF изменились."
            await connection.execute(update(commands).where(commands.c.id == job["id"]).values(
                status="failed", updated_at=datetime.now(UTC), last_error=detail,
            ))
            await _record_recipient_result(connection, row, job, "failed", detail, recipient_rows)
            return None
        for recipient in recipient_rows:
            await _event(
                connection, row["id"], None, "mailing.recipient_started",
                from_status="queued", to_status="sending", comment=recipient["address"],
                metadata={"recipientId": str(recipient["id"]), "jobId": str(job["id"])},
            )
    now, lease = datetime.now(UTC), uuid4()
    await connection.execute(
        update(commands)
        .where(commands.c.id == job["id"])
        .values(
            status="claimed",
            claimed_by=agent_id,
            lease_token=lease,
            lease_until=now + timedelta(minutes=3),
            attempt_count=job["attempt_count"] + 1,
            updated_at=now,
        )
    )
    await connection.execute(
        update(letters)
        .where(letters.c.id == row["id"])
        .values(
            status="sending",
            revision=row["revision"] + 1,
            updated_at=now,
            delivery_error="",
        )
    )
    files = (
        (
            await connection.execute(
                select(attachments)
                .where(
                    attachments.c.owner_type == "ai_referent_letter",
                    attachments.c.owner_id == row["id"],
                )
                .order_by(attachments.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    approver = await connection.scalar(
        select(ai_referent_events.c.actor_user_id)
        .where(
            ai_referent_events.c.letter_id == row["id"],
            ai_referent_events.c.event_type == "letter.approve",
            ai_referent_events.c.to_status.in_(["approved", "queued"]),
        )
        .order_by(ai_referent_events.c.created_at.desc())
        .limit(1)
    )
    approval_name = (
        await connection.scalar(select(users.c.full_name).where(users.c.id == approver))
        if approver
        else None
    )
    signed = (
        (
            await connection.execute(
                select(ai_referent_files)
                .where(
                    ai_referent_files.c.kind == "outgoing",
                    ai_referent_files.c.owner_id == row["id"],
                    ai_referent_files.c.relative_path.like("signed/%"),
                    ai_referent_files.c.id == row["final_pdf_file_id"],
                )
                .order_by(ai_referent_files.c.created_at.desc())
                .limit(1)
            )
        )
        .mappings()
        .first()
    )
    single_recipient = recipient_rows[0] if len(recipient_rows) == 1 else None
    return {
        "id": str(job["id"]),
        "leaseToken": str(lease),
        "kind": job["kind"],
        "requiresFinalCheck": row["reviewer_key"] == "bobur" and job["kind"] == "prepare",
        "letterId": str(row["id"]),
        "revision": row["revision"] + 1,
        "outgoingNumber": row["outgoing_number"],
        "yearSuffix": row["year_suffix"],
        "subject": row["subject"] or _display_number(row) or "",
        "recipientOrganization": (
            single_recipient["organization"] if single_recipient else row["recipient_organization"]
        ),
        "recipientAddress": single_recipient["address"] if single_recipient else (
            "" if recipient_rows else row["recipient_address"]
        ),
        "route": job["route"] if recipient_rows else row["route"],
        **({"mailing": True} if row.get("is_mailing") else {}),
        **({"recipientId": str(single_recipient["id"])} if single_recipient else {}),
        **({"recipients": [
            {
                "id": str(item["id"]), "address": item["address"],
                "organization": item["organization"],
            }
            for item in recipient_rows
        ]} if job["kind"] == GROUP_SEND else {}),
        "senderName": row["creator_name"],
        "reviewerName": approval_name or row["reviewer_name"],
        "senderTelegramId": await telegram_id_for(connection, row["created_by_user_id"]),
        "reviewerTelegramId": await telegram_id_for(connection, approver) if approver else None,
        "signedFile": {"id": str(signed["id"]), "sha256": signed["sha256"]} if signed else None,
        "files": [
            {
                "id": str(item["id"]),
                "name": item["file_name"],
                "role": item["document_role"],
                "sha256": item["sha256"],
                "byteSize": item["byte_size"],
            }
            for item in files
        ],
    }


async def heartbeat_job(
    connection: AsyncConnection, job_id: UUID, lease: UUID, agent_id: str
) -> None:
    job = (await connection.execute(
        select(commands).where(commands.c.id == job_id, recipient_command_filter())
    )).mappings().one_or_none()
    if job is not None:
        row = await _letter_row(connection, job["letter_id"])
        assigned = await connection.scalar(select(ai_referent_configuration.c.execution_agent_id))
        if assigned != agent_id or not await may_send_recipient(connection, job, row):
            raise HTTPException(409, "Права отправки или согласованный PDF изменились.")
    result = await connection.execute(
        update(commands)
        .where(
            commands.c.id == job_id,
            commands.c.lease_token == lease,
            commands.c.claimed_by == agent_id,
            commands.c.status == "claimed",
            commands.c.lease_until > datetime.now(UTC),
        )
        .values(lease_until=datetime.now(UTC) + timedelta(minutes=3))
    )
    if result.rowcount != 1:
        raise HTTPException(409, "Задание больше не принадлежит этому агенту.")


async def complete_job(
    connection: AsyncConnection,
    job_id: UUID,
    lease: UUID,
    agent_id: str,
    outcome: str,
    detail: str,
    signed_pages: int | None = None,
    auto_send: bool = False,
) -> None:
    await connection.execute(select(ai_referent_configuration).with_for_update())
    job = (
        (
            await connection.execute(
                select(commands).where(commands.c.id == job_id).with_for_update()
            )
        )
        .mappings()
        .one_or_none()
    )
    if job is None and outcome == "deleted":
        # Deletion removes its command too. A lost HTTP response must not poison
        # the robot's durable result queue; only the original executor may retry.
        receipt = await connection.scalar(
            select(audit_events.c.id).where(
                audit_events.c.target_id == job_id,
                audit_events.c.action == "ai_referent.agent_delete_complete",
                audit_events.c.details["agentId"].astext == agent_id,
                audit_events.c.details["leaseDigest"].astext
                == sha256(str(lease).encode()).hexdigest(),
            )
        )
        if receipt:
            return
    if job is None or job["lease_token"] != lease or job["claimed_by"] != agent_id:
        raise HTTPException(409, "Устаревшее подтверждение задания.")
    result: dict[str, object] = {"outcome": outcome, "detail": detail}
    if signed_pages is not None:
        result["signedPages"] = signed_pages
    if auto_send:
        result["autoSend"] = True
    if job["status"] == "completed" and job["result"] == result:
        return
    if job["status"] != "claimed" or job["lease_until"] < datetime.now(UTC):
        raise HTTPException(409, "Срок задания истёк; результат требуется проверить вручную.")
    row = await _letter_row(connection, job["letter_id"], lock=True)
    if row["status"] != "sending":
        raise HTTPException(409, "Состояние письма уже изменилось.")
    if is_recipient_command(job):
        if outcome not in {"sent", "failed", "unknown"} or len(detail.strip()) < 3:
            raise HTTPException(422, "Укажите результат отправки получателю.")
        recipient_rows = await load_command_recipients(connection, job, expected_status="sending")
        now = datetime.now(UTC)
        await connection.execute(update(commands).where(commands.c.id == job_id).values(
            status="completed", result=result, completed_at=now, updated_at=now,
            last_error=detail if outcome != "sent" else "",
        ))
        await _record_recipient_result(connection, row, job, outcome, detail, recipient_rows)
        return
    if outcome == "deleted":
        if job["kind"] != "delete":
            raise HTTPException(422, "Удаление не было запрошено.")
        requestor = await connection.scalar(
            select(audit_events.c.actor_user_id)
            .where(
                audit_events.c.target_id == row["id"],
                audit_events.c.action == "ai_referent.delete",
            )
            .order_by(audit_events.c.created_at.desc())
            .limit(1)
        )
        await connection.execute(
            insert(audit_events).values(
                id=uuid4(),
                actor_user_id=requestor or row["created_by_user_id"],
                action="ai_referent.agent_delete_complete",
                target_type="ai_referent_command",
                target_id=job_id,
                details={
                    "agentId": agent_id,
                    "leaseDigest": sha256(str(lease).encode()).hexdigest(),
                },
                created_at=datetime.now(UTC),
            )
        )
        await purge_letter(connection, row["id"])
        return
    if row["workflow_kind"] == "sign_only" and job["kind"] != "sign_only":
        raise HTTPException(409, "Для подписи без отправки назначено неверное задание.")
    if row["workflow_kind"] == "sign_only" and outcome == "sent":
        raise HTTPException(422, "Внешняя отправка в режиме подписи запрещена.")
    final_pdf_id = row["final_pdf_file_id"]
    if outcome == "prepared":
        if job["kind"] not in {"prepare", "reprepare", "sign_only"}:
            raise HTTPException(422, "Неверный результат отправки.")
        if job["kind"] == "sign_only":
            if signed_pages is None or not 1 <= signed_pages <= 100:
                raise HTTPException(422, "Укажите число подписанных страниц.")
            produced = (
                await connection.execute(
                    select(ai_referent_files.c.relative_path).where(
                        ai_referent_files.c.owner_id == row["id"],
                        ai_referent_files.c.kind == "outgoing",
                        ai_referent_files.c.relative_path.like(f"signed/{job_id}/%"),
                    )
                )
            ).scalars().all()
            expected = {f"signed/{job_id}/{page:03d}.pdf" for page in range(1, signed_pages + 1)}
            if set(produced) != expected:
                raise HTTPException(422, "Нужен отдельный подписанный PDF для каждой страницы.")
            status = "signed"
        else:
            signed = await connection.scalar(
                select(ai_referent_files.c.id).where(
                    ai_referent_files.c.owner_id == row["id"],
                    ai_referent_files.c.kind == "outgoing",
                    ai_referent_files.c.relative_path == f"signed/{job_id}.pdf",
                )
            )
            if not signed:
                raise HTTPException(422, "Сначала загрузите подписанный PDF этого задания.")
            final_pdf_id = signed
            requires_author = row.get("is_mailing") or (
                row["reviewer_key"] == "bobur" and job["kind"] == "prepare"
            )
            status = (
                "awaiting_final_send"
                if requires_author
                else "queued"
                if auto_send and job["kind"] == "prepare"
                else "referent_review_pending"
            )
    elif outcome == "ready":
        if job["kind"] != "dispatch" or not final_pdf_id:
            raise HTTPException(422, "Нет подтверждённого PDF для отправки.")
        status = "queued" if auto_send else "referent_review_pending"
    elif outcome == "sent":
        if job["kind"] not in {"send", "record_sent"} or len(detail.strip()) < 3:
            raise HTTPException(422, "Требуется подтверждение фактической отправки.")
        status = "sent"
    elif outcome in {"cancelled", "revision_needed"}:
        expected_kind = "cancel" if outcome == "cancelled" else "replace"
        if job["kind"] != expected_kind:
            raise HTTPException(422, "Результат не соответствует заданию.")
        status = "cancelled" if outcome == "cancelled" else "operator_revision"
    elif outcome == "unknown" and job["kind"] == "prepare" and row.get("is_mailing"):
        # Mailing preparation cannot send to any recipient. The reviewer can
        # retry preparation without using the external-delivery reconciliation.
        status = "failed"
    else:
        # Even a reported send failure may have happened after the external click.
        status = (
            "delivery_unknown"
            if job["kind"] in {"send", "record_sent"}
            or (outcome == "unknown" and row["workflow_kind"] == "delivery")
            else "referent_review_pending"
            if job["kind"] in {"cancel", "replace"}
            else "operator_revision"
            if job["kind"] == "reprepare"
            else "delivery_unknown"
            if job["kind"] == "delete"
            else "failed"
        )
    # A deletion requested during a claimed job wins over its result and prevents
    # auto-send. The next job closes local state before removing server records.
    deleting = await connection.scalar(select(commands.c.id).where(
        commands.c.letter_id == row["id"], commands.c.kind == "delete",
        commands.c.status == "pending",
    ).limit(1))
    if deleting:
        status = "queued"
    now = datetime.now(UTC)
    await connection.execute(
        update(commands)
        .where(commands.c.id == job_id)
        .values(
            status="completed",
            result=result,
            completed_at=now,
            updated_at=now,
            last_error=detail if outcome in {"failed", "unknown"} else "",
        )
    )
    await connection.execute(
        update(letters)
        .where(letters.c.id == row["id"])
        .values(
            status=status,
            revision=row["revision"] + 1,
            updated_at=now,
            sent_at=now if status == "sent" else row["sent_at"],
            final_pdf_file_id=final_pdf_id,
            delivery_error=detail if outcome in {"failed", "unknown"} else "",
        )
    )
    if status == "queued" and not deleting:
        if row.get("is_mailing"):
            if (job["kind"] != "dispatch" or outcome != "ready" or not auto_send
                    or job["requested_by"] != row["created_by_user_id"]
                    or job["approved_pdf_id"] != final_pdf_id):
                raise HTTPException(409, "Нет подтверждения автора для автоотправки рассылки.")
            mailing = await load_recipients_for_letter(connection, row["id"])
            if not mailing or any(item.status != "draft" for item in mailing):
                raise HTTPException(409, "Список получателей рассылки изменился.")
            await enqueue_mailing(connection, row, mailing, row["created_by_user_id"],
                                  auto_dispatch_id=job_id)
        else:
            await connection.execute(
                insert(commands).values(
                    id=uuid4(),
                    letter_id=row["id"],
                    route=row["route"],
                    status="pending",
                    idempotency_key=f"letter:{row['id']}:revision:{row['revision'] + 1}",
                    kind="send",
                    attempt_count=0,
                    last_error="",
                    created_at=now,
                    updated_at=now,
                )
            )
    await _event(
        connection,
        row["id"],
        None,
        f"agent.{outcome}",
        from_status="sending",
        to_status=status,
        comment=detail,
    )
    await notify_letter(
        connection,
        await _letter_row(connection, row["id"]),
        {
            "awaiting_final_send": "Подписанный PDF ожидает финального решения",
            "referent_review_pending": "Письмо готово: требуется отправка референтом",
            "signed": "Письма подписаны и доступны отдельными PDF — без отправки адресатам",
            "sent": "Письмо отправлено",
            "failed": "Ошибка подготовки письма",
            "delivery_unknown": "Результат отправки требует проверки",
            "queued": "Подписанное письмо поставлено в очередь отправки",
            "cancelled": "Письмо отменено, подготовленное окно закрыто",
            "operator_revision": "Администратор: загрузите замену без повторного согласования",
        }[status],
    )
