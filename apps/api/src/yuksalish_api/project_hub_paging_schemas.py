"""Bounded project windows and complete, permission-scoped portfolio aggregates."""

from datetime import datetime
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, field_validator

from .project_hub_schemas import HubModel, ProjectHubOverview


class ProjectHubPageQuery(HubModel):
    offset: int = Field(default=0, ge=0)
    slice: Literal["all", "active", "completed", "attention", "ending"] = "all"
    query: str = Field(default="", max_length=240)
    currency: Literal["all", "UZS", "USD", "EUR"] = "all"
    person_id: UUID | None = None
    person_role: Literal["manager", "participant"] = "manager"
    sort: Literal["attention", "deadline", "title", "updated"] = "attention"
    deadline_period: Literal["all", "overdue", "week", "month"] = "all"
    deadline_offset: int = Field(default=0, ge=0)
    timezone_offset: int = Field(default=-300, ge=-840, le=840)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    focus_id: UUID | None = None
    detail_id: UUID | None = None
    include_detail: bool = True

    @field_validator("timezone")
    @classmethod
    def known_timezone(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                ZoneInfo(value)
            except (ZoneInfoNotFoundError, ValueError) as error:
                raise ValueError("Unknown IANA timezone") from error
        return value


class ProjectHubPagination(HubModel):
    offset: int
    limit: int = 15
    total: int
    has_more: bool


class ProjectHubPortfolioCounts(HubModel):
    all: int
    active: int
    completed: int
    attention: int
    ending: int


class ProjectHubPortfolioBudget(HubModel):
    currency: str
    amount: str
    active_amount: str
    count: int


class ProjectHubPortfolioMember(HubModel):
    id: str
    managing: int
    participating: int
    open_works: int
    overdue_works: int


class ProjectHubPortfolioDeadline(HubModel):
    id: str
    project_id: str
    project_title: str
    workstream_id: str | None = None
    item_id: str | None = None
    kind: Literal["project", "task", "event"]
    title: str
    due: str
    time: int
    person_ids: list[str]


class ProjectHubPortfolioSummary(HubModel):
    counts: ProjectHubPortfolioCounts
    budgets: list[ProjectHubPortfolioBudget]
    people: list[ProjectHubPortfolioMember]
    deadlines: list[ProjectHubPortfolioDeadline]
    deadline_counts: dict[str, int]
    deadline_pagination: ProjectHubPagination
    as_of: datetime


class ProjectHubProjectSummary(HubModel):
    project_id: str
    open: int
    overdue: int
    rejected: int
    completed: int
    cancelled: int
    progress_total: int
    workstream_count: int
    participant_ids: list[str]


class ProjectHubPageResponse(ProjectHubOverview):
    pagination: ProjectHubPagination
    portfolio: ProjectHubPortfolioSummary
    summaries: list[ProjectHubProjectSummary]
    detail_project_id: str | None
    can_import_documents: bool = True
    can_create: bool = False
    can_admin: bool = False
    can_write: bool = True
