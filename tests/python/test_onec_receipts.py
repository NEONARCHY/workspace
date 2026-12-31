import json
import os
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import insert, select, text
from sqlalchemy.ext.asyncio import create_async_engine

from test_project_import_postgres import actor
from yuksalish_api.onec_client import OnecClient, OnecError, OnecReceipt, base_url
from yuksalish_api.onec_receipts_service import (
    apply_snapshot,
    assign_receipt,
    unassigned_receipts,
)
from yuksalish_api.onec_schemas import OnecReceiptAssign
from yuksalish_api.onec_tables import onec_contract_projects, onec_receipts
from yuksalish_api.project_budget_service import load_budget
from yuksalish_api.project_hub_schemas import ProjectHubWrite
from yuksalish_api.project_hub_service import save_project
from yuksalish_api.repository import WorkspaceRepositoryError
from yuksalish_api.settings import Settings
from yuksalish_api.tables import approval_requests, approval_templates, project_payment_expenses

START = date(2026, 12, 1)
UZS, CONTRACT, PARTY = (str(uuid4()) for _ in range(3))


def settings(**values: object) -> Settings:
    return Settings(_env_file=None, **{
        "onec_enabled": True, "onec_username": "читатель", "onec_password": SecretStr("synthetic"),
        "onec_odata_url": "https://1c.example.test/base/odata/standard.odata",
        "onec_start_date": START, **values,
    })


def document(**values: object) -> dict[str, object]:
    return {
        "Ref_Key": str(uuid4()), "Number": "0001", "Date": "2026-12-05T23:30:00", "Posted": True,
        "DeletionMark": False, "СуммаДокумента": 1500000.10, "ВалютаДокумента_Key": UZS,
        "Контрагент": PARTY, "Контрагент_Type": "StandardODATA.Catalog_Контрагенты",
        "РасшифровкаПлатежа": [{"ДоговорКонтрагента_Key": CONTRACT}],
        "НазначениеПлатежа": "Грант", **values,
    }


async def read(documents: list[dict[str, object]], status: int = 200) -> tuple[
    list[OnecReceipt], list[httpx.Request],
]:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        path = request.url.path
        if "Document_" in path:
            skip, top = (int(request.url.params[key]) for key in ("$skip", "$top"))
            rows = documents[skip:skip + top]
        elif "Валюты" in path:
            rows = [{"Ref_Key": UZS, "Code": "860", "Description": "сум"}]
        elif "Договоры" in path:
            rows = [{"Ref_Key": CONTRACT, "Description": "Договор 7"}]
        else:
            return httpx.Response(403)
        return httpx.Response(status, content=json.dumps({"value": rows}))

    async with OnecClient(settings(), httpx.MockTransport(handler)) as client:
        return await client.receipts(), requests


@pytest.mark.anyio
async def test_client_only_reads_and_keeps_exact_money() -> None:
    draft = document(Posted=False, СуммаДокумента=None)
    split = document(РасшифровкаПлатежа=[
        {"ДоговорКонтрагента_Key": CONTRACT}, {"ДоговорКонтрагента_Key": str(uuid4())},
    ])
    rows, requests = await read([document(), draft, split] + [document() for _ in range(498)])
    assert {request.method for request in requests} == {"GET"}
    assert len(rows) == 501
    first = rows[0]
    assert (first.amount, first.currency) == (Decimal("1500000.1"), "UZS")
    assert first.received_on == date(2026, 12, 5)
    assert (first.contract_ref, first.contract_title) == (CONTRACT, "Договор 7")
    assert first.counterparty == ""  # A closed directory does not stop the money.
    assert not rows[1].active
    assert rows[2].contract_ref is None


@pytest.mark.anyio
@pytest.mark.parametrize(("change", "status", "code"), [
    ({}, 401, "http_401"), ({"СуммаДокумента": "x"}, 200, "field_mapping"),
    ({"СуммаДокумента": -1}, 200, "field_mapping"),
    ({"ВалютаДокумента_Key": str(uuid4())}, 200, "unknown_currency"),
])
async def test_client_never_returns_a_partial_snapshot(
    change: dict[str, object], status: int, code: str,
) -> None:
    with pytest.raises(OnecError) as failure:
        await read([document(), document(**change)], status)
    assert failure.value.code == code


@pytest.mark.parametrize("url", [
    "http://1c.example.test/base/odata/standard.odata",
    "https://user:pass@1c.example.test/base/odata/standard.odata",
    "https://1c.example.test/base/ru",
])
def test_unsafe_or_wrong_address_is_rejected(url: str) -> None:
    with pytest.raises(OnecError):
        base_url(settings(onec_odata_url=url))
    assert base_url(settings(onec_odata_url="http://192.168.1.5/b/odata/standard.odata/"))


