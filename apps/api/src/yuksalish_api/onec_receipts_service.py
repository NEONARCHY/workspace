# ruff: noqa: RUF001
"""Mirror 1C receipts and assign them to projects. Nothing here writes to 1C."""

from collections.abc import Mapping
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import structlog
from sqlalchemy import delete, func, insert, or_, select, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from .access_control import ensure_module_action, module_permissions_for_user
from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError
from .onec_client import OnecClient, OnecError, OnecReceipt
from .onec_schemas import (
    OnecReceiptAssign,
    OnecReceiptPage,
    OnecReceiptResponse,
    OnecSyncStatus,
    ProjectOnecSummary,
)
from .onec_tables import onec_contract_projects as contracts
from .onec_tables import onec_receipts as receipts
from .onec_tables import onec_sync_state as state
from .project_hub_schemas import BudgetCurrencyTotal
from .settings import Settings
from .tables import audit_events, project_hub_projects

logger = structlog.get_logger("yuksalish_onec")
PROJECT_RECEIPT_LIMIT = 200
MIRRORED = (
    "number", "received_on", "amount", "currency", "counterparty",
    "contract_ref", "contract_title", "purpose", "active",
)


async def _record_attempt(
    connection: AsyncConnection, start: date, error: str | None,
) -> None:
    now = datetime.now(UTC)
    values: dict[str, object] = {
        "start_date": start, "last_attempt_at": now, "last_error_code": error,
    }
    if error is None:
        values["last_success_at"] = now
    await connection.execute(upsert(state).values(id=1, **values).on_conflict_do_update(
        index_elements=[state.c.id], set_=values,
    ))


async def _audit(
    connection: AsyncConnection, actor: UUID | None, action: str, receipt_id: UUID,
    details: dict[str, object],
) -> None:
    await connection.execute(insert(audit_events).values(
        id=uuid4(), actor_user_id=actor, action=action, target_type="onec_receipt",
        target_id=receipt_id, details=details, created_at=datetime.now(UTC),
    ))


async def apply_snapshot(
    connection: AsyncConnection, snapshot: list[OnecReceipt], start: date,
) -> int:
    """Make the mirror equal to a complete snapshot, keeping project assignments."""
    # Serializes overlapping syncs of two API processes.
    await _record_attempt(connection, start, None)
    known = {row["source_ref"]: row for row in (
        await connection.execute(select(receipts).with_for_update())
    ).mappings()}
    if not snapshot and any(row["active"] for row in known.values()):
        # Lost rights look the same as an empty database; never erase balances on that.
        raise OnecError("empty_snapshot")
    rules = {ref: project for ref, project in (await connection.execute(
        select(contracts.c.contract_ref, contracts.c.project_id),
    )).all()}
    now = datetime.now(UTC)
    changed = 0
    seen: set[str] = set()
    for item in snapshot:
        seen.add(item.source_ref)
        previous = known.get(item.source_ref)
        if not item.active:
            if previous is not None and previous["active"]:
                await _deactivate(connection, previous, now)
                changed += 1
            continue
        values: dict[str, object] = {key: getattr(item, key) for key in MIRRORED}
        rule = rules.get(item.contract_ref or "")
        if previous is None:
            await connection.execute(insert(receipts).values(
                id=uuid4(), source_ref=item.source_ref, project_id=rule,
                assigned_by_contract=rule is not None, created_at=now, updated_at=now, **values,
            ))
            changed += 1
            continue
        if all(previous[key] == value for key, value in values.items()):
            continue
        if previous["contract_ref"] != item.contract_ref and (
            previous["assigned_by_contract"] or previous["project_id"] is None
        ):
            values.update(project_id=rule, assigned_by_contract=rule is not None)
        await connection.execute(update(receipts).where(
            receipts.c.id == previous["id"],
        ).values(updated_at=now, **values))
        if previous["project_id"] is not None:
            await _audit(connection, None, "onec_receipt.changed_in_1c", previous["id"], {
                "projectId": str(previous["project_id"]),
                "before": {"amount": str(previous["amount"]), "currency": previous["currency"],
                           "active": previous["active"]},
                "after": {"amount": str(item.amount), "currency": item.currency, "active": True},
            })
        changed += 1
    for ref, row in known.items():
        if ref not in seen and row["active"]:
            await _deactivate(connection, row, now)
            changed += 1
    return changed


