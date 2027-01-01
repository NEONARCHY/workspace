"""Exact monetary strings; project plans and actual expense remain separate."""

import re
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4

from pydantic import Field, field_validator

from .onec_schemas import ProjectOnecSummary
from .project_hub_schemas import BudgetArticleResponse, HubModel
from .project_import_schemas import ImportBudgetLine


class BudgetArticleWrite(ImportBudgetLine):
    idempotency_key: UUID = Field(default_factory=uuid4)
    title: str = Field(min_length=1, max_length=500)

    @field_validator("amount")
    @classmethod
    def bounded_decimal_notation(cls, value: str) -> str:
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]{1,12})?", value):
            raise ValueError("Use a decimal amount with at most 12 fractional digits; no rounding")
        return value

    @field_validator("title")
    @classmethod
    def nonempty_title(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("A budget article needs a title")
        return value.strip()


class ExpenseTotal(HubModel):
    currency: str
    amount: str


class ProjectBudgetPlan(HubModel):
    budget: int = Field(ge=0, le=9_007_199_254_740_991, strict=True)
    currency: Literal["UZS", "USD", "EUR"]


class ProjectBudgetPlanWrite(ProjectBudgetPlan):
    expected: ProjectBudgetPlan


class ProjectBudgetChange(HubModel):
    id: UUID
    actor_name: str
    created_at: datetime
    before: ProjectBudgetPlan
    after: ProjectBudgetPlan


class ProjectBudgetResponse(HubModel):
    project_id: str
    plan: ProjectBudgetPlan
    can_edit_plan: bool
    changes: list[ProjectBudgetChange]
    articles: list[BudgetArticleResponse]
    actual_by_currency: list[ExpenseTotal]
    remaining_project_amount: str
    # Absent until the 1C connection is switched on.
    onec: ProjectOnecSummary | None = None
