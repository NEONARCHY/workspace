"""Project pages stay bounded; portfolio totals never depend on the current page."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    DateTime,
    String,
    and_,
    case,
    cast,
    func,
    literal,
    or_,
    select,
    true,
    type_coerce,
    union,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql.selectable import Subquery

from .auth import AuthenticatedUser
from .project_hub_paging_schemas import (
    ProjectHubPageQuery,
    ProjectHubPageResponse,
    ProjectHubPagination,
    ProjectHubPortfolioBudget,
    ProjectHubPortfolioCounts,
    ProjectHubPortfolioDeadline,
    ProjectHubPortfolioMember,
    ProjectHubPortfolioSummary,
    ProjectHubProjectSummary,
)
from .project_hub_service import (
    _can_view_all_projects,
    _item_response,
    _project_response,
    _workstream_response,
)
from .repository import WorkspaceRepositoryError
from .tables import (
    project_hub_item_assignees as assignees,
)
from .tables import (
    project_hub_items as items,
)
from .tables import (
    project_hub_people as project_people,
)
from .tables import (
    project_hub_projects as projects,
)
from .tables import (
    project_hub_workstreams as streams,
)
from .tables import (
    users,
)

PAGE_SIZE = 15
OPEN_STATES = ("planned", "active")


def portfolio_visibility(user: AuthenticatedUser) -> ColumnElement[bool]:
    """Exactly the portfolio scope: administrators/executives, manager, responsible."""
    if _can_view_all_projects(user):
        return true()
    return or_(
        projects.c.manager_user_id == user.id,
        select(project_people.c.user_id)
        .where(
            project_people.c.project_id == projects.c.id,
            project_people.c.user_id == user.id,
            project_people.c.kind == "responsible",
        )
        .correlate(projects)
        .exists(),
    )


def _item_stats(now: datetime) -> Subquery:
    return (
        select(
            items.c.project_id,
            func.count().filter(items.c.status.in_(OPEN_STATES)).label("open"),
            func.count()
            .filter(
                and_(
                    items.c.status.in_(OPEN_STATES),
                    items.c.due_at < now,
                )
            )
            .label("overdue"),
            func.count().filter(items.c.status == "rejected").label("rejected"),
            func.count().filter(items.c.status == "completed").label("completed"),
            func.count().filter(items.c.status == "cancelled").label("cancelled"),
            func.count().filter(items.c.status != "cancelled").label("progress_total"),
        )
        .group_by(items.c.project_id)
        .subquery("project_item_stats")
    )


def _participant(project_id: ColumnElement[UUID], user_id: UUID) -> ColumnElement[bool]:
    responsible = (
        select(project_people.c.user_id)
        .where(
            project_people.c.project_id == project_id,
            project_people.c.user_id == user_id,
            project_people.c.kind == "responsible",
        )
        .exists()
    )
    assigned = (
        select(assignees.c.user_id)
        .join(
            items,
            items.c.id == assignees.c.item_id,
        )
        .where(items.c.project_id == project_id, assignees.c.user_id == user_id)
        .exists()
    )
    return and_(projects.c.manager_user_id != user_id, or_(responsible, assigned))


async def _portfolio_members(
    connection: AsyncConnection,
    visible: ColumnElement[bool],
    now: datetime,
) -> list[ProjectHubPortfolioMember]:
    visible_ids = select(projects.c.id).where(visible)
    managers = (
        (
            await connection.execute(
                select(
                    projects.c.manager_user_id,
                    func.count().label("count"),
                )
                .where(visible)
                .group_by(projects.c.manager_user_id)
            )
        )
        .mappings()
        .all()
    )
    participant_pairs = union(
        select(project_people.c.user_id, project_people.c.project_id)
        .join(
            projects,
            projects.c.id == project_people.c.project_id,
        )
        .where(
            visible,
            project_people.c.kind == "responsible",
            project_people.c.user_id != projects.c.manager_user_id,
        ),
        select(assignees.c.user_id, items.c.project_id)
        .join(
            items,
            items.c.id == assignees.c.item_id,
        )
        .join(projects, projects.c.id == items.c.project_id)
        .where(
            visible,
            assignees.c.user_id != projects.c.manager_user_id,
        ),
    ).subquery("project_participants")
    participants = (
        (
            await connection.execute(
                select(
                    participant_pairs.c.user_id,
                    func.count().label("count"),
                ).group_by(participant_pairs.c.user_id)
            )
        )
        .mappings()
        .all()
    )
    work = (
        (
            await connection.execute(
                select(
                    assignees.c.user_id,
                    func.count().label("open"),
                    func.count().filter(items.c.due_at < now).label("overdue"),
                )
                .join(items, items.c.id == assignees.c.item_id)
                .join(
                    projects,
                    projects.c.id == items.c.project_id,
                )
                .where(
                    projects.c.id.in_(visible_ids),
                    projects.c.lifecycle_status == "active",
                    items.c.status.in_(OPEN_STATES),
                )
                .group_by(assignees.c.user_id)
            )
        )
        .mappings()
        .all()
    )
    result: dict[str, ProjectHubPortfolioMember] = {}
    for row in managers:
        identifier = str(row["manager_user_id"])
        result[identifier] = ProjectHubPortfolioMember(
            id=identifier,
            managing=row["count"],
            participating=0,
            open_works=0,
            overdue_works=0,
        )
    for row in participants:
        identifier = str(row["user_id"])
        member = result.setdefault(
            identifier,
            ProjectHubPortfolioMember(
                id=identifier,
                managing=0,
                participating=0,
                open_works=0,
                overdue_works=0,
            ),
        )
        member.participating = row["count"]
    for row in work:
        identifier = str(row["user_id"])
        member = result.setdefault(
            identifier,
            ProjectHubPortfolioMember(
                id=identifier,
                managing=0,
                participating=0,
                open_works=0,
                overdue_works=0,
            ),
        )
        member.open_works, member.overdue_works = row["open"], row["overdue"]
    return sorted(
        result.values(),
        key=lambda member: (
            -member.managing,
            -member.participating,
            member.id,
        ),
    )


async def _portfolio_deadlines(
    connection: AsyncConnection,
    visible: ColumnElement[bool],
    end_at: ColumnElement[datetime],
    query: ProjectHubPageQuery,
    now: datetime,
) -> tuple[list[ProjectHubPortfolioDeadline], dict[str, int], ProjectHubPagination]:
    project_dates = select(
        projects.c.id.label("project_id"),
        projects.c.title.label("project_title"),
        literal(None).label("workstream_id"),
        literal(None).label("item_id"),
        literal("project").label("kind"),
        projects.c.title.label("title"),
        cast(projects.c.end_date, String).label("due"),
        end_at.label("time"),
        projects.c.manager_user_id.label("manager_id"),
    ).where(visible, projects.c.lifecycle_status == "active", projects.c.end_date.is_not(None))
    work_dates = (
        select(
            projects.c.id.label("project_id"),
            projects.c.title.label("project_title"),
            items.c.workstream_id,
            items.c.id.label("item_id"),
            items.c.kind,
            items.c.title,
            cast(items.c.due_at, String).label("due"),
            items.c.due_at.label("time"),
            projects.c.manager_user_id.label("manager_id"),
        )
        .join(items, items.c.project_id == projects.c.id)
        .join(
            streams,
            streams.c.id == items.c.workstream_id,
        )
        .where(
            visible,
            projects.c.lifecycle_status == "active",
            items.c.status.in_(OPEN_STATES),
            items.c.due_at.is_not(None),
        )
    )
    dates = union_all(project_dates, work_dates).subquery("portfolio_deadlines")
    periods = {
        "all": true(),
        "overdue": dates.c.time < now,
        "week": and_(dates.c.time >= now, dates.c.time <= now + timedelta(days=7)),
        "month": and_(dates.c.time >= now, dates.c.time <= now + timedelta(days=30)),
    }
    counts_row = (
        (
            await connection.execute(
                select(
                    *(
                        func.count().filter(predicate).label(key)
                        for key, predicate in periods.items()
                    )
                ).select_from(dates)
            )
        )
        .mappings()
        .one()
    )
    counts = {key: int(counts_row[key]) for key in periods}
    total = counts[query.deadline_period]
    offset = min(query.deadline_offset, max(0, ((total - 1) // PAGE_SIZE) * PAGE_SIZE))
    rows = (
        (
            await connection.execute(
                select(dates)
                .where(
                    periods[query.deadline_period],
                )
                .order_by(dates.c.time, dates.c.title, dates.c.project_id, dates.c.item_id)
                .offset(offset)
                .limit(PAGE_SIZE)
            )
        )
        .mappings()
        .all()
    )
    item_ids = [row["item_id"] for row in rows if row["item_id"] is not None]
    people: dict[UUID, list[str]] = {}
    if item_ids:
        for row in (
            await connection.execute(
                select(assignees).where(
                    assignees.c.item_id.in_(item_ids),
                )
            )
        ).mappings():
            people.setdefault(row["item_id"], []).append(str(row["user_id"]))
    deadlines = [
        ProjectHubPortfolioDeadline(
            id=f"project:{row['project_id']}"
            if row["kind"] == "project"
            else f"work:{row['item_id']}",
            project_id=str(row["project_id"]),
            project_title=row["project_title"],
            workstream_id=str(row["workstream_id"]) if row["workstream_id"] else None,
            item_id=str(row["item_id"]) if row["item_id"] else None,
            kind=row["kind"],
            title=row["title"],
            due=row["due"]
            if row["kind"] == "project"
            else datetime.fromisoformat(row["due"]).isoformat(),
            time=int(row["time"].timestamp() * 1000),
            person_ids=[str(row["manager_id"])]
            if row["kind"] == "project"
            else people.get(row["item_id"], []),
        )
        for row in rows
    ]
    return (
        deadlines,
        counts,
        ProjectHubPagination(
            offset=offset,
            total=total,
            has_more=offset + PAGE_SIZE < total,
        ),
    )


async def load_project_page(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    query: ProjectHubPageQuery,
    *,
    now: datetime | None = None,
) -> ProjectHubPageResponse:
    current = now or datetime.now(UTC)
    visible = portfolio_visibility(user)
    stats = _item_stats(current)
    # Date-only ends remain inclusive in the viewer's local timezone, matching
    # projectEndTime in the renderer. Work deadlines keep their stored timezone.
    local_end = cast(projects.c.end_date, DateTime()) + timedelta(days=1, milliseconds=-1)
    end_at: ColumnElement[datetime] = func.timezone(query.timezone or "UTC", local_end)
    if query.timezone is None:
        end_at = end_at + timedelta(minutes=query.timezone_offset)
    # PostgreSQL timezone(zone, local timestamp) returns timestamptz. Keep that
    # result type after legacy interval arithmetic so asyncpg binds aware times.
    end_at = type_coerce(end_at, DateTime(timezone=True))
    active = projects.c.lifecycle_status == "active"
    overdue = case((active, func.coalesce(stats.c.overdue, 0)), else_=0)
    attention = and_(
        active,
        or_(func.coalesce(end_at < current, False), overdue > 0,
            func.coalesce(stats.c.rejected, 0) > 0),
    )
    ending = and_(active, end_at >= current, end_at <= current + timedelta(days=30))
    source = projects.outerjoin(stats, stats.c.project_id == projects.c.id)
    counts = (
        (
            await connection.execute(
                select(
                    func.count().label("all"),
                    func.count().filter(active).label("active"),
                    func.count()
                    .filter(projects.c.lifecycle_status == "completed")
                    .label("completed"),
                    func.count().filter(attention).label("attention"),
                    func.count().filter(ending).label("ending"),
                )
                .select_from(source)
                .where(visible)
            )
        )
        .mappings()
        .one()
    )
    budget_rows = (
        (
            await connection.execute(
                select(
                    projects.c.currency,
                    func.sum(projects.c.budget).label("amount"),
                    func.coalesce(func.sum(projects.c.budget).filter(active), 0).label(
                        "active_amount"
                    ),
                    func.count().label("count"),
                )
                .where(visible)
                .group_by(projects.c.currency)
                .order_by(projects.c.currency)
            )
        )
        .mappings()
        .all()
    )

    filters = [visible]
    if query.slice in {"active", "completed"}:
        filters.append(projects.c.lifecycle_status == query.slice)
    elif query.slice == "attention":
        filters.append(attention)
    elif query.slice == "ending":
        filters.append(ending)
    if query.currency != "all":
        filters.append(projects.c.currency == query.currency)
    if query.person_id:
        filters.append(
            projects.c.manager_user_id == query.person_id
            if query.person_role == "manager"
            else _participant(projects.c.id, query.person_id)
        )
    if search := query.query.strip():
        matching_names = select(users.c.id).where(
            users.c.full_name.icontains(search, autoescape=True)
        )
        responsible_names = select(project_people.c.project_id).where(
            project_people.c.user_id.in_(matching_names),
            project_people.c.kind == "responsible",
        )
        assignee_names = (
            select(items.c.project_id)
            .join(
                assignees,
                assignees.c.item_id == items.c.id,
            )
            .where(assignees.c.user_id.in_(matching_names))
        )
        filters.append(
            or_(
                projects.c.title.icontains(search, autoescape=True),
                projects.c.code.icontains(search, autoescape=True),
                projects.c.manager_user_id.in_(matching_names),
                projects.c.id.in_(responsible_names),
                projects.c.id.in_(assignee_names),
            )
        )
    total = int(
        await connection.scalar(select(func.count()).select_from(source).where(*filters)) or 0
    )
    offset = min(query.offset, max(0, ((total - 1) // PAGE_SIZE) * PAGE_SIZE))
    ordering: list[ColumnElement[Any]] = []
    if query.sort == "attention":
        ordering.extend((attention.desc(), overdue.desc()))
    if query.sort == "updated":
        ordering.append(projects.c.updated_at.desc())
    elif query.sort != "title":
        ordering.append(end_at.asc().nulls_last())
    ordering.extend((projects.c.title.asc(), projects.c.id.asc()))
    if query.focus_id:
        ranked = select(projects.c.id, func.row_number().over(order_by=ordering).label("position"))
        ranking = ranked.select_from(source).where(*filters).subquery("ranked_projects")
        position = await connection.scalar(
            select(ranking.c.position).where(
                ranking.c.id == query.focus_id,
            )
        )
        if position is None:
            raise WorkspaceRepositoryError(404, "Project was not found")
        offset = ((int(position) - 1) // PAGE_SIZE) * PAGE_SIZE
    project_rows = (
        (
            await connection.execute(
                select(projects)
                .select_from(source)
                .where(
                    *filters,
                )
                .order_by(*ordering)
                .offset(offset)
                .limit(PAGE_SIZE)
            )
        )
        .mappings()
        .all()
    )
    project_ids = [row["id"] for row in project_rows]
    detail_id = (
        (query.detail_id if query.detail_id in project_ids else next(iter(project_ids), None))
        if query.include_detail
        else None
    )
    workstream_rows = (
        (
            await connection.execute(
                select(streams)
                .where(
                    streams.c.project_id == detail_id,
                )
                .order_by(streams.c.sort_order, streams.c.created_at, streams.c.id)
            )
        )
        .mappings()
        .all()
    )
    item_rows = (
        (
            await connection.execute(
                select(items)
                .where(
                    items.c.project_id == detail_id,
                )
                .order_by(items.c.due_at.asc().nulls_last(), items.c.id)
            )
        )
        .mappings()
        .all()
    )
    deadlines, deadline_counts, deadline_page = await _portfolio_deadlines(
        connection,
        visible,
        end_at,
        query,
        current,
    )
    summary_rows = (
        (
            await connection.execute(
                select(
                    projects.c.id,
                    projects.c.lifecycle_status,
                    stats,
                    select(func.count())
                    .select_from(streams)
                    .where(
                        streams.c.project_id == projects.c.id,
                    )
                    .scalar_subquery()
                    .label("workstream_count"),
                )
                .select_from(source)
                .where(projects.c.id.in_(project_ids))
            )
        )
        .mappings()
        .all()
    )
    participant_rows = (
        (
            await connection.execute(
                union(
                    select(project_people.c.project_id, project_people.c.user_id).where(
                        project_people.c.project_id.in_(project_ids),
                        project_people.c.kind == "responsible",
                    ),
                    select(items.c.project_id, assignees.c.user_id)
                    .join(
                        assignees,
                        assignees.c.item_id == items.c.id,
                    )
                    .where(items.c.project_id.in_(project_ids)),
                )
            )
        )
        .mappings()
        .all()
    )
    managers = {row["id"]: row["manager_user_id"] for row in project_rows}
    participants: dict[UUID, list[str]] = {}
    for row in participant_rows:
        if row["user_id"] != managers[row["project_id"]]:
            participants.setdefault(row["project_id"], []).append(str(row["user_id"]))
    return ProjectHubPageResponse(
        projects=[await _project_response(connection, user, row) for row in project_rows],
        workstreams=[_workstream_response(row) for row in workstream_rows],
        items=[await _item_response(connection, row) for row in item_rows],
        requests=[],
        pagination=ProjectHubPagination(
            offset=offset, total=total, has_more=offset + PAGE_SIZE < total
        ),
        detail_project_id=str(detail_id) if detail_id else None,
        summaries=[
            ProjectHubProjectSummary(
                project_id=str(row["id"]),
                open=row["open"] or 0,
                overdue=(row["overdue"] or 0) if row["lifecycle_status"] == "active" else 0,
                rejected=row["rejected"] or 0,
                completed=row["completed"] or 0,
                cancelled=row["cancelled"] or 0,
                progress_total=row["progress_total"] or 0,
                workstream_count=row["workstream_count"],
                participant_ids=participants.get(row["id"], []),
            )
            for row in summary_rows
        ],
        portfolio=ProjectHubPortfolioSummary(
            counts=ProjectHubPortfolioCounts.model_validate(dict(counts)),
            budgets=[
                ProjectHubPortfolioBudget(
                    currency=row["currency"],
                    amount=str(row["amount"]),
                    active_amount=str(row["active_amount"]),
                    count=row["count"],
                )
                for row in budget_rows
            ],
            people=await _portfolio_members(connection, visible, current),
            deadlines=deadlines,
            deadline_counts=deadline_counts,
            deadline_pagination=deadline_page,
            as_of=current,
        ),
    )