async def _deactivate(
    connection: AsyncConnection, row: RowMapping, now: datetime,
) -> None:
    receipt_id = UUID(str(row["id"]))
    await connection.execute(update(receipts).where(receipts.c.id == receipt_id).values(
        active=False, updated_at=now,
    ))
    if row["project_id"] is not None:
        await _audit(connection, None, "onec_receipt.withdrawn_in_1c", receipt_id, {
            "projectId": str(row["project_id"]), "amount": str(row["amount"]),
            "currency": row["currency"],
        })


async def run_onec_sync_cycle(engine: AsyncEngine, settings: Settings) -> int:
    if not settings.onec_enabled:
        return 0
    start = settings.onec_start_date
    if start is None:
        logger.error("onec_sync_failed", code="configuration")
        return 0
    try:
        # The remote read happens before any database transaction is opened.
        async with OnecClient(settings) as client:
            snapshot = await client.receipts()
        async with engine.begin() as connection:
            changed = await apply_snapshot(connection, snapshot, start)
    except OnecError as error:
        logger.error("onec_sync_failed", code=error.code)
        async with engine.begin() as connection:
            await _record_attempt(connection, start, error.code)
        return 0
    if changed:
        logger.info("onec_receipts_synchronized", changed=changed)
    return changed


def _response(row: RowMapping) -> OnecReceiptResponse:
    return OnecReceiptResponse.model_validate({
        **{key: row[key] for key in (
            "id", "number", "received_on", "currency", "counterparty", "contract_title",
            "purpose", "project_id", "assigned_by_contract",
        )},
        "amount": format(Decimal(str(row["amount"])), "f"),
        "has_contract": row["contract_ref"] is not None,
    })


def _finance_role(user: AuthenticatedUser) -> bool:
    # Unassigned receipts reveal the money of the whole organization, not of one project.
    return user.role in {"admin", "superadmin"} or (
        (user.job_title or "").strip().casefold() == "bosh hisobchi"
    )


async def _require_finance(connection: AsyncConnection, user: AuthenticatedUser) -> None:
    await ensure_module_action(connection, user, "project_hub", "edit")
    if not _finance_role(user):
        raise WorkspaceRepositoryError(
            403, "Поступления из 1С распределяет администратор или главный бухгалтер",
        )


async def project_summary(
    connection: AsyncConnection, user: AuthenticatedUser, project_id: UUID,
    spent: Mapping[str, Decimal],
) -> ProjectOnecSummary | None:
    """The caller has already checked access to the project budget."""
    sync = (await connection.execute(select(state))).mappings().first()
    if sync is None:
        return None
    mine = (receipts.c.project_id == project_id, receipts.c.active.is_(True))
    totals = {currency: (Decimal(amount), count) for currency, amount, count in (
        await connection.execute(select(
            receipts.c.currency, func.sum(receipts.c.amount), func.count(),
        ).where(*mine).group_by(receipts.c.currency))
    ).all()}
    rows = (await connection.execute(select(receipts).where(*mine).order_by(
        receipts.c.received_on.desc(), receipts.c.id,
    ).limit(PROJECT_RECEIPT_LIMIT))).mappings().all()
    can_assign = _finance_role(user) and (
        await module_permissions_for_user(connection, user)
    )["project_hub"]["edit"]
    return ProjectOnecSummary(
        sync=OnecSyncStatus(
            start_date=sync["start_date"], last_success_at=sync["last_success_at"],
            last_error_code=sync["last_error_code"],
        ),
        can_assign=can_assign,
        receipts=[_response(row) for row in rows],
        receipt_count=sum(count for _, count in totals.values()),
        received_by_currency=[
            BudgetCurrencyTotal(currency=currency, amount=format(amount, "f"))
            for currency, (amount, _) in sorted(totals.items())
        ],
        balance_by_currency=[
            BudgetCurrencyTotal(currency=currency, amount=format(
                totals.get(currency, (Decimal(0), 0))[0] - spent.get(currency, Decimal(0)), "f",
            )) for currency in sorted({*totals, *spent})
        ],
    )


