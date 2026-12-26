"""Shared Hisobot state. PostgreSQL is authoritative for submissions from either client."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import Select, and_, delete, func, insert, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from .auth import AuthenticatedUser, load_authenticated_user
from .hisobot_activity import ensure_activity_draft, read_activity_draft
from .hisobot_schemas import (
    BridgeReport,
    BridgeReportExemption,
    BridgeReportingDays,
    BridgeRosterMember,
    BridgeUnitReport,
    BridgeVacationSnapshot,
    HisobotProfile,
    HisobotReport,
    HisobotReportingDay,
    HisobotReportInput,
    HisobotUnit,
    HisobotUnitReport,
    ReportScope,
)
from .hisobot_scope import effective_hisobot_scope
from .tables import (
    absence_requests,
    audit_events,
    departments,
    hisobot_live_reports,
    hisobot_live_vacations,
    hisobot_reporting_days,
    hisobot_unit_reports,
    telegram_bot_grants,
    telegram_identities,
    users,
    workspace_notifications,
)
from .telegram_access_schemas import HISOBOT_REGIONS

TASHKENT = ZoneInfo("Asia/Tashkent")
REMINDER_SLOTS = (time(17, 40), time(18, 0), time(18, 10), time(18, 20), time(18, 25))
REPORT_OPEN = time(12)
REPORT_DEADLINE = time(18, 30)
REPORT_CLOSE = time(21)


def local_now(now: datetime | None = None) -> datetime:
    value = now or datetime.now(UTC)
    return value.astimezone(TASHKENT)


def report_window_status(current: datetime, *, required: bool = True) -> Literal[
    "closed", "on_time", "late"
]:
    local = local_now(current)
    clock = local.time().replace(tzinfo=None)
    if not REPORT_OPEN <= clock < REPORT_CLOSE:
        return "closed"
    return "late" if required and clock >= REPORT_DEADLINE else "on_time"


async def reporting_day_required(connection: AsyncConnection, day: date) -> bool:
    if day.weekday() < 5:
        return True
    return bool(await connection.scalar(select(hisobot_reporting_days.c.report_date).where(
        hisobot_reporting_days.c.report_date == day
    )))


async def reporting_day_status(connection: AsyncConnection, day: date) -> HisobotReportingDay:
    forced = bool(await connection.scalar(select(hisobot_reporting_days.c.report_date).where(
        hisobot_reporting_days.c.report_date == day
    )))
    return HisobotReportingDay(
        report_date=day, force_required=forced, required=day.weekday() < 5 or forced,
    )


async def bridge_reporting_days(
    connection: AsyncConnection, start: date, end: date,
) -> BridgeReportingDays:
    if end < start or (end - start).days > 400:
        raise HTTPException(422, "Период отчётных дней должен быть не длиннее 400 дней.")
    days = (await connection.execute(select(hisobot_reporting_days.c.report_date).where(
        hisobot_reporting_days.c.report_date.between(start, end)
    ).order_by(hisobot_reporting_days.c.report_date))).scalars().all()
    return BridgeReportingDays(days=list(days))


async def set_reporting_day(
    connection: AsyncConnection, user: AuthenticatedUser, day: date,
    *, force_required: bool, now: datetime | None = None,
) -> HisobotReportingDay:
    if user.role not in {"admin", "superadmin"}:
        raise HTTPException(403, "Управлять отчётными днями может только администратор.")
    current = local_now(now)
    if day < current.date():
        raise HTTPException(409, "Прошедшие отчётные дни менять нельзя.")
    previous = await reporting_day_status(connection, day)
    if (force_required != previous.force_required and day == current.date()
            and current.time().replace(tzinfo=None) >= REPORT_DEADLINE):
        raise HTTPException(409, "Правило сегодняшнего дня можно менять только до 18:30.")
    if previous.force_required == force_required:
        return previous
    timestamp = datetime.now(UTC)
    if force_required:
        statement = pg_insert(hisobot_reporting_days).values(
            report_date=day, updated_by_user_id=user.id, updated_at=timestamp,
        )
        await connection.execute(statement.on_conflict_do_update(
            index_elements=[hisobot_reporting_days.c.report_date],
            set_={"updated_by_user_id": user.id, "updated_at": timestamp},
        ))
    else:
        await connection.execute(delete(hisobot_reporting_days).where(
            hisobot_reporting_days.c.report_date == day
        ))
        if day.weekday() >= 5:
            await connection.execute(update(workspace_notifications).where(
                workspace_notifications.c.kind == "hisobot",
                workspace_notifications.c.event_key.like(f"hisobot:{day.isoformat()}:%"),
                workspace_notifications.c.dismissed_at.is_(None),
            ).values(resolved_at=timestamp, dismissed_at=timestamp))
    await connection.execute(insert(audit_events).values(
        id=uuid4(), actor_user_id=user.id, action="hisobot.reporting_day.changed",
        target_type="hisobot_reporting_day", target_id=None,
        details={"report_date": day.isoformat(), "force_required": force_required},
        created_at=timestamp,
    ))
    return HisobotReportingDay(
        report_date=day, force_required=force_required,
        required=day.weekday() < 5 or force_required,
    )


def _report(row: object) -> HisobotReport:
    return HisobotReport.model_validate(row)


def _unit_report(row: object) -> HisobotUnitReport:
    return HisobotUnitReport.model_validate(row)


async def _department_members(connection: AsyncConnection, department_id: UUID) -> list[str]:
    query = (select(telegram_identities.c.telegram_id)
             .join(users, users.c.id == telegram_identities.c.user_id)
             .join(telegram_bot_grants, telegram_bot_grants.c.user_id == users.c.id)
             .where(users.c.department_id == department_id, users.c.status == "active",
                    telegram_bot_grants.c.bot_key == "hisobot",
                    telegram_identities.c.telegram_id.is_not(None)))
    return list((await connection.execute(query)).scalars().all())


async def _grant(connection: AsyncConnection, user: AuthenticatedUser) -> dict[str, Any]:
    row = (await connection.execute(
        select(telegram_bot_grants, telegram_identities.c.telegram_id)
        .join(telegram_identities, telegram_identities.c.user_id == telegram_bot_grants.c.user_id)
        .where(telegram_bot_grants.c.user_id == user.id,
               telegram_bot_grants.c.bot_key == "hisobot",
               telegram_identities.c.telegram_id.is_not(None))
    )).mappings().one_or_none()
    if row is None:
        raise HTTPException(403, "AI Hisobot: администратор ещё не выдал вам доступ и Telegram ID.")
    department_id = await connection.scalar(
        select(users.c.department_id).where(users.c.id == user.id)
    )
    department_rows = {
        item["id"]: item
        for item in (await connection.execute(select(departments))).mappings().all()
    }
    scope, region = effective_hisobot_scope(
        department_id, department_rows, row["report_scope"], row["region_name"]
    )
    return {**row, "report_scope": scope, "region_name": region}


async def _today_report(connection: AsyncConnection, telegram_id: str,
                        day: date) -> RowMapping | None:
    return (await connection.execute(select(hisobot_live_reports).where(
        hisobot_live_reports.c.telegram_id == telegram_id,
        hisobot_live_reports.c.report_date == day,
    ))).mappings().one_or_none()


async def profile(connection: AsyncConnection, user: AuthenticatedUser,
                   now: datetime | None = None) -> HisobotProfile:
    grant = await _grant(connection, user)
    current = local_now(now)
    day_required = await reporting_day_required(connection, current.date())
    window = report_window_status(current, required=day_required)
    today_report = await _today_report(connection, grant["telegram_id"], current.date())
    department = (await connection.execute(
        select(departments.c.id, departments.c.name, departments.c.lead_user_id)
        .join(users, users.c.department_id == departments.c.id)
        .where(users.c.id == user.id)
    )).mappings().one_or_none()
    today_unit_report = None
    unit = None
    if department:
        today_unit_report = (await connection.execute(select(hisobot_unit_reports).where(
            hisobot_unit_reports.c.department_id == department["id"],
            hisobot_unit_reports.c.report_date == current.date(),
        ))).mappings().one_or_none()
        member_count = int(await connection.scalar(select(func.count(users.c.id)).where(
            users.c.department_id == department["id"], users.c.status == "active"
        )) or 0)
        unit = HisobotUnit(
            id=department["id"], name=department["name"],
            is_lead=department["lead_user_id"] == user.id,
            member_count=member_count,
        )
    scope = cast(ReportScope, grant["report_scope"] or "central")
    covered = today_report is not None
    if scope == "central" and today_unit_report:
        covered = covered or grant["telegram_id"] in today_unit_report["covered_telegram_ids"]
    if scope == "hudud" and grant["region_name"]:
        covered = covered or bool(await connection.scalar(select(hisobot_live_reports.c.id).where(
            hisobot_live_reports.c.report_date == current.date(),
            hisobot_live_reports.c.report_scope == "hudud",
            hisobot_live_reports.c.region_name == grant["region_name"],
        ).limit(1)))
        covered = covered or bool(await connection.scalar(select(hisobot_unit_reports.c.id).where(
            hisobot_unit_reports.c.report_date == current.date(),
            hisobot_unit_reports.c.report_scope == "hudud",
            hisobot_unit_reports.c.region_name == grant["region_name"],
        ).limit(1)))
    absence_kind = next((item.kind for item in await report_exemptions(
        connection, current.date(), current.date()
    ) if item.telegram_id == grant["telegram_id"]), None)
    return HisobotProfile(
        telegram_id=grant["telegram_id"], full_name=user.full_name,
        position=user.job_title or "", report_scope=scope,
        region_name=grant["region_name"], report_required=bool(grant["report_required"]),
        management_access=bool(grant["hisobot_manager"]), today=current.date(),
        day_required=day_required,
        can_manage_reporting_days=user.role in {"admin", "superadmin"},
        absence_kind=absence_kind,
        can_submit=bool(window != "closed"
                        and not (
                            today_unit_report and
                            today_unit_report["reporter_telegram_id"] == grant["telegram_id"]
                        )),
        can_submit_unit=bool(unit and unit.is_lead and window != "closed"
                             and today_report is None
                             and (
                                 today_unit_report is None or
                                 today_unit_report["reporter_telegram_id"] == grant["telegram_id"]
                             )),
        today_report=_report(today_report) if today_report else None,
        unit=unit,
        today_unit_report=_unit_report(today_unit_report) if today_unit_report else None,
        covered_by_report=covered,
        activity_draft=(await read_activity_draft(connection, user, current.date())
                        if grant["report_required"] and day_required and not covered
                        and absence_kind is None
                        and window != "closed" else None),
        is_overdue=bool(grant["report_required"] and day_required and not covered
                        and not absence_kind and window == "late"),
    )


async def _store_report(connection: AsyncConnection, *, telegram_id: str,
                        employee_key: str, full_name: str, position: str,
                        report_scope: str, region_name: str | None, report_date: date,
                        content: str, submitted_at: datetime, is_late: bool,
                        source: str) -> HisobotReport:
    await connection.execute(select(func.pg_advisory_xact_lock(
        func.hashtext(telegram_id), func.hashtext(report_date.isoformat())
    )))
    unit_exists = await connection.scalar(select(hisobot_unit_reports.c.id).where(
        hisobot_unit_reports.c.reporter_telegram_id == telegram_id,
        hisobot_unit_reports.c.report_date == report_date,
    ).limit(1))
    if unit_exists:
        raise HTTPException(
            409, "За этот день уже отправлен отчёт от лица отдела или подразделения."  # noqa: RUF001
        )
    user_id = await connection.scalar(select(telegram_identities.c.user_id).where(
        telegram_identities.c.telegram_id == telegram_id
    ))
    now = datetime.now(UTC)
    statement = pg_insert(hisobot_live_reports).values(
        id=uuid4(), user_id=user_id, telegram_id=telegram_id, employee_key=employee_key,
        full_name=full_name, position=position, report_scope=report_scope,
        region_name=region_name, report_date=report_date, content=content.strip(),
        submitted_at=submitted_at, is_late=is_late, source=source,
        created_at=now, updated_at=now,
    )
    await connection.execute(statement.on_conflict_do_update(
        index_elements=[hisobot_live_reports.c.telegram_id, hisobot_live_reports.c.report_date],
        set_={
            "user_id": statement.excluded.user_id,
            "employee_key": statement.excluded.employee_key,
            "full_name": statement.excluded.full_name,
            "position": statement.excluded.position,
            "report_scope": statement.excluded.report_scope,
            "region_name": statement.excluded.region_name,
            "content": statement.excluded.content,
            "submitted_at": statement.excluded.submitted_at,
            "is_late": hisobot_live_reports.c.is_late,
            "source": statement.excluded.source,
            "updated_at": now,
        },
        where=hisobot_live_reports.c.submitted_at < statement.excluded.submitted_at,
    ))
    row = await _today_report(connection, telegram_id, report_date)
    await resolve_reminders(connection, report_date, telegram_id, report_scope, region_name)
    return _report(row)


async def submit_report(connection: AsyncConnection, user: AuthenticatedUser,
                        payload: HisobotReportInput) -> HisobotReport:
    current = local_now()
    grant = await _grant(connection, user)
    window = report_window_status(
        current, required=await reporting_day_required(connection, current.date())
    )
    if window == "closed":
        raise HTTPException(409, "Приём отчётов ежедневно: 12:00-21:00.")
    return await _store_report(
        connection, telegram_id=grant["telegram_id"], employee_key=str(user.id),
        full_name=user.full_name, position=user.job_title or "",
        report_scope=grant["report_scope"] or "central", region_name=grant["region_name"],
        report_date=current.date(), content=payload.content, submitted_at=current,
        is_late=window == "late", source="workspace",
    )


async def _store_unit_report(
    connection: AsyncConnection, *, department_id: UUID, department_name: str,
    reporter_telegram_id: str, reporter_employee_key: str, reporter_name: str,
    reporter_position: str, report_scope: str, region_name: str | None,
    covered_telegram_ids: list[str], report_date: date, content: str,
    submitted_at: datetime, is_late: bool, source: str,
) -> HisobotUnitReport:
    await connection.execute(select(func.pg_advisory_xact_lock(
        func.hashtext(reporter_telegram_id), func.hashtext(report_date.isoformat())
    )))
    personal_exists = await _today_report(connection, reporter_telegram_id, report_date)
    if personal_exists:
        raise HTTPException(409, "За этот день уже отправлен личный отчёт.")  # noqa: RUF001
    prior_unit = (await connection.execute(select(hisobot_unit_reports).where(
        hisobot_unit_reports.c.department_id == department_id,
        hisobot_unit_reports.c.report_date == report_date,
    ))).mappings().one_or_none()
    if prior_unit and prior_unit["reporter_telegram_id"] != reporter_telegram_id:
        raise HTTPException(409, "Отчёт команды за этот день уже отправлен другим сотрудником.")
    reporter_user_id = await connection.scalar(select(telegram_identities.c.user_id).where(
        telegram_identities.c.telegram_id == reporter_telegram_id
    ))
    now = datetime.now(UTC)
    statement = pg_insert(hisobot_unit_reports).values(
        id=uuid4(), department_id=department_id, department_name=department_name,
        reporter_user_id=reporter_user_id, reporter_telegram_id=reporter_telegram_id,
        reporter_employee_key=reporter_employee_key, reporter_name=reporter_name,
        reporter_position=reporter_position, report_scope=report_scope,
        region_name=region_name, covered_telegram_ids=sorted(set(covered_telegram_ids)),
        report_date=report_date, content=content.strip(), submitted_at=submitted_at,
        is_late=is_late, source=source, created_at=now, updated_at=now,
    )
    await connection.execute(statement.on_conflict_do_update(
        index_elements=[hisobot_unit_reports.c.department_id, hisobot_unit_reports.c.report_date],
        set_={
            "department_name": statement.excluded.department_name,
            "reporter_user_id": statement.excluded.reporter_user_id,
            "reporter_telegram_id": statement.excluded.reporter_telegram_id,
            "reporter_employee_key": statement.excluded.reporter_employee_key,
            "reporter_name": statement.excluded.reporter_name,
            "reporter_position": statement.excluded.reporter_position,
            "report_scope": statement.excluded.report_scope,
            "region_name": statement.excluded.region_name,
            "covered_telegram_ids": statement.excluded.covered_telegram_ids,
            "content": statement.excluded.content,
            "submitted_at": statement.excluded.submitted_at,
            "is_late": hisobot_unit_reports.c.is_late,
            "source": statement.excluded.source,
            "updated_at": now,
        },
        where=hisobot_unit_reports.c.submitted_at < statement.excluded.submitted_at,
    ))
    row = (await connection.execute(select(hisobot_unit_reports).where(
        hisobot_unit_reports.c.department_id == department_id,
        hisobot_unit_reports.c.report_date == report_date,
    ))).mappings().one()
    await resolve_reminders(
        connection, report_date, reporter_telegram_id, report_scope, region_name,
        covered_telegram_ids=row["covered_telegram_ids"],
    )
    return _unit_report(row)


async def submit_unit_report(
    connection: AsyncConnection, user: AuthenticatedUser, payload: HisobotReportInput,
) -> HisobotUnitReport:
    current = local_now()
    window = report_window_status(
        current, required=await reporting_day_required(connection, current.date())
    )
    if window == "closed":
        raise HTTPException(409, "Приём отчётов ежедневно: 12:00-21:00.")
    grant = await _grant(connection, user)
    department = (await connection.execute(
        select(departments.c.id, departments.c.name)
        .join(users, users.c.department_id == departments.c.id)
        .where(users.c.id == user.id, users.c.status == "active",
               departments.c.lead_user_id == user.id)
    )).mappings().one_or_none()
    if department is None:
        raise HTTPException(403, "Отчёт отдела может отправить только назначенное главное лицо.")
    scope = grant["report_scope"] or "central"
    covered_ids = await _department_members(connection, department["id"])
    if grant["telegram_id"] not in covered_ids:
        raise HTTPException(409, "Допуск главного лица не совпадает с подразделением.")  # noqa: RUF001
    return await _store_unit_report(
        connection, department_id=department["id"], department_name=department["name"],
        reporter_telegram_id=grant["telegram_id"], reporter_employee_key=str(user.id),
        reporter_name=user.full_name, reporter_position=user.job_title or "",
        report_scope=scope, region_name=grant["region_name"],
        covered_telegram_ids=covered_ids, report_date=current.date(),
        content=payload.content, submitted_at=current,
        is_late=window == "late",
        source="workspace",
    )


async def import_unit_reports(
    connection: AsyncConnection, reports: list[BridgeUnitReport]
) -> list[HisobotUnitReport]:
    saved: list[HisobotUnitReport] = []
    for report in reports:
        if report.report_scope == "hudud" and report.region_name not in HISOBOT_REGIONS:
            raise HTTPException(422, "Неизвестный регион в отчёте подразделения.")
        await connection.execute(select(func.pg_advisory_xact_lock(
            func.hashtext(report.reporter_telegram_id),
            func.hashtext(report.report_date.isoformat()),
        )))
        personal = await _today_report(
            connection, report.reporter_telegram_id, report.report_date
        )
        if personal:
            if personal["submitted_at"] >= report.submitted_at:
                continue
            await connection.execute(delete(hisobot_live_reports).where(
                hisobot_live_reports.c.id == personal["id"]
            ))
        prior_unit = (await connection.execute(select(hisobot_unit_reports).where(
            hisobot_unit_reports.c.department_id == report.department_id,
            hisobot_unit_reports.c.report_date == report.report_date,
        ))).mappings().one_or_none()
        if prior_unit and prior_unit["reporter_telegram_id"] != report.reporter_telegram_id:
            if prior_unit["submitted_at"] >= report.submitted_at:
                continue
            await connection.execute(delete(hisobot_unit_reports).where(
                hisobot_unit_reports.c.id == prior_unit["id"]
            ))
        saved.append(await _store_unit_report(
            connection, department_id=report.department_id,
            department_name=report.department_name,
            reporter_telegram_id=report.reporter_telegram_id,
            reporter_employee_key=report.reporter_employee_key,
            reporter_name=report.reporter_name,
            reporter_position=report.reporter_position,
            report_scope=report.report_scope, region_name=report.region_name,
            covered_telegram_ids=report.covered_telegram_ids,
            report_date=report.report_date, content=report.content,
            submitted_at=report.submitted_at, is_late=report.is_late,
            source="telegram",
        ))
    return saved


async def import_reports(
    connection: AsyncConnection, reports: list[BridgeReport]
) -> list[HisobotReport]:
    saved = []
    for report in reports:
        if report.report_scope == "hudud" and report.region_name not in HISOBOT_REGIONS:
            raise HTTPException(422, "Неизвестный регион в отчёте.")
        await connection.execute(select(func.pg_advisory_xact_lock(
            func.hashtext(report.telegram_id), func.hashtext(report.report_date.isoformat()),
        )))
        unit = (await connection.execute(select(hisobot_unit_reports).where(
            hisobot_unit_reports.c.reporter_telegram_id == report.telegram_id,
            hisobot_unit_reports.c.report_date == report.report_date,
        ))).mappings().one_or_none()
        if unit:
            if unit["submitted_at"] >= report.submitted_at:
                continue
            await connection.execute(delete(hisobot_unit_reports).where(
                hisobot_unit_reports.c.id == unit["id"]
            ))
        saved.append(await _store_report(
            connection, telegram_id=report.telegram_id, employee_key=report.employee_key,
            full_name=report.full_name, position=report.position,
            report_scope=report.report_scope, region_name=report.region_name,
            report_date=report.report_date, content=report.content,
            submitted_at=report.submitted_at, is_late=report.is_late, source="telegram",
        ))
    return saved


async def report_history_query(
    connection: AsyncConnection, user: AuthenticatedUser, *, team: bool, unit: bool,
) -> Select[Any]:
    grant = await _grant(connection, user)
    table = hisobot_unit_reports if unit else hisobot_live_reports
    if team:
        if not grant["hisobot_manager"] and user.role not in {"admin", "superadmin"}:
            raise HTTPException(403, "Просмотр отчётов сотрудников доступен только руководству.")
        return select(table)
    if unit:
        return select(table).where(
            hisobot_unit_reports.c.reporter_telegram_id == grant["telegram_id"],
        )
    return select(table).where(or_(
        hisobot_live_reports.c.telegram_id == grant["telegram_id"],
        hisobot_live_reports.c.user_id == user.id,
    ))


async def history(connection: AsyncConnection, user: AuthenticatedUser, *,
                  before_date: date | None = None, limit: int = 100) -> list[HisobotReport]:
    query = await report_history_query(connection, user, team=False, unit=False)
    if before_date is not None:
        query = query.where(hisobot_live_reports.c.report_date < before_date)
    rows = (await connection.execute(
        query.order_by(hisobot_live_reports.c.report_date.desc()).limit(limit)
    )).mappings().all()
    return [_report(row) for row in rows]


async def unit_history(
    connection: AsyncConnection, user: AuthenticatedUser, *,
    before_date: date | None = None, limit: int = 100,
) -> list[HisobotUnitReport]:
    query = await report_history_query(connection, user, team=False, unit=True)
    if before_date is not None:
        query = query.where(hisobot_unit_reports.c.report_date < before_date)
    rows = (await connection.execute(query.order_by(
        hisobot_unit_reports.c.report_date.desc()
    ).limit(limit))).mappings().all()
    return [_unit_report(row) for row in rows]


async def management_history(connection: AsyncConnection, user: AuthenticatedUser,
                             start_date: date, end_date: date) -> list[HisobotReport]:
    query = await report_history_query(connection, user, team=True, unit=False)
    if end_date < start_date or (end_date - start_date).days > 366:
        raise HTTPException(422, "Период не может превышать один год.")
    rows = (await connection.execute(query.where(
        hisobot_live_reports.c.report_date.between(start_date, end_date)
    ).order_by(hisobot_live_reports.c.report_date.desc(),
               hisobot_live_reports.c.report_scope,
               hisobot_live_reports.c.region_name,
               hisobot_live_reports.c.full_name))).mappings().all()
    return [_report(row) for row in rows]


async def management_unit_history(
    connection: AsyncConnection, user: AuthenticatedUser,
    start_date: date, end_date: date,
) -> list[HisobotUnitReport]:
    query = await report_history_query(connection, user, team=True, unit=True)
    if end_date < start_date or (end_date - start_date).days > 366:
        raise HTTPException(422, "Период не может превышать один год.")
    rows = (await connection.execute(query.where(
        hisobot_unit_reports.c.report_date.between(start_date, end_date)
    ).order_by(hisobot_unit_reports.c.report_date.desc(),
               hisobot_unit_reports.c.department_name))).mappings().all()
    return [_unit_report(row) for row in rows]


async def bridge_reports(connection: AsyncConnection, start_date: date,
                         end_date: date) -> list[HisobotReport]:
    if end_date < start_date or (end_date - start_date).days > 31:
        raise HTTPException(422, "Период синхронизации не может превышать 31 день.")
    rows = (await connection.execute(select(hisobot_live_reports).where(
        hisobot_live_reports.c.report_date.between(start_date, end_date)
    ).order_by(hisobot_live_reports.c.report_date,
               hisobot_live_reports.c.telegram_id))).mappings().all()
    return [_report(row) for row in rows]


async def bridge_unit_reports(
    connection: AsyncConnection, start_date: date, end_date: date,
) -> list[HisobotUnitReport]:
    if end_date < start_date or (end_date - start_date).days > 31:
        raise HTTPException(422, "Период синхронизации не может превышать 31 день.")
    rows = (await connection.execute(select(hisobot_unit_reports).where(
        hisobot_unit_reports.c.report_date.between(start_date, end_date)
    ).order_by(hisobot_unit_reports.c.report_date,
               hisobot_unit_reports.c.department_id))).mappings().all()
    return [_unit_report(row) for row in rows]


async def bridge_roster(connection: AsyncConnection) -> list[BridgeRosterMember]:
    rows = (await connection.execute(
        select(users, telegram_bot_grants, telegram_identities.c.telegram_id,
               departments.c.id.label("hisobot_department_id"),
               departments.c.name.label("hisobot_department_name"),
               departments.c.lead_user_id.label("hisobot_lead_user_id"))
        .join(telegram_bot_grants, users.c.id == telegram_bot_grants.c.user_id)
        .join(telegram_identities, users.c.id == telegram_identities.c.user_id)
        .outerjoin(departments, departments.c.id == users.c.department_id)
        .where(users.c.status == "active", telegram_bot_grants.c.bot_key == "hisobot",
               telegram_identities.c.telegram_id.is_not(None))
    )).mappings().all()
    department_rows = {
        item["id"]: item
        for item in (await connection.execute(select(departments))).mappings().all()
    }
    roster = []
    for row in rows:
        scope, region = effective_hisobot_scope(
            row["department_id"], department_rows, row["report_scope"], row["region_name"]
        )
        roster.append(BridgeRosterMember(
            telegram_id=row["telegram_id"], employee_key=str(row["id"]),
            full_name=row["full_name"], position=row["job_title"] or "",
            report_scope=scope, region_name=region,
            report_required=bool(row["report_required"]),
            management_access=bool(row["hisobot_manager"]),
            department_id=row["hisobot_department_id"] if row["hisobot_lead_user_id"] else None,
            department_name=row["hisobot_department_name"] if row["hisobot_lead_user_id"] else None,
            department_lead=row["hisobot_lead_user_id"] == row["id"],
        ))
    return roster


async def replace_vacations(connection: AsyncConnection, snapshot: BridgeVacationSnapshot) -> None:
    ids = [item.telegram_id for item in snapshot.vacations]
    if ids:
        await connection.execute(hisobot_live_vacations.delete().where(
            hisobot_live_vacations.c.telegram_id.not_in(ids)
        ))
    else:
        await connection.execute(hisobot_live_vacations.delete())
    now = datetime.now(UTC)
    for item in snapshot.vacations:
        statement = pg_insert(hisobot_live_vacations).values(
            telegram_id=item.telegram_id, starts_date=item.starts_date,
            through_date=item.through_date, updated_at=now
        )
        await connection.execute(statement.on_conflict_do_update(
            index_elements=[hisobot_live_vacations.c.telegram_id],
            set_={"starts_date": item.starts_date,
                  "through_date": item.through_date, "updated_at": now},
        ))


async def report_exemptions(connection: AsyncConnection, start: date,
                            end: date) -> list[BridgeReportExemption]:
    """Approved leave, acknowledged illness and legacy bot vacations by local date."""
    if end < start or (end - start).days > 366:
        raise HTTPException(422, "Период отсутствий не может превышать один год.")
    start_utc = datetime.combine(start, time.min, tzinfo=TASHKENT).astimezone(UTC)
    end_utc = datetime.combine(end, time.max, tzinfo=TASHKENT).astimezone(UTC)
    rows = (await connection.execute(
        select(telegram_identities.c.telegram_id, absence_requests.c.kind,
               absence_requests.c.starts_at, absence_requests.c.ends_at)
        .join(telegram_identities,
              telegram_identities.c.user_id == absence_requests.c.requester_user_id)
        .where(or_(
                   and_(absence_requests.c.kind.in_(("vacation", "personal_time")),
                        absence_requests.c.status == "approved"),
                   and_(absence_requests.c.kind == "sick_leave",
                        absence_requests.c.status == "acknowledged"),
               ),
               absence_requests.c.starts_at <= end_utc,
               absence_requests.c.ends_at >= start_utc,
               telegram_identities.c.telegram_id.is_not(None))
    )).all()
    exemptions: list[BridgeReportExemption] = []
    for row in rows:
        starts = row.starts_at.astimezone(TASHKENT)
        ends = row.ends_at.astimezone(TASHKENT)
        if row.kind == "personal_time":
            day = max(starts.date(), start)
            while day <= min(ends.date(), end):
                deadline = datetime.combine(day, time(18, 30), tzinfo=TASHKENT)
                if starts <= deadline <= ends:
                    exemptions.append(BridgeReportExemption(
                        telegram_id=row.telegram_id, starts_date=day,
                        through_date=day, kind="personal_time",
                    ))
                day += timedelta(days=1)
        else:
            exemptions.append(BridgeReportExemption(
                telegram_id=row.telegram_id, starts_date=starts.date(),
                through_date=ends.date(), kind=row.kind,
            ))
    legacy = (await connection.execute(select(hisobot_live_vacations).where(
        hisobot_live_vacations.c.starts_date <= end,
        hisobot_live_vacations.c.through_date >= start,
    ))).mappings().all()
    exemptions.extend(BridgeReportExemption(
        telegram_id=row["telegram_id"], starts_date=row["starts_date"],
        through_date=row["through_date"], kind="vacation",
    ) for row in legacy)
    return exemptions


async def resolve_reminders(connection: AsyncConnection, day: date, telegram_id: str,
                            scope: str, region_name: str | None,
                            *, covered_telegram_ids: list[str] | None = None) -> None:
    query = select(telegram_identities.c.user_id).where(
        telegram_identities.c.telegram_id.in_(covered_telegram_ids or [telegram_id])
    )
    if scope == "hudud" and region_name:
        regional_ids = [
            member.telegram_id for member in await bridge_roster(connection)
            if member.report_scope == "hudud" and member.region_name == region_name
        ]
        query = select(telegram_identities.c.user_id).where(
            telegram_identities.c.telegram_id.in_(regional_ids)
        )
    user_ids = (await connection.execute(query)).scalars().all()
    if user_ids:
        await connection.execute(update(workspace_notifications).where(
            workspace_notifications.c.user_id.in_(user_ids),
            workspace_notifications.c.event_key.like(f"hisobot:{day.isoformat()}:%"),
            workspace_notifications.c.resolved_at.is_(None),
        ).values(resolved_at=datetime.now(UTC)))


async def _unsubmitted_report_members(
    connection: AsyncConnection, day: date, roster: list[BridgeRosterMember],
) -> list[BridgeRosterMember]:
    if not await reporting_day_required(connection, day):
        return []
    rows = (await connection.execute(select(
        hisobot_live_reports.c.telegram_id, hisobot_live_reports.c.report_scope,
        hisobot_live_reports.c.region_name
    ).where(hisobot_live_reports.c.report_date == day))).all()
    submitted_ids = {row.telegram_id for row in rows}
    submitted_regions = {row.region_name for row in rows
                          if row.report_scope == "hudud" and row.region_name}
    unit_rows = (await connection.execute(select(
        hisobot_unit_reports.c.report_scope, hisobot_unit_reports.c.region_name,
        hisobot_unit_reports.c.covered_telegram_ids,
    ).where(hisobot_unit_reports.c.report_date == day))).all()
    covered_central_ids = {
        telegram_id for row in unit_rows if row.report_scope == "central"
        for telegram_id in row.covered_telegram_ids
    }
    submitted_regions.update(
        row.region_name for row in unit_rows
        if row.report_scope == "hudud" and row.region_name
    )
    exemptions = {item.telegram_id for item in await report_exemptions(
        connection, day, day
    ) if item.starts_date <= day <= item.through_date}
    return [member for member in roster if (
        member.report_required and member.telegram_id not in submitted_ids
        and member.telegram_id not in covered_central_ids
        and member.telegram_id not in exemptions
        and not (member.report_scope == "hudud" and member.region_name in submitted_regions)
    )]


async def collapse_hisobot_notification_backlog(
    connection: AsyncConnection, now: datetime | None = None, *, user_id: UUID | None = None,
) -> int:
    """Archive expired slots without fabricating read/delivery receipts; keep one dated notice."""
    current = local_now(now)
    cutoff = current if current.time().replace(tzinfo=None) >= REPORT_DEADLINE else (
        datetime.combine(current.date(), time.min, tzinfo=TASHKENT)
    )
    query = select(workspace_notifications).where(
        workspace_notifications.c.kind == "hisobot",
        workspace_notifications.c.is_reminder.is_(True),
        workspace_notifications.c.event_key.like("hisobot:%"),
        workspace_notifications.c.occurred_at < cutoff.astimezone(UTC),
        workspace_notifications.c.dismissed_at.is_(None),
    )
    if user_id is not None:
        query = query.where(workspace_notifications.c.user_id == user_id)
    rows = (await connection.execute(
        query.order_by(workspace_notifications.c.id).with_for_update()
    )).mappings().all()
    if not rows:
        return 0
    utc_now = current.astimezone(UTC)
    await connection.execute(update(workspace_notifications).where(
        workspace_notifications.c.id.in_([row["id"] for row in rows]),
    ).values(
        resolved_at=func.coalesce(workspace_notifications.c.resolved_at, utc_now),
        dismissed_at=utc_now,
    ))
    latest: dict[UUID, date] = {}
    required_days: dict[date, bool] = {}
    for row in rows:
        day = row["occurred_at"].astimezone(TASHKENT).date()
        if day not in required_days:
            required_days[day] = await reporting_day_required(connection, day)
        if (not row["read_at"] and not row["desktop_delivered_at"]
                and required_days[day]):
            latest[row["user_id"]] = max(latest.get(row["user_id"], day), day)
    if not latest:
        return len(rows)
    roster = await bridge_roster(connection)
    missing_by_day = {
        day: {member.employee_key for member in await _unsubmitted_report_members(
            connection, day, roster
        )} for day in set(latest.values())
    }
    from .repository import _upsert_notification

    changed = len(rows)
    for recipient_id, day in latest.items():
        if str(recipient_id) not in missing_by_day[day]:
            continue
        event_key = f"hisobot:{day.isoformat()}:missed"
        # A late legacy slot must not resurrect an older warning after a newer one was read.
        if await connection.scalar(select(workspace_notifications.c.id).where(
            workspace_notifications.c.user_id == recipient_id,
            workspace_notifications.c.kind == "hisobot",
            workspace_notifications.c.event_key.like("hisobot:%:missed"),
            workspace_notifications.c.event_key >= event_key,
        )):
            continue
        await connection.execute(update(workspace_notifications).where(
            workspace_notifications.c.user_id == recipient_id,
            workspace_notifications.c.kind == "hisobot",
            workspace_notifications.c.event_key.like("hisobot:%:missed"),
            workspace_notifications.c.event_key < event_key,
            workspace_notifications.c.read_at.is_(None),
            workspace_notifications.c.dismissed_at.is_(None),
        ).values(resolved_at=utc_now, dismissed_at=utc_now))
        await _upsert_notification(
            connection, user_id=recipient_id, event_key=event_key, kind="hisobot",
            priority="attention",
            title=("AI Hisobot · опоздавший" if day == current.date()
                   and current.time().replace(tzinfo=None) < REPORT_CLOSE
                   else "AI Hisobot · пропущен отчёт"),
            body=(f"Отчёт за {day:%d.%m.%Y} не отправлен до 18:30. "
                  "Его ещё можно отправить до 21:00; он войдёт в итоговый PDF с отметкой."  # noqa: RUF001
                  if day == current.date() and current.time().replace(tzinfo=None) < REPORT_CLOSE
                  else f"Отчёт за {day:%d.%m.%Y} не отправлен до 21:00."),
            section="ai_hisobot", entity_id=None,
            requires_action=(day == current.date()
                             and current.time().replace(tzinfo=None) < REPORT_CLOSE),
            occurred_at=current, is_reminder=False,
        )
        changed += 1
    return changed


async def materialize_hisobot_reminders(connection: AsyncConnection,
                                       now: datetime | None = None) -> int:
    current = local_now(now)
    changed = await collapse_hisobot_notification_backlog(connection, current)
    clock = current.time().replace(tzinfo=None)
    if clock >= REPORT_CLOSE:
        await connection.execute(update(workspace_notifications).where(
            workspace_notifications.c.kind == "hisobot",
            workspace_notifications.c.event_key == f"hisobot:{current.date().isoformat()}:missed",
            workspace_notifications.c.resolved_at.is_(None),
        ).values(
            title="AI Hisobot · пропущен отчёт",
            body=f"Отчёт за {current.date():%d.%m.%Y} не отправлен до 21:00.",
            requires_action=False,
        ))
    due = [slot for slot in REMINDER_SLOTS if slot <= clock]
    if (not await reporting_day_required(connection, current.date())
            or clock >= REPORT_DEADLINE or not due):
        return changed
    slot = due[-1]
    pending = await _unsubmitted_report_members(
        connection, current.date(), await bridge_roster(connection)
    )
    event_key = f"hisobot:{current.date().isoformat()}:{slot:%H%M}"
    # Older slots are superseded, not queued for the next launch. Keep history in storage.
    retired = await connection.execute(update(workspace_notifications).where(
        workspace_notifications.c.kind == "hisobot",
        workspace_notifications.c.is_reminder.is_(True),
        workspace_notifications.c.event_key.like(f"hisobot:{current.date().isoformat()}:%"),
        workspace_notifications.c.dismissed_at.is_(None),
        or_(
            workspace_notifications.c.user_id.not_in([UUID(m.employee_key) for m in pending]),
            and_(workspace_notifications.c.event_key != event_key,
                 workspace_notifications.c.occurred_at <= current.astimezone(UTC)),
        ),
    ).values(
        resolved_at=func.coalesce(workspace_notifications.c.resolved_at, current.astimezone(UTC)),
        dismissed_at=current.astimezone(UTC),
    ).returning(workspace_notifications.c.id))
    changed += len(retired.scalars().all())
    from .repository import _upsert_notification

    for member in pending:
        user_id = UUID(member.employee_key)
        if await connection.scalar(select(workspace_notifications.c.id).where(
            workspace_notifications.c.user_id == user_id,
            workspace_notifications.c.event_key == event_key,
        )):
            continue
        draft_owner = await load_authenticated_user(connection, user_id)
        if draft_owner is None:
            continue
        await ensure_activity_draft(connection, draft_owner, current)
        await _upsert_notification(
            connection, user_id=user_id, event_key=event_key, kind="hisobot",
            priority="attention", title="AI Hisobot · черновик отчёта готов",
            body=("Собрали черновик по вашим действиям в Workspace. "
                  "Проверьте, дополните и отправьте отчёт до 18:30. "
                  "Самостоятельно ничего не отправляется."),
            section="ai_hisobot", entity_id=None, requires_action=True,
            occurred_at=current, is_reminder=True,
        )
        changed += 1
    return changed
