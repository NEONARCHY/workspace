"""OAuth and real read-only report visibility on the disposable connector database."""

import asyncio
from datetime import UTC, date, datetime
from uuid import uuid4

from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from sqlalchemy import delete, insert
from sqlalchemy.dialects.postgresql import insert as pg_insert

from test_connector_pilot import grant, scenario
from yuksalish_api.annual_report_tables import annual_reports
from yuksalish_api.monthly_report_tables import cycles, members, reports
from yuksalish_api.tables import (
    hisobot_live_reports,
    module_access_rules,
    telegram_bot_grants,
    telegram_identities,
)


def test_report_tools_require_consent_and_reuse_employee_and_reviewer_visibility():
    async def run():
        month = date(2026, 12, 1)
        report_date = date(2026, 12, 23)
        now = datetime(2026, 12, 23, 12, tzinfo=UTC)
        async with scenario(remote=True) as (_, client, settings, people, names, _, _, engine):
            employees = [people["employee"], people["other"]]
            active = [people["employee"], people["admin"]]
            telegram_ids = {uid: str(uid.int % 10**15 + 10**15) for uid in people.values()}
            hisobot_ids = {uid: uuid4() for uid in employees}
            async with engine.begin() as c:
                cycle_created = (await c.execute(pg_insert(cycles).values(
                    month=month, reminder_on=report_date, created_at=now,
                ).on_conflict_do_nothing().returning(cycles.c.month))).scalar_one_or_none()
                await c.execute(insert(module_access_rules), [
                    {
                        "id": uuid4(), "subject_type": "user", "subject_key": str(active[0]),
                        "module_key": module, "permissions": {"view": True},
                        "created_at": now, "updated_at": now,
                    }
                    for module in ("ai_monthly_reports", "ai_hisobot")
                ])
                await c.execute(insert(telegram_identities), [
                    {"user_id": uid, "telegram_id": telegram_ids[uid], "updated_at": now}
                    for uid in active
                ])
                await c.execute(insert(telegram_bot_grants), [
                    {
                        "user_id": uid, "bot_key": "hisobot", "report_scope": "central",
                        "report_required": False, "hisobot_manager": uid == active[1],
                        "updated_by_user_id": active[1], "updated_at": now,
                    }
                    for uid in active
                ])
                for uid, label in zip(employees, ["My fixture", "Other fixture"], strict=True):
                    attachment = {"id": str(uuid4()), "name": "report.docx", "size": 24}
                    await c.execute(insert(members).values(
                        month=month, user_id=uid, name=label, department="Fixture unit",
                    ))
                    await c.execute(insert(reports).values(
                        id=uuid4(), month=month, user_id=uid, revision=1,
                        comment=label, digest="a" * 64, files=[attachment],
                        submitted_at=now,
                    ))
                    await c.execute(insert(annual_reports).values(
                        id=uuid4(), year=2026, user_id=uid, comment=label,
                        digest="b" * 64, files=[attachment], submitted_at=now,
                    ))
                    await c.execute(insert(hisobot_live_reports).values(
                        id=hisobot_ids[uid], user_id=uid, telegram_id=telegram_ids[uid],
                        employee_key=str(uid), full_name=label, position="Fixture position",
                        report_scope="central", report_date=report_date, content=label,
                        submitted_at=now, is_late=False, source="workspace",
                        created_at=now, updated_at=now,
                    ))
            try:
                optional = ["workspace.reports.monthly.read", "workspace.reports.annual.read",
                            "workspace.hisobot.read"]
                for login, private, scopes in (
                    ("employee", True, []),
                    ("employee", True, optional),
                    ("admin", False, optional),
                ):
                    token, _ = await grant(
                        client, settings, names[login], ["workspace.identity.read", *scopes], "mcp",
                    )
                    client.headers["Authorization"] = "Bearer " + token["access_token"]
                    async with (
                        streamable_http_client(settings.resource("mcp"), http_client=client) as (
                            reader, writer, _,
                        ),
                        ClientSession(reader, writer) as session,
                    ):
                        await session.initialize()
                        requested = {"get_monthly_report_status", "get_annual_report_status",
                                     "list_hisobot_reports"}
                        visible = {tool.name for tool in (await session.list_tools()).tools}
                        assert visible.intersection(requested) == (requested if scopes else set())
                        monthly = await session.call_tool(
                            "get_monthly_report_status", {"month": month.isoformat()},
                        )
                        if not scopes:
                            assert monthly.isError and "insufficient_scope" in str(monthly.content)
                            continue
                        annual = await session.call_tool("get_annual_report_status", {})
                        for result in (monthly, annual):
                            assert not result.isError
                            payload = result.structuredContent
                            assert payload["canReviewTeam"] is not private
                            if private:
                                assert payload["members"] == []
                                assert payload["mySubmission"]["comment"] == "My fixture"
                                assert "Other fixture" not in str(payload)
                            else:
                                labels = {item["name"] for item in payload["members"]}
                                assert {"My fixture", "Other fixture"} <= labels
                        output = await session.call_tool("list_hisobot_reports", {
                            "audience": "mine" if private else "team",
                            "startDate": report_date.isoformat(),
                            "endDate": report_date.isoformat(),
                        })
                        assert not output.isError
                        labels = {item["text"] for item in output.structuredContent["items"]}
                        assert labels == ({"My fixture"} if private else
                                          {"My fixture", "Other fixture"})
                        if private:
                            for arguments, error_code in (
                                ({"audience": "team"}, "workspace_403"),
                                ({"reportId": str(hisobot_ids[employees[1]])}, "workspace_404"),
                            ):
                                denied = await session.call_tool("list_hisobot_reports", arguments)
                                assert denied.isError and error_code in str(denied.content)
            finally:
                async with engine.begin() as c:
                    await c.execute(delete(hisobot_live_reports).where(
                        hisobot_live_reports.c.id.in_(hisobot_ids.values()),
                    ))
                    await c.execute(delete(telegram_bot_grants).where(
                        telegram_bot_grants.c.user_id.in_(active),
                    ))
                    await c.execute(delete(telegram_identities).where(
                        telegram_identities.c.user_id.in_(active),
                    ))
                    await c.execute(delete(reports).where(reports.c.user_id.in_(employees)))
                    await c.execute(delete(annual_reports).where(
                        annual_reports.c.user_id.in_(employees),
                    ))
                    await c.execute(delete(members).where(members.c.user_id.in_(employees)))
                    if cycle_created is not None:
                        await c.execute(delete(cycles).where(cycles.c.month == month))

    asyncio.run(run())
