"""The core birthday preference is independent of the private assistant module."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from test_saas_policy import signed_tenant as signed_tenant
from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.database import get_connection
from yuksalish_api.routers import profile
from yuksalish_api.saas_middleware import TenantRuntimeMiddleware


@pytest.fixture
def birthday_case(signed_tenant, monkeypatch: pytest.MonkeyPatch):
    settings, payload, _, write = signed_tenant
    user = AuthenticatedUser(
        uuid4(), "birthday.test", "Synthetic Birthday User", None, None, "employee"
    )
    connection = SimpleNamespace()
    get = AsyncMock(return_value={"month": 2, "day": 29})
    put = AsyncMock(
        side_effect=lambda connection, user_id, month, day: {"month": month, "day": day}
    )
    monkeypatch.setattr(profile, "get_birthday", get)
    monkeypatch.setattr(profile, "set_birthday", put)
    monkeypatch.setattr(
        "yuksalish_api.auth.authenticate_access_token", AsyncMock(return_value=user)
    )
    forbidden_ai = [
        AsyncMock(side_effect=AssertionError("Profile birthdays must not call AI"))
        for _ in range(3)
    ]
    for name, forbidden in zip(
        ("ask_assistant", "generate_text", "transcribe_audio"), forbidden_ai, strict=True
    ):
        monkeypatch.setattr("yuksalish_api.routers.assistant." + name, forbidden)

    async def profile_connection():
        yield connection

    app = FastAPI()
    app.state.settings = settings
    app.add_middleware(TenantRuntimeMiddleware, settings=settings)
    app.include_router(profile.router, prefix=settings.api_prefix)
    app.dependency_overrides[get_connection] = profile_connection
    with TestClient(app, base_url=payload["origin"]) as client:
        yield SimpleNamespace(
            client=client,
            user=user,
            connection=connection,
            get=get,
            put=put,
            write=write,
            ai=forbidden_ai,
            headers={"Authorization": "Bearer synthetic-birthday-test-token"},
        )
    for forbidden in forbidden_ai:
        forbidden.assert_not_awaited()


def test_authenticated_user_reads_own_birthday_without_assistant_access(birthday_case) -> None:
    result = birthday_case.client.get("/api/v1/profile/birthday", headers=birthday_case.headers)
    assert result.status_code == 200
    assert result.json() == {"month": 2, "day": 29}
    birthday_case.get.assert_awaited_once_with(birthday_case.connection, birthday_case.user.id)
    birthday_case.put.assert_not_awaited()
    assert (
        birthday_case.client.get(
            "/api/v1/assistant/birthday", headers=birthday_case.headers
        ).status_code
        == 403
    )


@pytest.mark.parametrize("value", [{"month": 7, "day": 21}, {"month": None, "day": None}])
def test_authenticated_user_updates_or_clears_own_birthday(birthday_case, value) -> None:
    result = birthday_case.client.put(
        "/api/v1/profile/birthday", json=value, headers=birthday_case.headers
    )
    assert result.status_code == 200
    assert result.json() == value
    birthday_case.put.assert_awaited_once_with(
        birthday_case.connection, birthday_case.user.id, value["month"], value["day"]
    )


def test_request_supplied_user_id_cannot_target_someone_else(birthday_case) -> None:
    other_id = uuid4()
    result = birthday_case.client.put(
        f"/api/v1/profile/birthday?userId={other_id}",
        headers=birthday_case.headers,
        json={"month": 3, "day": 15, "userId": str(other_id)},
    )
    assert result.status_code == 200
    birthday_case.put.assert_awaited_once_with(
        birthday_case.connection, birthday_case.user.id, 3, 15
    )
    assert (
        birthday_case.client.get(
            f"/api/v1/profile/{other_id}/birthday", headers=birthday_case.headers
        ).status_code
        == 404
    )
    birthday_case.get.assert_not_awaited()


@pytest.mark.parametrize(
    "value",
    [
        {"month": 2, "day": 30},
        {"month": 4, "day": 31},
        {"month": None, "day": 1},
        {"month": 12, "day": None},
    ],
)
def test_public_adapter_preserves_existing_calendar_validation(birthday_case, value) -> None:
    result = birthday_case.client.put(
        "/api/v1/profile/birthday", json=value, headers=birthday_case.headers
    )
    assert result.status_code == 422
    birthday_case.put.assert_not_awaited()


def test_profile_birthday_requires_authentication(birthday_case) -> None:
    assert birthday_case.client.get("/api/v1/profile/birthday").status_code == 401
    assert (
        birthday_case.client.put(
            "/api/v1/profile/birthday", json={"month": 1, "day": 2}
        ).status_code
        == 401
    )
    birthday_case.get.assert_not_awaited()
    birthday_case.put.assert_not_awaited()


def test_expiry_keeps_birthday_readable_and_blocks_mutation_in_middleware(birthday_case) -> None:
    birthday_case.write(
        {"subscriptionExpiresAt": (datetime.now(UTC) - timedelta(seconds=1)).isoformat()}
    )
    read = birthday_case.client.get("/api/v1/profile/birthday", headers=birthday_case.headers)
    assert read.status_code == 200
    result = birthday_case.client.put(
        "/api/v1/profile/birthday", headers=birthday_case.headers, json={"month": 1, "day": 2}
    )
    assert result.status_code == 403
    assert result.json()["detail"]["code"] == "subscription_read_only"
    birthday_case.put.assert_not_awaited()