def receipt(ref: str, amount: str = "100.50", **values: object) -> OnecReceipt:
    return OnecReceipt(**{
        "source_ref": ref, "number": ref[-4:], "received_on": START, "amount": Decimal(amount),
        "currency": "UZS", "counterparty": "Donor", "contract_ref": CONTRACT,
        "contract_title": "Grant", "purpose": f"payment {ref}", "active": True, **values,
    })


@pytest.mark.anyio
@pytest.mark.postgres
async def test_receipts_follow_1c_and_payments_reduce_the_balance() -> None:
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    engine = create_async_engine(url)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                await connection.execute(text("DELETE FROM onec_receipts"))
                admin = await actor(connection, "superadmin")
                manager = await actor(connection, "manager")
                projects = [await save_project(connection, admin, ProjectHubWrite(
                    code=f"O-{uuid4().hex[:12]}", title="1C", budget=1000,
                    manager_user_id=str(manager.id),
                )) for _ in range(2)]
                project_id, other_id = (UUID(project.id) for project in projects)
                a, b, c = (f"Document_X:{uuid4()}" for _ in range(3))
                other = {"contract_ref": None, "contract_title": ""}
                assert await apply_snapshot(
                    connection, [receipt(a), receipt(b), receipt(c, **other)], START) == 3
                assert await apply_snapshot(
                    connection, [receipt(a), receipt(b), receipt(c, **other)], START) == 0

                async def balance() -> dict[str, str]:
                    summary = await load_budget(connection, manager, project_id)
                    assert summary.onec is not None and not summary.onec.can_assign
                    return {row.currency: row.amount for row in summary.onec.balance_by_currency}

                assert await balance() == {}
                with pytest.raises(WorkspaceRepositoryError) as forbidden:
                    await unassigned_receipts(connection, manager, "", 50, 0)
                assert forbidden.value.status_code == 403
                waiting = await unassigned_receipts(connection, admin, "", 50, 0)
                assert waiting.total == 3
                first = next(row for row in waiting.items if row.purpose.endswith(a))
                with pytest.raises(WorkspaceRepositoryError) as denied:
                    await assign_receipt(connection, manager, first.id, OnecReceiptAssign(
                        project_id=project_id, expected_project_id=None))
                assert denied.value.status_code == 403
                await assign_receipt(connection, admin, first.id, OnecReceiptAssign(
                    project_id=project_id, expected_project_id=None, remember_contract=True))
                assert await balance() == {"UZS": "201.00"}
                with pytest.raises(WorkspaceRepositoryError) as stale:
                    await assign_receipt(connection, admin, first.id, OnecReceiptAssign(
                        project_id=other_id, expected_project_id=None))
                assert stale.value.status_code == 409

                request_id = uuid4()
                await connection.execute(insert(approval_templates).values(
                    id=uuid4(), template_key="onec-test", name="1C", request_kind="payment",
                    version=1_000_001, status="draft", form_schema={},
                    created_by_user_id=admin.id, created_at=datetime.now(UTC),
                ))
                await connection.execute(insert(approval_requests).values(
                    id=request_id, title="Paid", template_id=await connection.scalar(
                        select(approval_templates.c.id).limit(1)),
                    requester_user_id=admin.id, responsible_user_id=admin.id, payload={},
                    status="approved", active_node_keys=[], created_at=datetime.now(UTC),
                    updated_at=datetime.now(UTC),
                ))
                await connection.execute(insert(project_payment_expenses).values(
                    id=uuid4(), request_id=request_id, project_id=project_id, amount=50,
                    currency="UZS", request_version=1, snapshot={}, actor_user_id=admin.id,
                    created_at=datetime.now(UTC),
                ))
                assert await balance() == {"UZS": "151.00"}

                # A changed, an unposted and a new document of the remembered contract.
                d = f"Document_X:{uuid4()}"
                await apply_snapshot(connection, [
                    receipt(a, "200"), receipt(b, active=False), receipt(c, **other),
                    receipt(d, "10", currency="USD"),
                ], START)
                assert await balance() == {"USD": "10.00", "UZS": "150.00"}
                # A document deleted in 1C stops counting; an empty answer erases nothing.
                await apply_snapshot(connection, [receipt(a, "200")], START)
                assert await balance() == {"UZS": "150.00"}
                with pytest.raises(OnecError):
                    await apply_snapshot(connection, [], START)
                assert await balance() == {"UZS": "150.00"}

                await assign_receipt(connection, admin, first.id, OnecReceiptAssign(
                    project_id=None, expected_project_id=project_id))
                assert await balance() == {"UZS": "-50"}
                assert await connection.scalar(select(onec_contract_projects.c.contract_ref).where(
                    onec_contract_projects.c.contract_ref == CONTRACT)) is None
                assert await connection.scalar(select(onec_receipts.c.project_id).where(
                    onec_receipts.c.id == first.id)) is None
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()

