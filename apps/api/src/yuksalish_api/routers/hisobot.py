"""Employee Hisobot UI API and authenticated bot-to-server bridge."""

import hmac
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from sqlalchemy import func, update
from sqlalchemy.ext.asyncio import AsyncConnection

from ..access_control import ensure_module_action
from ..auth import AuthenticatedUser, require_user
from ..database import get_connection
from ..hisobot_schemas import (
    BridgeReportBatch,
    BridgeReportExemption,
    BridgeReportingDays,
    BridgeRosterMember,
    BridgeUnitReportBatch,
    BridgeVacationSnapshot,
    HisobotActivityDraft,
    HisobotDraftSeenInput,
    HisobotProfile,
    HisobotReport,
    HisobotReportingDay,
    HisobotReportingDayInput,
    HisobotReportInput,
    HisobotUnitReport,
)
from ..hisobot_service import (
    bridge_reporting_days,
    bridge_reports,
    bridge_roster,
    bridge_unit_reports,
    history,
    import_reports,
    import_unit_reports,
    local_now,
    management_history,
    management_unit_history,
    materialize_hisobot_reminders,
    profile,
    replace_vacations,
    report_exemptions,
    reporting_day_status,
    set_reporting_day,
    submit_report,
    submit_unit_report,
    unit_history,
)
from ..tables import hisobot_activity_drafts

router = APIRouter(prefix="/hisobot", tags=["hisobot"])


def require_bridge(request: Request, authorization: Annotated[str | None, Header()] = None) -> None:
    configured = request.app.state.settings.hisobot_bridge_token.get_secret_value()
    if not configured or len(configured) < 32 or not authorization:
        raise HTTPException(401, "Hisobot bridge is not configured or authenticated")
    scheme, _, supplied = authorization.partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(supplied, configured):
        raise HTTPException(401, "Invalid Hisobot bridge credential")


