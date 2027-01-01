import os
from datetime import UTC, date, datetime
from decimal import Decimal
from io import BytesIO
from uuid import UUID, uuid4

import pytest
from openpyxl import Workbook
from sqlalchemy import insert, text, update
from sqlalchemy.ext.asyncio import create_async_engine

from test_project_import_postgres import actor
from yuksalish_api import onec_reader
from yuksalish_api.onec_schemas import OnecContractAssign
from yuksalish_api.onec_service import apply_contracts, assign_contract, unassigned_contracts
from yuksalish_api.onec_statement import OnecContract, OnecError, parse_statement
from yuksalish_api.onec_tables import onec_sync_state
from yuksalish_api.onec_web import connection as web_connection
from yuksalish_api.project_budget_service import load_budget
from yuksalish_api.project_hub_schemas import ProjectHubWrite
from yuksalish_api.project_hub_service import save_project
from yuksalish_api.repository import WorkspaceRepositoryError
from yuksalish_api.settings import Settings
from yuksalish_api.tables import approval_requests, approval_templates, project_payment_expenses

START = date(2026, 1, 1)
DONOR, FIRST, SECOND = "Donor", "№1 от 01.02.2026", "№2 от 01.03.2026"


def statement(changes: dict[str, object] | None = None, account: str = "8850.2") -> bytes:
    """The layout of a real export with invented sums."""
    sheet = Workbook().active
    assert sheet is not None
    cells: dict[str, object] = {
        "A2": f"Оборотно-сальдовая ведомость по счету {account} за 01.01.2026 - 01.01.2027",
        "A6": "Счет", "A7": "Контрагенты", "A8": "Договоры", "A9": "Статьи затрат",
        "C6": "Сальдо на начало периода", "E6": "Обороты за период",
        "H6": "Сальдо на конец периода", **{f"{column}7": name for column, name in zip(
            "CDEFHI", ["Дебет", "Кредит"] * 3, strict=True)},
    }
    lines = [
        (10, 0, account, 10.1, 320.25, 500.2, 190.05),
        (11, 1, f" {DONOR} ", 10.1, 320.25, 500.2, 190.05),
        (12, 2, FIRST, 10.1, 20.25, 500.2, 490.05), (13, 3, "Аренда", 10.1, 20.25, 500.2, 490.05),
        (14, 2, SECOND, None, 300, None, -300), (15, 0, "Итого", 10.1, 320.25, 500.2, 190.05),
    ]
    for row, level, name, opening, spent, received, closing in lines:
        cells.update({f"A{row}": name, f"D{row}": opening, f"E{row}": spent,
                      f"F{row}": received, f"I{row}": closing})
        sheet.row_dimensions[row].outlineLevel = level
    for address, value in {**cells, **(changes or {})}.items():
        sheet[address] = value
    buffer = BytesIO()
    assert sheet.parent is not None
    sheet.parent.save(buffer)
    return buffer.getvalue()


def test_statement_reads_contracts_exactly() -> None:
    assert parse_statement(statement(), "8850.2") == [
        OnecContract("8850.2", DONOR, FIRST, Decimal("10.10"), Decimal("500.20"),
                     Decimal("20.25")),
        OnecContract("8850.2", DONOR, SECOND, Decimal(0), Decimal(0), Decimal(300)),
    ]


@pytest.mark.parametrize(("changes", "account", "code"), [
    ({}, "8850.1", "wrong_report"),
    ({"E6": "Обороты"}, "8850.2", "changed_report"),
    ({"I12": 1}, "8850.2", "inconsistent_report"),
    ({"A15": None}, "8850.2", "inconsistent_report"),
    ({"F12": "x"}, "8850.2", "invalid_report"),
])
def test_statement_rejects_any_doubt(changes: dict[str, object], account: str, code: str) -> None:
    with pytest.raises(OnecError) as failure:
        parse_statement(statement(changes), account)
    assert failure.value.code == code
    with pytest.raises(OnecError):
        parse_statement(b"<html>error</html>", "8850.2")


def settings(**values: object) -> Settings:
    return Settings(_env_file=None, **{
        "onec_enabled": True, "onec_web_url": "https://1c.example.test/base/ru/",
        "onec_username": "reader", "onec_start_date": START, **values,
    })


@pytest.mark.parametrize("change", [
    {"onec_web_url": "http://1c.example.test/base/"}, {"onec_start_date": None},
    {"onec_web_url": "https://user:pass@1c.example.test/"}, {"onec_accounts": ["8850; x"]},
])
def test_reader_rejects_unsafe_configuration(change: dict[str, object]) -> None:
    assert web_connection(settings())[1] == START
    with pytest.raises(OnecError):
        web_connection(settings(**change))


