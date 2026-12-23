"""The two Hisobot publication times must not close the submission window early."""

import asyncio
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException

from yuksalish_api.hisobot_service import (
    report_window_status,
    reporting_day_required,
    set_reporting_day,
)

TASHKENT = ZoneInfo("Asia/Tashkent")


def test_hisobot_report_window_boundaries() -> None:
    def status(day: int, hour: int, minute: int, second: int = 0) -> str:
        return report_window_status(datetime(2026, 10, day, hour, minute, second,
                                             tzinfo=TASHKENT))

    assert status(15, 11, 59, 59) == "closed"
    assert status(15, 12, 0) == "on_time"
    assert status(15, 18, 29, 59) == "on_time"
    assert status(15, 18, 30) == "late"
    assert status(15, 20, 59, 59) == "late"
    assert status(15, 21, 0) == "closed"
    assert status(17, 18, 0) == "on_time"  # Saturday is open too.
    saturday_evening = datetime(2026, 10, 17, 20, 0, tzinfo=TASHKENT)
    assert report_window_status(saturday_evening, required=False) == "on_time"
    assert report_window_status(saturday_evening, required=True) == "late"


def test_weekend_policy_uses_admin_override_only() -> None:
    connection = SimpleNamespace(scalar=AsyncMock(return_value=None))
    from datetime import date
    assert asyncio.run(reporting_day_required(connection, date(2026, 10, 16)))
    assert not asyncio.run(reporting_day_required(connection, date(2026, 10, 17)))
    connection.scalar.return_value = date(2026, 10, 17)
    assert asyncio.run(reporting_day_required(connection, date(2026, 10, 17)))


def test_reporting_day_requires_admin_and_no_retroactive_deadline() -> None:
    from datetime import date
    connection = SimpleNamespace(scalar=AsyncMock(return_value=None), execute=AsyncMock())
    today = date(2026, 10, 17)
    with pytest.raises(HTTPException) as denied:
        asyncio.run(set_reporting_day(
            connection, SimpleNamespace(role="employee"), today,
            force_required=True, now=datetime(2026, 10, 17, 17, tzinfo=TASHKENT),
        )
        )
    assert denied.value.status_code == 403
    with pytest.raises(HTTPException) as late:
        asyncio.run(set_reporting_day(
            connection, SimpleNamespace(role="admin"), today,
            force_required=True, now=datetime(2026, 10, 17, 19, tzinfo=TASHKENT),
        )
        )
    assert late.value.status_code == 409
    connection.scalar.return_value = today
    with pytest.raises(HTTPException) as late_disable:
        asyncio.run(set_reporting_day(
            connection, SimpleNamespace(role="admin"), today,
            force_required=False, now=datetime(2026, 10, 17, 19, tzinfo=TASHKENT),
        )
        )
    assert late_disable.value.status_code == 409
    connection.execute.assert_not_awaited()
