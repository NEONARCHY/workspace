"""Collection, review, and daily reminders for the 2026 annual report."""

import hashlib
import json
import logging
from collections.abc import Sequence
from datetime import UTC, date, datetime, time
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import Select, insert, select, text, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from .access_control import ensure_module_action, module_permissions_for_user
from .annual_report_schemas import AnnualMember, AnnualOverview, AnnualReport, AnnualSubmission
from .annual_report_tables import annual_reports
from .auth import AuthenticatedUser
from .grant_files_service import GrantInitialFile, validated_files
from .monthly_report_schemas import ReportFile
from .monthly_report_service import MODULE, ZONE, _actors, ensure_cycle
from .monthly_report_tables import cycles, members
from .object_storage import ObjectStorage, ObjectStorageError
from .repository import _upsert_notification
from .tables import audit_events, users, workspace_notifications

YEAR = 2026
ROSTER_MONTH = date(YEAR, 12, 1)
OPENS_AT = datetime(YEAR, 12, 20, tzinfo=ZONE)
DEADLINE = datetime(YEAR, 12, 24, 18, tzinfo=ZONE)
REMINDER_TIME = time(9)
REMINDER_PREFIX = f"annual-report:{YEAR}:"
NOTIFICATION_TARGET = UUID("03d5aa36-224e-42a2-9ffb-c16208f5eb52")
logger = logging.getLogger(__name__)


def collection_status(now: datetime) -> Literal["upcoming", "open", "closed"]:
    if now < OPENS_AT:
        return "upcoming"
    return "open" if now < DEADLINE else "closed"


async def _ensure_roster(c: AsyncConnection, now: datetime) -> None:
    if collection_status(now) == "open" and not await c.scalar(
        select(cycles.c.month).where(cycles.c.month == ROSTER_MONTH)
    ):
        await ensure_cycle(c, ROSTER_MONTH, now)


async def _can_review(c: AsyncConnection, user: AuthenticatedUser) -> bool:
    if user.role in {"admin", "superadmin"}:
        return True
    chair, deputy, _ = await _actors(c)
    return user.id in {chair, deputy}


def _roster() -> Select[tuple[UUID, str, str]]:
    return (
        select(members.c.user_id, members.c.name, members.c.department)
        .join(users, users.c.id == members.c.user_id)
        .where(
            members.c.month == ROSTER_MONTH,
            members.c.exemption_reason.is_(None),
        )
    )


def _annual_reports() -> Select[Any]:
    return select(annual_reports).where(annual_reports.c.year == YEAR)


def _report(row: RowMapping) -> AnnualReport:
    return AnnualReport(
        id=str(row["id"]),
        comment=row["comment"],
        submitted_at=row["submitted_at"],
        files=[ReportFile.model_validate(item) for item in row["files"]],
    )


async def overview(
    c: AsyncConnection, user: AuthenticatedUser, *, now: datetime | None = None
) -> AnnualOverview:
    await ensure_module_action(c, user, MODULE, "view")
    current = now or datetime.now(UTC)
    status = collection_status(current)
    await _ensure_roster(c, current)
    review = await _can_review(c, user)
    query = _annual_reports()
    if not review:
        query = query.where(annual_reports.c.user_id == user.id)
    reports = {row["user_id"]: _report(row) for row in (await c.execute(query)).mappings()}
    own = reports.get(user.id)
    roster = []
    if review:
        roster = [
            AnnualMember(
                user_id=str(row.user_id),
                name=row.name,
                department=row.department,
                report=reports.get(row.user_id),
            )
            for row in await c.execute(_roster().order_by(members.c.name, members.c.user_id))
        ]
    can_submit = False
    if status == "open" and own is None:
        eligible = await c.scalar(
            _roster().where(members.c.user_id == user.id, users.c.status == "active")
        )
        if eligible is not None:
            permissions = (await module_permissions_for_user(c, user))[MODULE]
            can_submit = permissions["create"]
    return AnnualOverview(
        year=YEAR,
        opens_at=OPENS_AT,
        deadline=DEADLINE,
        status=status,
        can_submit=can_submit,
        can_review=review,
        report=own,
        members=roster,
    )


