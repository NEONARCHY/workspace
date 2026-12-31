"""Receipts mirrored from 1C and their assignment to projects."""

from datetime import date, datetime
from uuid import UUID

from .project_hub_schemas import BudgetCurrencyTotal, HubModel


class OnecReceiptResponse(HubModel):
    id: UUID
    number: str
    received_on: date
    amount: str
    currency: str
    counterparty: str
    contract_title: str
    has_contract: bool
    purpose: str
    project_id: UUID | None
    assigned_by_contract: bool


class OnecSyncStatus(HubModel):
    start_date: date
    last_success_at: datetime | None
    last_error_code: str | None


class ProjectOnecSummary(HubModel):
    sync: OnecSyncStatus
    can_assign: bool
    receipts: list[OnecReceiptResponse]
    receipt_count: int
    received_by_currency: list[BudgetCurrencyTotal]
    # Received from 1C minus completed payment requests, separately per currency.
    balance_by_currency: list[BudgetCurrencyTotal]


class OnecReceiptPage(HubModel):
    items: list[OnecReceiptResponse]
    total: int


class OnecReceiptAssign(HubModel):
    project_id: UUID | None
    expected_project_id: UUID | None
    remember_contract: bool = False