def contract(name: str, received: int = 100, spent: int = 0, opening: int = 0) -> OnecContract:
    return OnecContract("8850.2", DONOR, name, Decimal(opening), Decimal(received),
                        Decimal(spent))


@pytest.mark.anyio
@pytest.mark.postgres
async def test_contracts_feed_project_balance(monkeypatch: pytest.MonkeyPatch) -> None:
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    engine = create_async_engine(url)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                await connection.execute(text("DELETE FROM onec_contracts"))
                await connection.execute(text("DELETE FROM onec_sync_state"))
                admin = await actor(connection, "superadmin")
                manager = await actor(connection, "manager")
                projects = [await save_project(connection, admin, ProjectHubWrite(
                    code=f"O-{uuid4().hex[:12]}", title="1C", budget=1000,
                    manager_user_id=str(manager.id),
                )) for _ in range(2)]
                project_id, other_id = (UUID(project.id) for project in projects)
                assert (await load_budget(connection, manager, project_id)).onec is None
                first = [contract(FIRST, 500, 30, 10), contract(SECOND)]
                assert await apply_contracts(connection, first, START) == 2
                assert await apply_contracts(connection, first, START) == 0

                with pytest.raises(WorkspaceRepositoryError) as hidden:
                    await unassigned_contracts(connection, manager)
                assert hidden.value.status_code == 403
                waiting = (await unassigned_contracts(connection, admin)).items
                assert [row.contract for row in waiting] == [FIRST, SECOND]
                link = OnecContractAssign(project_id=project_id, expected_project_id=None)
                with pytest.raises(WorkspaceRepositoryError) as denied:
                    await assign_contract(connection, manager, waiting[0].id, link)
                assert denied.value.status_code == 403
                await assign_contract(connection, admin, waiting[0].id, link)
                await assign_contract(connection, admin, waiting[0].id, link)
                with pytest.raises(WorkspaceRepositoryError) as stale:
                    await assign_contract(connection, admin, waiting[0].id, OnecContractAssign(
                        project_id=other_id, expected_project_id=None))
                assert stale.value.status_code == 409

                template = uuid4()
                await connection.execute(insert(approval_templates).values(
                    id=template, template_key="onec-test", name="1C", request_kind="payment",
                    version=1_000_001, status="draft", form_schema={},
                    created_by_user_id=admin.id, created_at=datetime.now(UTC),
                ))
                # Before the start date, after it, and in another currency.
                for amount, currency, year in ((7, "UZS", 2025), (50, "UZS", 2026),
                                               (9, "USD", 2026)):
                    request_id, moment = uuid4(), datetime(year, 6, 1, tzinfo=UTC)
                    await connection.execute(insert(approval_requests).values(
                        id=request_id, title="Paid", template_id=template,
                        requester_user_id=admin.id, responsible_user_id=admin.id, payload={},
                        status="approved", active_node_keys=[], created_at=moment,
                        updated_at=moment,
                    ))
                    await connection.execute(insert(project_payment_expenses).values(
                        id=uuid4(), request_id=request_id, project_id=project_id, amount=amount,
                        currency=currency, request_version=1, snapshot={},
                        actor_user_id=admin.id, created_at=moment,
                    ))
                summary = (await load_budget(connection, manager, project_id)).onec
                assert summary is not None and not summary.can_assign and not summary.sync.stale
                assert (summary.balance, summary.balance_in_onec) == ("460.00", "480.00")
                assert summary.paid_in_workspace == "50.00"

                # New sums arrive; a vanished contract stays visible but stops counting.
                await apply_contracts(connection, [contract(FIRST, 600, 30, 10)], START)
                summary = (await load_budget(connection, manager, project_id)).onec
                assert summary is not None and summary.balance == "560.00"
                with pytest.raises(OnecError):
                    await apply_contracts(connection, [], START)
                await apply_contracts(connection, [contract(SECOND)], START)
                await connection.execute(update(onec_sync_state).values(
                    last_success_at=datetime(2026, 1, 2, tzinfo=UTC)))
                summary = (await load_budget(connection, manager, project_id)).onec
                assert summary is not None and summary.sync.stale
                assert summary.balance == "-50.00"
                assert [row.active for row in summary.contracts] == [False]
            finally:
                await transaction.rollback()

        # A failed read records the reason and leaves the mirror alone.
        async def fail(*_args: object) -> list[OnecContract]:
            raise OnecError("web_sign_in")

        monkeypatch.setattr(onec_reader, "read_contracts", fail)
        assert not await onec_reader.run_cycle(engine, settings())
        async with engine.begin() as connection:
            assert await connection.scalar(
                text("SELECT last_error_code FROM onec_sync_state")) == "web_sign_in"
            await connection.execute(text("DELETE FROM onec_sync_state"))
    finally:
        await engine.dispose()
