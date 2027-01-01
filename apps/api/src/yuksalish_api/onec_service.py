# ruff: noqa: RUF001
"""Mirror 1C grant contracts and assign them to projects. Nothing here writes to 1C."""

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from .access_control import ensure_module_action, module_permissions_for_user
from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError
from .onec_schemas import (
    OnecContractAssign,
    OnecContractList,
    OnecContractResponse,
    OnecSyncStatus,
    ProjectOnecSummary,
)
from .onec_statement import OnecContract, OnecError
from .onec_tables import onec_contracts as contracts
from .onec_tables import onec_sync_state as state
from .tables import audit_events, project_hub_projects
from .tables import project_payment_expenses as expenses

TASHKENT = ZoneInfo("Asia/Tashkent")
SUBSIDY_ACCOUNT = "8850.1"
STALE_AFTER = timedelta(hours=1)


async def record_attempt(connection: AsyncConnection, start: date, error: str | None) -> None:
    now = datetime.now(UTC)
    values: dict[str, object] = {
        "start_date": start, "last_attempt_at": now, "last_error_code": error,
    }
    if error is None:
        values["last_success_at"] = now
    await connection.execute(upsert(state).values(id=1, **values).on_conflict_do_update(
        index_elements=[state.c.id], set_=values,
    ))


async def apply_contracts(
    connection: AsyncConnection, snapshot: list[OnecContract], start: date,
) -> int:
    """Make the mirror equal to a complete report, keeping project assignments."""
    # The state row serializes overlapping readers and assignments.
    await record_attempt(connection, start, None)
    if not snapshot:
        # Lost rights look the same as an empty account; never erase balances on that.
        raise OnecError("empty_report")
    known = {(row["account"], row["donor"], row["contract"]): row for row in (
        await connection.execute(select(contracts).with_for_update())
    ).mappings()}
    now = datetime.now(UTC)
    changed = 0
    for item in snapshot:
        values = {"opening": item.opening, "received": item.received, "spent": item.spent,
                  "active": True}
        previous = known.pop((item.account, item.donor, item.contract), None)
        if previous is None:
            await connection.execute(insert(contracts).values(
                id=uuid4(), account=item.account, donor=item.donor, contract=item.contract,
                created_at=now, updated_at=now, **values,
            ))
        elif any(previous[key] != value for key, value in values.items()):
            await connection.execute(update(contracts).where(
                contracts.c.id == previous["id"],
            ).values(updated_at=now, **values))
        else:
            continue
        changed += 1
    for missing in known.values():
        if missing["active"]:
            await connection.execute(update(contracts).where(
                contracts.c.id == missing["id"],
            ).values(active=False, updated_at=now))
            changed += 1
    return changed


def _money(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01")), "f")


def _response(row: RowMapping) -> OnecContractResponse:
    return OnecContractResponse(
        id=row["id"], donor=row["donor"], contract=row["contract"],
        subsidy=row["account"] == SUBSIDY_ACCOUNT,
        opening=_money(row["opening"]), received=_money(row["received"]),
        spent=_money(row["spent"]),
        remaining=_money(row["opening"] + row["received"] - row["spent"]),
        active=row["active"], project_id=row["project_id"],
    )


def _finance_role(user: AuthenticatedUser) -> bool:
    # Unassigned contracts reveal the money of the whole organization, not of one project.
    return user.role in {"admin", "superadmin"} or (
        (user.job_title or "").strip().casefold() == "bosh hisobchi"
    )


async def _require_finance(connection: AsyncConnection, user: AuthenticatedUser) -> None:
    await ensure_module_action(connection, user, "project_hub", "edit")
    if not _finance_role(user):
        raise WorkspaceRepositoryError(
            403, "Договоры из 1С распределяет администратор или главный бухгалтер",
        )


async def project_summary(
    connection: AsyncConnection, user: AuthenticatedUser, project_id: UUID,
) -> ProjectOnecSummary | None:
    """The caller has already checked access to the project budget."""
    sync = (await connection.execute(select(state))).mappings().first()
    if sync is None:
        return None
    rows = (await connection.execute(select(contracts).where(
        contracts.c.project_id == project_id,
    ).order_by(contracts.c.donor, contracts.c.contract, contracts.c.id))).mappings().all()
    # A contract missing from 1C stays visible but its old sums no longer count.
    counted = [row for row in rows if row["active"]]
    opening, received, spent = (
        sum((row[key] for row in counted), Decimal(0)) for key in ("opening", "received", "spent")
    )
    # Earlier payments are already inside the 1C opening balance.
    since = datetime.combine(sync["start_date"], time.min, TASHKENT)
    paid = Decimal(await connection.scalar(select(
        func.coalesce(func.sum(expenses.c.amount), 0),
    ).where(
        expenses.c.project_id == project_id, expenses.c.currency == "UZS",
        expenses.c.created_at >= since,
    )) or 0)
    can_assign = _finance_role(user) and (
        await module_permissions_for_user(connection, user)
    )["project_hub"]["edit"]
    last = sync["last_success_at"]
    return ProjectOnecSummary(
        sync=OnecSyncStatus(
            start_date=sync["start_date"], last_success_at=last,
            stale=last is None or datetime.now(UTC) - last > STALE_AFTER,
        ),
        can_assign=can_assign, contracts=[_response(row) for row in rows],
        opening=_money(opening), received=_money(received), paid_in_workspace=_money(paid),
        balance=_money(opening + received - paid), spent_in_onec=_money(spent),
        balance_in_onec=_money(opening + received - spent),
    )


async def unassigned_contracts(
    connection: AsyncConnection, user: AuthenticatedUser,
) -> OnecContractList:
    await _require_finance(connection, user)
    rows = (await connection.execute(select(contracts).where(
        contracts.c.active.is_(True), contracts.c.project_id.is_(None),
    ).order_by(contracts.c.donor, contracts.c.contract, contracts.c.id))).mappings().all()
    return OnecContractList(items=[_response(row) for row in rows])


async def assign_contract(
    connection: AsyncConnection, user: AuthenticatedUser, contract_id: UUID,
    payload: OnecContractAssign,
) -> OnecContractResponse:
    await _require_finance(connection, user)
    # Same lock order as the reader: the state row first, then contracts.
    await connection.execute(select(state.c.id).with_for_update())
    row = (await connection.execute(select(contracts).where(
        contracts.c.id == contract_id,
    ).with_for_update())).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Договор из 1С не найден")
    if row["project_id"] == payload.project_id:
        return _response(row)
    if row["project_id"] != payload.expected_project_id:
        raise WorkspaceRepositoryError(409, "Договор уже привязан иначе. Обновите список.")
    if payload.project_id is not None and await connection.scalar(
        select(project_hub_projects.c.id).where(project_hub_projects.c.id == payload.project_id),
    ) is None:
        raise WorkspaceRepositoryError(404, "Project was not found")
    now = datetime.now(UTC)
    await connection.execute(update(contracts).where(contracts.c.id == contract_id).values(
        project_id=payload.project_id, updated_at=now,
    ))
    await connection.execute(insert(audit_events).values(
        id=uuid4(), actor_user_id=user.id, action="onec_contract.assigned",
        target_type="onec_contract", target_id=contract_id, created_at=now, details={
            "before": str(row["project_id"]) if row["project_id"] else None,
            "after": str(payload.project_id) if payload.project_id else None,
        },
    ))
    updated = (await connection.execute(select(contracts).where(
        contracts.c.id == contract_id,
    ))).mappings().one()
    return _response(updated)