async def unassigned_receipts(
    connection: AsyncConnection, user: AuthenticatedUser, search: str, limit: int, offset: int,
) -> OnecReceiptPage:
    await _require_finance(connection, user)
    condition = receipts.c.active.is_(True) & receipts.c.project_id.is_(None)
    if search.strip():
        condition &= or_(*(
            column.icontains(search.strip(), autoescape=True) for column in (
                receipts.c.number, receipts.c.counterparty, receipts.c.contract_title,
                receipts.c.purpose,
            )
        ))
    total = await connection.scalar(select(func.count()).select_from(receipts).where(condition))
    rows = (await connection.execute(select(receipts).where(condition).order_by(
        receipts.c.received_on.desc(), receipts.c.id,
    ).limit(limit).offset(offset))).mappings().all()
    return OnecReceiptPage(items=[_response(row) for row in rows], total=total or 0)


async def assign_receipt(
    connection: AsyncConnection, user: AuthenticatedUser, receipt_id: UUID,
    payload: OnecReceiptAssign,
) -> OnecReceiptResponse:
    await _require_finance(connection, user)
    # Same lock order as the synchronizer: the state row first, then receipts.
    await connection.execute(select(state.c.id).with_for_update())
    row = (await connection.execute(select(receipts).where(
        receipts.c.id == receipt_id, receipts.c.active.is_(True),
    ).with_for_update())).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Поступление не найдено или отменено в 1С")
    if row["project_id"] not in {payload.expected_project_id, payload.project_id}:
        raise WorkspaceRepositoryError(
            409, "Поступление уже распределено иначе. Обновите список.",
        )
    if payload.project_id is not None and await connection.scalar(
        select(project_hub_projects.c.id).where(project_hub_projects.c.id == payload.project_id),
    ) is None:
        raise WorkspaceRepositoryError(404, "Project was not found")
    contract = row["contract_ref"]
    if payload.remember_contract and (contract is None or payload.project_id is None):
        raise WorkspaceRepositoryError(422, "У поступления нет договора, который можно запомнить")
    now = datetime.now(UTC)
    targets = [row]
    if payload.remember_contract:
        rule = {"project_id": payload.project_id, "created_by_user_id": user.id,
                "created_at": now}
        await connection.execute(upsert(contracts).values(
            contract_ref=contract, **rule,
        ).on_conflict_do_update(index_elements=[contracts.c.contract_ref], set_=rule))
        targets += (await connection.execute(select(receipts).where(
            receipts.c.contract_ref == contract, receipts.c.project_id.is_(None),
            receipts.c.id != receipt_id,
        ).with_for_update())).mappings().all()
    elif payload.project_id is None and row["assigned_by_contract"]:
        # Taking a receipt out also stops the rule that would keep adding new ones.
        await connection.execute(delete(contracts).where(contracts.c.contract_ref == contract))
    for target in targets:
        by_contract = payload.remember_contract
        if (target["project_id"], target["assigned_by_contract"]) == (
            payload.project_id, by_contract,
        ):
            continue
        await connection.execute(update(receipts).where(receipts.c.id == target["id"]).values(
            project_id=payload.project_id, assigned_by_contract=by_contract, updated_at=now,
        ))
        await _audit(connection, user.id, "onec_receipt.assigned", target["id"], {
            "before": str(target["project_id"]) if target["project_id"] else None,
            "after": str(payload.project_id) if payload.project_id else None,
            "byContract": by_contract, "amount": str(target["amount"]),
            "currency": target["currency"],
        })
    updated = (await connection.execute(select(receipts).where(
        receipts.c.id == receipt_id,
    ))).mappings().one()
    return _response(updated)
