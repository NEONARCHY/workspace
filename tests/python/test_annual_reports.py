"""Exercise annual collection and reminders against the migrated test database."""

import asyncio
import os
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api import annual_report_service as service
from yuksalish_api.annual_report_schemas import AnnualSubmission
from yuksalish_api.annual_report_tables import annual_reports
from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.grant_files_service import GrantInitialFile
from yuksalish_api.monthly_report_tables import cycles, members, reports
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.repository import _sync_notifications_for_user
from yuksalish_api.tables import audit_events, users, workspace_notifications


def test_deadline_is_18_in_tashkent():
    assert service.DEADLINE.astimezone(UTC) == datetime(2026, 12, 24, 13, tzinfo=UTC)


@pytest.mark.postgres
def test_annual_reports_and_daily_reminders_are_separate_from_monthly_payroll(monkeypatch):
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    year = 2096
    month = date(year, 12, 1)
    prefix = f"annual-report:{year}:"
    day_one = datetime(year, 12, 23, 9, tzinfo=service.ZONE)
    day_two = day_one + timedelta(days=1)
    deadline = day_two.replace(hour=18)
    monkeypatch.setattr(service, "YEAR", year)
    monkeypatch.setattr(service, "ROSTER_MONTH", month)
    monkeypatch.setattr(service, "OPENS_AT", day_one.replace(hour=0))
    monkeypatch.setattr(service, "DEADLINE", deadline)
    monkeypatch.setattr(service, "REMINDER_PREFIX", prefix)

    people = [
        AuthenticatedUser(uid, f"annual-{uid.hex}", name, None, None, role)
        for name, role, uid in [
            ("Submitted", "employee", uuid4()),
            ("Pending", "employee", uuid4()),
            ("Exempt", "employee", uuid4()),
            ("Reviewer", "admin", uuid4()),
            ("Blocked", "employee", uuid4()),
        ]
    ]
    owner, pending, exempt, reviewer, blocked = people
    people_ids = [person.id for person in people]
    payload = AnnualSubmission(id=uuid4(), comment="Годовой отчёт")
    late_payload = AnnualSubmission(id=uuid4(), comment="Поздний годовой отчёт")
    files = [GrantInitialFile("report.txt", "text/plain", b"annual")]

    async def scenario():
        engine = create_async_engine(url)
        storage = InMemoryObjectStorage()
        try:
            async with engine.begin() as c:
                await c.execute(
                    insert(users),
                    [
                        {
                            "id": person.id,
                            "username": person.username,
                            "full_name": person.full_name,
                            "role": person.role,
                            "status": "blocked" if person == blocked else "active",
                            "created_at": day_one,
                            "updated_at": day_one,
                        }
                        for person in people
                    ],
                )
                await c.execute(
                    insert(cycles).values(
                        month=month,
                        reminder_on=date(year, 12, 28),
                        created_at=day_one,
                        authorized_at=day_one,
                        authorized_by=reviewer.id,
                        accountant_id=reviewer.id,
                    )
                )
                await c.execute(
                    insert(members),
                    [
                        {
                            "month": month,
                            "user_id": person.id,
                            "name": person.full_name,
                            "department": "QA",
                            "exemption_reason": "QA" if person in {exempt, reviewer} else None,
                        }
                        for person in people
                    ],
                )

            async with engine.connect() as c:
                assert (await service.overview(c, owner, now=day_one)).can_submit
                assert not (await service.overview(c, exempt, now=day_one)).can_submit
                assert not (await service.overview(c, blocked, now=day_one)).can_submit
                with pytest.raises(HTTPException) as denied:
                    await service.submit(c, exempt, payload, files, storage, now=day_one)
                assert denied.value.status_code == 403

                assert (
                    await service.materialize_annual_report_reminders(
                        c, day_one - timedelta(minutes=1)
                    )
                    == 0
                )
                assert await service.materialize_annual_report_reminders(c, day_one) == 2
                assert await service.materialize_annual_report_reminders(c, day_one) == 0
                today = workspace_notifications.c.event_key == f"{prefix}{day_one.date()}"
                owner_notice = (
                    (
                        await c.execute(
                            select(workspace_notifications).where(
                                today,
                                workspace_notifications.c.user_id == owner.id,
                            )
                        )
                    )
                    .mappings()
                    .one()
                )
                await _sync_notifications_for_user(
                    c,
                    owner,
                    task_rows=[],
                    request_rows=[],
                    stages_by_request={},
                    trip_rows=[],
                )
                still_open = await c.scalar(
                    select(workspace_notifications.c.id).where(
                        today,
                        workspace_notifications.c.user_id == owner.id,
                        workspace_notifications.c.resolved_at.is_(None),
                    )
                )
                assert still_open == owner_notice["id"]
                # Recover a notification closed by a pre-fix web bootstrap without duplicating it.
                await c.execute(
                    update(workspace_notifications)
                    .where(
                        workspace_notifications.c.id == owner_notice["id"],
                    )
                    .values(resolved_at=day_one, read_at=day_one)
                )
                await c.execute(
                    update(workspace_notifications)
                    .where(
                        today,
                        workspace_notifications.c.user_id == pending.id,
                    )
                    .values(resolved_at=day_one, dismissed_at=day_one)
                )
                assert await service.materialize_annual_report_reminders(c, day_one) == 1
                restored = (
                    (
                        await c.execute(
                            select(workspace_notifications).where(
                                today,
                                workspace_notifications.c.user_id == owner.id,
                            )
                        )
                    )
                    .mappings()
                    .one()
                )
                assert restored["id"] == owner_notice["id"]
                assert restored["resolved_at"] is None and restored["read_at"] == day_one
                assert await service.materialize_annual_report_reminders(c, day_one) == 0
                await c.commit()

                result = await service.submit(c, owner, payload, files, storage, now=day_one)
                assert result.comment == payload.comment and not result.is_late
                assert not (await service.overview(c, owner, now=day_one)).can_submit
                retry = await service.submit(c, owner, payload, files, storage, now=deadline)
                assert retry == result
                with pytest.raises(HTTPException) as duplicate:
                    await service.submit(
                        c,
                        owner,
                        AnnualSubmission(id=uuid4()),
                        files,
                        storage,
                        now=day_two,
                    )
                assert duplicate.value.status_code == 409

                not_allowed = await service.overview(c, pending, now=day_two)
                assert not_allowed.report is None and not_allowed.members == []
                file_id = UUID(result.files[0].id)
                with pytest.raises(HTTPException) as hidden:
                    await service.file_metadata(c, pending, payload.id, file_id)
                assert hidden.value.status_code == 404
                summary = await service.overview(c, reviewer, now=day_two)
                owner_row = next(m for m in summary.members if m.user_id == str(owner.id))
                assert owner_row.report == result
                key, name = await service.file_metadata(c, reviewer, payload.id, file_id)
                assert name == "report.txt" and await storage.get(key) == b"annual"
                assert await c.scalar(select(reports.c.id).where(reports.c.month == month)) is None

                await service.materialize_annual_report_reminders(c, day_two)
                alerts = (
                    (
                        await c.execute(
                            select(workspace_notifications).where(
                                workspace_notifications.c.event_key.startswith(prefix),
                            )
                        )
                    )
                    .mappings()
                    .all()
                )
                assert len(alerts) == 3
                assert {row["user_id"] for row in alerts if not row["resolved_at"]} == {pending.id}
                assert {row["entity_id"] for row in alerts} == {service.NOTIFICATION_TARGET}

                assert await service.materialize_annual_report_reminders(c, deadline) == 1
                next_day = day_two + timedelta(days=1)
                assert await service.materialize_annual_report_reminders(c, next_day) == 0
                archived = await service.overview(c, owner, now=deadline)
                assert archived.deadline_passed and archived.report == result
                assert not archived.can_submit
                after_deadline = await service.overview(c, pending, now=deadline)
                assert after_deadline.status == "open"
                assert after_deadline.deadline_passed and after_deadline.can_submit
                assert not (await service.overview(c, exempt, now=deadline)).can_submit

                late = await service.submit(c, pending, late_payload, files, storage, now=deadline)
                assert late.is_late and late.submitted_at == deadline
                assert not (await service.overview(c, pending, now=deadline)).can_submit
                reviewed = await service.overview(c, reviewer, now=deadline)
                pending_row = next(m for m in reviewed.members if m.user_id == str(pending.id))
                assert pending_row.report == late
        finally:
            async with engine.begin() as c:
                await c.execute(
                    delete(audit_events).where(
                        audit_events.c.target_id.in_([payload.id, late_payload.id])
                    )
                )
                await c.execute(
                    delete(workspace_notifications).where(
                        workspace_notifications.c.event_key.startswith(prefix),
                    )
                )
                await c.execute(delete(annual_reports).where(annual_reports.c.year == year))
                await c.execute(delete(members).where(members.c.month == month))
                await c.execute(delete(cycles).where(cycles.c.month == month))
                await c.execute(delete(users).where(users.c.id.in_(people_ids)))
            await engine.dispose()

    asyncio.run(scenario())
