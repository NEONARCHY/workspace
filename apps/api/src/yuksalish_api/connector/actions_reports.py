"""Read report sections under the same reviewer and employee scopes as Workspace."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select

from .. import annual_report_service as annual
from .. import monthly_report_service as monthly
from ..annual_report_schemas import AnnualReport
from ..hisobot_service import local_now, report_history_query
from ..monthly_report_schemas import MonthlyReport
from ..monthly_report_tables import cycles, members, reports
from ..tables import hisobot_live_reports, hisobot_unit_reports
from .action_types import ActionContext, ToolInput, tool
from .contracts import JsonDict, obj

_MONTHLY_SCOPE = "workspace.reports.monthly.read"
_ANNUAL_SCOPE = "workspace.reports.annual.read"
_HISOBOT_SCOPE = "workspace.hisobot.read"


class ReportPage(ToolInput):
    offset: int = Field(default=0, ge=0, le=10000)
    limit: int = Field(default=25, ge=1, le=50)


class MonthlyInput(ReportPage):
    month: date | None = None


class HisobotInput(ToolInput):
    audience: Literal["mine", "team"] = "mine"
    kind: Literal["individual", "unit"] = "individual"
    start_date: date | None = None
    end_date: date | None = None
    report_id: UUID | None = None
    offset: int = Field(default=0, ge=0, le=10000)
    limit: int = Field(default=10, ge=1, le=20)


def submission(report: MonthlyReport | AnnualReport | None) -> JsonDict | None:
    if report is None:
        return None
    return obj({
        "reportId": report.id, "submittedAt": report.submitted_at.isoformat(),
        "isLate": report.is_late, "comment": report.comment[:2000],
        "attachments": [{"fileName": item.name, "size": item.size} for item in report.files],
    })


def employee_row(
    name: str, department: str, report: MonthlyReport | AnnualReport | None,
) -> JsonDict:
    return obj({"name": name, "department": department, "submission": submission(report)})


async def monthly_status(ctx: ActionContext, params: MonthlyInput) -> JsonDict:
    c, actor = ctx.connection, ctx.user
    await ctx.require(monthly.MODULE, "view")
    today = datetime.now(monthly.ZONE).date()
    month = params.month or monthly.reporting_month(today) or today.replace(day=1)
    if month.day != 1:
        raise HTTPException(422, "Укажите первое число отчётного месяца.")
    chair, deputy, _accountant = await monthly._actors(c)
    reviewer = actor.role in {"admin", "superadmin"} or actor.id in {chair, deputy}
    own = (await c.execute(select(reports).where(
        reports.c.month == month, reports.c.user_id == actor.id,
    ).order_by(reports.c.revision.desc()).limit(1))).mappings().first()
    record = (await c.execute(select(cycles).where(cycles.c.month == month))).mappings().first()
    own_member = await c.scalar(select(members.c.user_id).where(
        members.c.month == month, members.c.user_id == actor.id,
        members.c.exemption_reason.is_(None),
    ))
    result = obj({
        "month": month.isoformat(), "canReviewTeam": reviewer,
        "mySubmission": submission(monthly.report_response(own)) if own else None,
        "cycle": None, "members": [], "nextOffset": None,
    })
    if record is None or not (
        reviewer or own_member is not None or record["accountant_id"] == actor.id
    ):
        return result
    cycle = await monthly._cycle_response(c, record, roster=reviewer)
    end = params.offset + params.limit
    result.update(obj({
        "cycle": {
            "expected": cycle.total, "submitted": cycle.submitted,
            "missing": cycle.total - cycle.submitted,
            "deadline": cycle.deadline.isoformat() if cycle.deadline else None,
            "payrollAuthorizedAt": cycle.authorized_at.isoformat() if cycle.authorized_at else None,
        },
        "members": [
            employee_row(item.name, item.department, item.report)
            for item in cycle.members[params.offset:end]
        ],
        "nextOffset": end if end < len(cycle.members) else None,
    }))
    return result


async def annual_status(ctx: ActionContext, params: ReportPage) -> JsonDict:
    snapshot = await annual.overview(ctx.connection, ctx.user, materialize_roster=False)
    end = params.offset + params.limit
    return obj({
        "year": snapshot.year, "deadline": snapshot.deadline.isoformat(),
        "canReviewTeam": snapshot.can_review, "mySubmission": submission(snapshot.report),
        "expected": len(snapshot.members) if snapshot.can_review else None,
        "submitted": sum(item.report is not None for item in snapshot.members)
        if snapshot.can_review else None,
        "members": [
            employee_row(item.name, item.department, item.report)
            for item in snapshot.members[params.offset:end]
        ],
        "nextOffset": end if end < len(snapshot.members) else None,
    })


async def hisobot_history(ctx: ActionContext, params: HisobotInput) -> JsonDict:
    await ctx.require("ai_hisobot", "view")
    unit = params.kind == "unit"
    table = hisobot_unit_reports if unit else hisobot_live_reports
    query = await report_history_query(
        ctx.connection, ctx.user, team=params.audience == "team", unit=unit,
    )
    if params.report_id is not None:
        rows = (await ctx.connection.execute(
            query.where(table.c.id == params.report_id),
        )).mappings().all()
        if not rows:
            raise HTTPException(404, "Отчёт не найден.")
    else:
        end = params.end_date or local_now().date()
        start = params.start_date or date.fromordinal(max(1, end.toordinal() - 6))
        if end < start or (end - start).days > 366:
            raise HTTPException(422, "Выберите период не длиннее одного года.")
        rows = (await ctx.connection.execute(query.where(
            table.c.report_date.between(start, end),
        ).order_by(table.c.report_date.desc(), table.c.id)
            .offset(params.offset).limit(params.limit + 1))).mappings().all()
    text_limit = 20000 if params.report_id is not None else 1200
    return obj({
        "items": [{
            "reportId": str(row["id"]), "reportDate": row["report_date"].isoformat(),
            "submittedAt": row["submitted_at"].isoformat(), "isLate": row["is_late"],
            "name": row["reporter_name"] if unit else row["full_name"],
            "department": row["department_name"] if unit else None,
            "region": row["region_name"], "text": row["content"][:text_limit],
            "textTruncated": len(row["content"]) > text_limit,
        } for row in rows[:params.limit]],
        "nextOffset": params.offset + params.limit if len(rows) > params.limit else None,
    })


TOOLS = (
    tool(
        "get_monthly_report_status", _MONTHLY_SCOPE, monthly.MODULE, MonthlyInput, monthly_status,
        "Месячные отчёты за запрошенный период. Собственная сдача и статус расчёта зарплаты "
        "по правам. Руководителю доступны сотрудники, которые сдали или ещё не сдали отчёт.",
        read_only=True,
    ),
    tool(
        "get_annual_report_status", _ANNUAL_SCOPE, monthly.MODULE, ReportPage, annual_status,
        "Годовой отчёт за открытый отчётный год, срок и собственная сдача. Список сотрудников "
        "доступен управляющим отчётами по правам Workspace.",
        read_only=True,
    ),
    tool(
        "list_hisobot_reports", _HISOBOT_SCOPE, "ai_hisobot", HisobotInput, hisobot_history,
        "Мои или доступные руководителю отчёты AI Hisobot. Укажите individual для отчётов "
        "сотрудников, unit для подразделений. Передайте reportId, чтобы прочитать весь текст.",
        read_only=True,
    ),
)