async def _lock_recipient(c: AsyncConnection, user_id: UUID) -> None:
    # Submitting and creating a reminder for the same employee must be serialized.
    await c.execute(
        text("SELECT pg_advisory_xact_lock(:campaign, hashtext(:recipient))"),
        {"campaign": 39002026, "recipient": str(user_id)},
    )


async def submit(
    c: AsyncConnection,
    user: AuthenticatedUser,
    payload: AnnualSubmission,
    files: Sequence[GrantInitialFile],
    storage: ObjectStorage,
    *,
    now: datetime | None = None,
) -> AnnualReport:
    await ensure_module_action(c, user, MODULE, "create")
    prepared = validated_files(files, 25 * 1024 * 1024)
    if len(prepared) > 5 or sum(len(f.content) for f in prepared) > 50 * 1024 * 1024:
        raise HTTPException(413, "Максимум 5 файлов общим размером до 50 МБ")
    digest = hashlib.sha256(
        json.dumps(
            {
                "comment": payload.comment,
                "files": [
                    (item.file_name, item.content_type, hashlib.sha256(item.content).hexdigest())
                    for item in prepared
                ],
            }
        ).encode()
    ).hexdigest()
    await _ensure_roster(c, now or datetime.now(UTC))
    # Keep duplicate keys from different employees from staging competing submissions.
    await c.execute(
        text("SELECT pg_advisory_xact_lock(:key)"),
        {"key": payload.id.int % (2**63 - 1)},
    )
    await _lock_recipient(c, user.id)
    existing = (
        (await c.execute(_annual_reports().where(annual_reports.c.user_id == user.id)))
        .mappings()
        .first()
    )
    if existing:
        if existing["id"] == payload.id and existing["digest"] == digest:
            return _report(existing)
        raise HTTPException(409, "Годовой отчёт уже сдан")
    if await c.scalar(select(annual_reports.c.id).where(annual_reports.c.id == payload.id)):
        raise HTTPException(409, "Ключ отправки уже использован")
    current = now or datetime.now(UTC)
    if collection_status(current) != "open":
        raise HTTPException(409, "Приём годовых отчётов закрыт")
    if not await c.scalar(
        _roster().where(members.c.user_id == user.id, users.c.status == "active")
    ):
        raise HTTPException(403, "Вы не входите в состав сотрудников, сдающих годовой отчёт")
    manifest: list[dict[str, object]] = []
    staged_keys = []
    commit_started = False
    try:
        for item in prepared:
            file_id = uuid4()
            key = f"annual-reports/{payload.id}/{file_id}"
            staged_keys.append(key)
            await storage.put(key, item.content, item.content_type)
            manifest.append(
                {
                    "id": str(file_id),
                    "name": item.file_name,
                    "size": len(item.content),
                    "key": key,
                }
            )
        await c.execute(
            insert(annual_reports).values(
                id=payload.id,
                year=YEAR,
                user_id=user.id,
                comment=payload.comment,
                digest=digest,
                files=manifest,
                submitted_at=current,
            )
        )
        await c.execute(
            update(workspace_notifications)
            .where(
                workspace_notifications.c.user_id == user.id,
                workspace_notifications.c.event_key.startswith(REMINDER_PREFIX),
                workspace_notifications.c.resolved_at.is_(None),
            )
            .values(resolved_at=current)
        )
        await c.execute(
            insert(audit_events).values(
                id=uuid4(),
                actor_user_id=user.id,
                action="annual_reports.submitted",
                target_type="annual_report",
                target_id=payload.id,
                details={"year": YEAR},
                created_at=current,
            )
        )
        result = AnnualReport(
            id=str(payload.id),
            comment=payload.comment,
            submitted_at=current,
            files=[ReportFile.model_validate(item) for item in manifest],
        )
        # An ambiguous COMMIT can already reference the uploaded objects.
        commit_started = True
        await c.commit()
        return result
    finally:
        if not commit_started:
            for key in staged_keys:
                try:
                    await storage.delete(key)
                except ObjectStorageError:
                    logger.warning("Could not clean an uncommitted annual report file")


