"""The owner correction upgrades existing rosters without rewriting closed payroll history."""

import asyncio
import importlib
import os
from datetime import date
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine


@pytest.mark.postgres
def test_exemption_migration_preserves_closed_history_and_report_files():
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")

    async def scenario():
        engine = create_async_engine(url)
        migration = importlib.import_module(
            "apps.api.migrations.versions.0132_monthly_report_exemptions"
        )
        try:
            async with engine.connect() as c:
                # Transaction-local schema isolates a minimal previous-version database.
                schema = f"exemption_qa_{uuid4().hex}"
                await c.execute(text(f'CREATE SCHEMA "{schema}"'))
                await c.execute(text(f'SET LOCAL search_path TO "{schema}"'))
                for sql in [
                    "CREATE TABLE core_positions (id uuid PRIMARY KEY, name text)",
                    "CREATE TABLE core_users (id uuid PRIMARY KEY, full_name text, "
                    "position_id uuid, job_title text)",
                    "CREATE TABLE hr_settings (id int PRIMARY KEY, chair_user_id uuid)",
                    "CREATE TABLE monthly_report_cycles (month date PRIMARY KEY, "
                    "authorized_at timestamptz)",
                    "CREATE TABLE monthly_report_members (month date, user_id uuid, name text, "
                    "department text, PRIMARY KEY (month, user_id))",
                    "CREATE TABLE monthly_reports (id uuid PRIMARY KEY, month date, user_id uuid, "
                    "files json, FOREIGN KEY (month,user_id) "
                    "REFERENCES monthly_report_members(month,user_id))",
                    "CREATE TABLE workspace_notifications (user_id uuid, event_key text, "
                    "resolved_at timestamptz)",
                ]:
                    await c.execute(text(sql))
                names = [
                    "Примов Элёр Бахтиярович", "Эргашов Фаёзбек Баходир угли",
                    "Муталиева Сабина Юнусовна", "Қуралова Анора Алишер қизи",
                    "Ибрагимов Жасур Уткур угли", "QA chair", "QA deputy", "QA employee",
                ]
                ids = [uuid4() for _ in names]
                for uid, name in zip(ids, names, strict=True):
                    await c.execute(text(
                        "INSERT INTO core_users (id,full_name,job_title) VALUES (:id,:name,:title)"
                    ), {"id": uid, "name": name,
                        "title": "Rais o'rinbosari" if name == "QA deputy" else "Specialist"})
                await c.execute(text("INSERT INTO hr_settings VALUES (1,:id)"), {"id": ids[5]})
                for month, closed in [("2026-10-01", True), ("2026-11-01", False),
                                      ("2026-12-01", False), ("2027-01-01", True)]:
                    await c.execute(text(
                        "INSERT INTO monthly_report_cycles VALUES "
                        "(CAST(:month AS date),CASE WHEN :closed THEN now() END)"
                    ), {"month": date.fromisoformat(month), "closed": closed})
                    for uid, name in zip(ids, names, strict=True):
                        await c.execute(text(
                            "INSERT INTO monthly_report_members VALUES "
                            "(CAST(:month AS date),:id,:name,'QA')"
                        ), {"month": date.fromisoformat(month), "id": uid, "name": name})
                await c.execute(text(
                    "INSERT INTO monthly_reports VALUES "
                    "(:id,'2026-11-01',:uid,'[{\"id\":\"preserved-file\"}]')"
                ), {"id": uuid4(), "uid": ids[2]})
                for uid in ids:
                    await c.execute(text(
                        "INSERT INTO workspace_notifications VALUES "
                        "(:uid,'monthly-report:2026-11-01',NULL)"
                    ), {"uid": uid})

                def upgrade(connection):
                    with Operations.context(MigrationContext.configure(connection)):
                        migration.upgrade()

                await c.run_sync(upgrade)
                for month, expected in [("2026-10-01", 8), ("2026-11-01", 1),
                                        ("2026-12-01", 4), ("2027-01-01", 8)]:
                    count = await c.scalar(text(
                        "SELECT count(*) FROM monthly_report_members "
                        "WHERE month=CAST(:month AS date) AND exemption_reason IS NULL"
                    ), {"month": date.fromisoformat(month)})
                    assert count == expected
                assert await c.scalar(text(
                    "SELECT count(*) FROM workspace_notifications WHERE resolved_at IS NULL"
                )) == 1
                assert await c.scalar(text("SELECT files FROM monthly_reports")) == [
                    {"id": "preserved-file"}
                ]
                assert await c.scalar(text("SELECT count(*) FROM monthly_report_members")) == 32
                restore = importlib.import_module(
                    "apps.api.migrations.versions.0135_restore_sabina_monthly_report"
                )

                def restore_reporting(connection):
                    with Operations.context(MigrationContext.configure(connection)):
                        restore.upgrade()

                await c.run_sync(restore_reporting)
                await c.run_sync(restore_reporting)  # Repeating the correction is harmless.
                for month, expected in [("2026-10-01", 8), ("2026-11-01", 2),
                                        ("2026-12-01", 4), ("2027-01-01", 8)]:
                    assert await c.scalar(text(
                        "SELECT count(*) FROM monthly_report_members "
                        "WHERE month=CAST(:month AS date) AND exemption_reason IS NULL"
                    ), {"month": date.fromisoformat(month)}) == expected
                assert await c.scalar(text(
                    "SELECT count(*) FROM monthly_report_exemptions"
                )) == 4
                assert await c.scalar(text("SELECT files FROM monthly_reports")) == [
                    {"id": "preserved-file"}
                ]
                # A separately closed November must keep the historical obligation snapshot.
                await c.execute(text(
                    "UPDATE monthly_report_cycles SET authorized_at=now() WHERE month='2026-11-01'"
                ))
                await c.execute(text(
                    "UPDATE monthly_report_members SET exemption_reason=:reason "
                    "WHERE month='2026-11-01' AND user_id=:uid"
                ), {"uid": ids[2], "reason": "Первый отчётный месяц: декабрь 2026"})
                await c.run_sync(restore_reporting)
                assert await c.scalar(text(
                    "SELECT exemption_reason FROM monthly_report_members "
                    "WHERE month='2026-11-01' AND user_id=:uid"
                ), {"uid": ids[2]}) == "Первый отчётный месяц: декабрь 2026"
                await c.rollback()
        finally:
            await engine.dispose()

    asyncio.run(scenario())
