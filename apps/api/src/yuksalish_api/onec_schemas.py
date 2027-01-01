"""Grant contracts mirrored from 1C and their assignment to projects."""

from datetime import date, datetime
from uuid import UUID

from .project_hub_schemas import HubModel


class OnecContractResponse(HubModel):
    id: UUID
    donor: str
    contract: str
    subsidy: bool
    opening: str
    received: str
    spent: str
    remaining: str
    active: bool
    project_id: UUID | None


class OnecSyncStatus(HubModel):
    start_date: date
    last_success_at: datetime | None
    stale: bool


class ProjectOnecSummary(HubModel):
    """All amounts are in UZS, as 1C keeps grants and subsidies in sums."""

    sync: OnecSyncStatus
    can_assign: bool
    contracts: list[OnecContractResponse]
    opening: str
    received: str
    # Completed Workspace payment requests in UZS since the start date.
    paid_in_workspace: str
    balance: str
    spent_in_onec: str
    balance_in_onec: str


class OnecContractList(HubModel):
    items: list[OnecContractResponse]


class OnecContractAssign(HubModel):
    project_id: UUID | None
    expected_project_id: UUID | None