async def file_metadata(
    c: AsyncConnection, user: AuthenticatedUser, report_id: UUID, file_id: UUID
) -> tuple[str, str]:
    await ensure_module_action(c, user, MODULE, "view")
    row = (
        (await c.execute(_annual_reports().where(annual_reports.c.id == report_id)))
        .mappings()
        .first()
    )
    if row and (row["user_id"] == user.id or await _can_review(c, user)):
        for item in row["files"]:
            if item["id"] == str(file_id):
                return str(item["key"]), str(item["name"])
    raise HTTPException(404, "Файл отчёта не найден")


async def materialize_annual_report_reminders(
    c: AsyncConnection, now: datetime | None = None
) -> int:
    current = now or datetime.now(UTC)
    local = current.astimezone(ZONE)
    status = collection_status(current)
    if status == "upcoming":
        return 0
    event_key = f"{REMINDER_PREFIX}{local.date()}"
    created = 0
    if status == "open" and local.time() >= REMINDER_TIME:
        await _ensure_roster(c, current)
        notified = select(workspace_notifications.c.user_id).where(
            workspace_notifications.c.event_key == event_key,
            workspace_notifications.c.resolved_at.is_(None)
            | workspace_notifications.c.dismissed_at.is_not(None),
        )
        submitted = select(annual_reports.c.user_id).where(annual_reports.c.year == YEAR)
        candidates = (
            await c.execute(
                _roster()
                .add_columns(
                    users.c.username,
                    users.c.role,
                    users.c.position_id,
                    users.c.job_title,
                    users.c.department_id,
                )
                .where(
                    users.c.status == "active",
                    members.c.user_id.not_in(notified),
                    members.c.user_id.not_in(submitted),
                )
                .order_by(members.c.user_id)
            )
        ).all()
        for row in candidates:
            user = AuthenticatedUser(
                row.user_id,
                row.username,
                row.name,
                row.position_id,
                row.job_title,
                row.role,
                row.department_id,
            )
            permissions = (await module_permissions_for_user(c, user))[MODULE]
            if not (permissions["view"] and permissions["create"]):
                continue
            await _lock_recipient(c, user.id)
            if await c.scalar(
                submitted.where(annual_reports.c.user_id == user.id)
            ) or await c.scalar(notified.where(workspace_notifications.c.user_id == user.id)):
                continue
            # Recover today's reminders closed by older workspace synchronization.
            # Keep the original notification and its read and delivery state.
            reopened = await c.scalar(
                update(workspace_notifications)
                .where(
                    workspace_notifications.c.user_id == user.id,
                    workspace_notifications.c.event_key == event_key,
                    workspace_notifications.c.resolved_at.is_not(None),
                    workspace_notifications.c.dismissed_at.is_(None),
                )
                .values(resolved_at=None)
                .returning(workspace_notifications.c.id)
            )
            if reopened:
                created += 1
                continue
            await _upsert_notification(
                c,
                user_id=user.id,
                event_key=event_key,
                kind="hisobot",
                priority="attention",
                title="Отправьте годовой отчёт за 2026 год",
                body="Сдайте отчёт до 18:00 24 декабря по Ташкенту.",
                section=MODULE,
                entity_id=NOTIFICATION_TARGET,
                requires_action=True,
                occurred_at=current,
                is_reminder=True,
            )
            created += 1

    expired = update(workspace_notifications).where(
        workspace_notifications.c.event_key.startswith(REMINDER_PREFIX),
        workspace_notifications.c.resolved_at.is_(None),
    )
    if status == "open":
        expired = expired.where(workspace_notifications.c.event_key != event_key)
    retired = await c.scalars(
        expired.values(resolved_at=current).returning(workspace_notifications.c.id)
    )
    return created + len(retired.all())