@router.get("/me", response_model=HisobotProfile)
async def get_me(
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> HisobotProfile:
    return await profile(connection, user)


@router.get("/reporting-days/{report_date}", response_model=HisobotReportingDay)
async def get_reporting_day(
    report_date: date,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> HisobotReportingDay:
    if user.role not in {"admin", "superadmin"}:
        raise HTTPException(403, "Управлять отчётными днями может только администратор.")
    return await reporting_day_status(connection, report_date)


@router.put("/reporting-days/{report_date}", response_model=HisobotReportingDay)
async def put_reporting_day(
    report_date: date,
    payload: HisobotReportingDayInput,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    request: Request,
) -> HisobotReportingDay:
    result = await set_reporting_day(
        connection, user, report_date, force_required=payload.force_required,
    )
    if payload.force_required and report_date == local_now().date():
        await materialize_hisobot_reminders(connection)
    await request.app.state.event_bus.publish({"type": "hisobot.reporting_day.updated"})
    return result


@router.get("/me/activity-draft", response_model=HisobotActivityDraft | None)
async def get_my_activity_draft(
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> HisobotActivityDraft | None:
    await ensure_module_action(connection, user, "ai_hisobot", "view")
    return (await profile(connection, user)).activity_draft


@router.post("/me/activity-draft/seen", status_code=204)
async def acknowledge_activity_draft(
    payload: HisobotDraftSeenInput,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> None:
    await ensure_module_action(connection, user, "ai_hisobot", "view")
    current_profile = await profile(connection, user)
    if payload.report_date != current_profile.today:
        raise HTTPException(409, "Черновик относится к другому дню. Обновите страницу.")
    await connection.execute(update(hisobot_activity_drafts).where(
        hisobot_activity_drafts.c.user_id == user.id,
        hisobot_activity_drafts.c.report_date == payload.report_date,
    ).values(seen_at=func.coalesce(hisobot_activity_drafts.c.seen_at, datetime.now(UTC))))


@router.put("/me/report", response_model=HisobotReport)
async def put_my_report(
    payload: HisobotReportInput,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    request: Request,
) -> HisobotReport:
    report = await submit_report(connection, user, payload)
    await request.app.state.event_bus.publish({"type": "hisobot.report.updated"})
    return report


@router.put("/me/unit-report", response_model=HisobotUnitReport)
async def put_my_unit_report(
    payload: HisobotReportInput,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    request: Request,
) -> HisobotUnitReport:
    report = await submit_unit_report(connection, user, payload)
    await request.app.state.event_bus.publish({"type": "hisobot.report.updated"})
    return report


@router.get("/me/history", response_model=list[HisobotReport])
async def get_my_history(
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    before_date: date | None = None,
) -> list[HisobotReport]:
    return await history(connection, user, before_date=before_date)


@router.get("/me/unit-history", response_model=list[HisobotUnitReport])
async def get_my_unit_history(
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    before_date: date | None = None,
) -> list[HisobotUnitReport]:
    return await unit_history(connection, user, before_date=before_date)


@router.get("/reports", response_model=list[HisobotReport])
async def get_reports(
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    start_date: date,
    end_date: date,
) -> list[HisobotReport]:
    return await management_history(connection, user, start_date, end_date)


@router.get("/unit-reports", response_model=list[HisobotUnitReport])
async def get_unit_reports(
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    start_date: date,
    end_date: date,
) -> list[HisobotUnitReport]:
    return await management_unit_history(connection, user, start_date, end_date)


@router.get("/bridge/roster", response_model=list[BridgeRosterMember],
            dependencies=[Depends(require_bridge)])
async def get_bridge_roster(
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> list[BridgeRosterMember]:
    return await bridge_roster(connection)


@router.get("/bridge/reporting-days", response_model=BridgeReportingDays,
            dependencies=[Depends(require_bridge)])
async def get_bridge_reporting_days(
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    start_date: Annotated[date, Query()],
    end_date: Annotated[date, Query()],
) -> BridgeReportingDays:
    return await bridge_reporting_days(connection, start_date, end_date)


@router.put("/bridge/reports", response_model=list[HisobotReport],
            dependencies=[Depends(require_bridge)])
async def put_bridge_reports(
    payload: BridgeReportBatch,
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    request: Request,
) -> list[HisobotReport]:
    reports = await import_reports(connection, payload.reports)
    if reports:
        await request.app.state.event_bus.publish({"type": "hisobot.report.updated"})
    return reports


@router.get("/bridge/reports", response_model=list[HisobotReport],
            dependencies=[Depends(require_bridge)])
async def get_bridge_reports(
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    start_date: Annotated[date, Query()],
    end_date: Annotated[date, Query()],
) -> list[HisobotReport]:
    return await bridge_reports(connection, start_date, end_date)


@router.put("/bridge/unit-reports", response_model=list[HisobotUnitReport],
            dependencies=[Depends(require_bridge)])
async def put_bridge_unit_reports(
    payload: BridgeUnitReportBatch,
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    request: Request,
) -> list[HisobotUnitReport]:
    reports = await import_unit_reports(connection, payload.reports)
    if reports:
        await request.app.state.event_bus.publish({"type": "hisobot.report.updated"})
    return reports


@router.get("/bridge/unit-reports", response_model=list[HisobotUnitReport],
            dependencies=[Depends(require_bridge)])
async def get_bridge_unit_reports(
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    start_date: Annotated[date, Query()],
    end_date: Annotated[date, Query()],
) -> list[HisobotUnitReport]:
    return await bridge_unit_reports(connection, start_date, end_date)


@router.put("/bridge/vacations", dependencies=[Depends(require_bridge)])
async def put_bridge_vacations(
    payload: BridgeVacationSnapshot,
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> dict[str, int]:
    await replace_vacations(connection, payload)
    return {"count": len(payload.vacations)}


@router.get("/bridge/report-exemptions", response_model=list[BridgeReportExemption],
            dependencies=[Depends(require_bridge)])
async def get_report_exemptions(
    connection: Annotated[AsyncConnection, Depends(get_connection)],
    start_date: Annotated[date, Query()],
    end_date: Annotated[date, Query()],
) -> list[BridgeReportExemption]:
    return await report_exemptions(connection, start_date, end_date)
