"""The real ordinary-role matrix must apply under every configured API prefix."""

from types import SimpleNamespace
from typing import Annotated
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from yuksalish_api.access_control import request_module_action
from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.settings import Settings


@pytest.mark.parametrize("prefix", ["/api/v1", "/customer-api/v3"])
@pytest.mark.parametrize(
    "method,path,module,action",
    [
        ("POST", "/tasks", "tasks", "create"),
        ("POST", "/chats", "messenger", "create"),
        ("GET", "/chats", "messenger", "view"),
        ("POST", "/messenger/chats", "messenger", "create"),
        ("GET", "/messenger/chats", "messenger", "view"),
    ],
)
def test_require_user_enforces_personal_module_deny_under_configured_prefix(
    monkeypatch: pytest.MonkeyPatch,
    prefix: str,
    method: str,
    path: str,
    module: str,
    action: str,
) -> None:
    settings = Settings(_env_file=None, environment="test", api_prefix=prefix, saas_enabled=False)
    user = AuthenticatedUser(
        uuid4(), "prefix.test", "Synthetic Prefix User", None, None, "employee"
    )
    rule = {
        "subject_type": "user",
        "subject_key": str(user.id),
        "module_key": module,
        "permissions": {
            "view": False,
            "create": False,
            "edit": False,
            "approve": False,
            "admin": False,
        },
    }
    result = SimpleNamespace(mappings=lambda: SimpleNamespace(all=lambda: [rule]))
    connection = SimpleNamespace(
        info={}, execute=AsyncMock(return_value=result), scalar=AsyncMock(return_value=None)
    )
    authenticate = AsyncMock(return_value=user)
    monkeypatch.setattr("yuksalish_api.auth.authenticate_access_token", authenticate)

    async def matrix_connection():
        yield connection

    app = FastAPI()
    app.state.settings = settings
    app.state.handler_calls = 0
    app.dependency_overrides[get_connection] = matrix_connection

    @app.api_route(prefix + path, methods=[method])
    async def guarded_task(current_user: Annotated[AuthenticatedUser, Depends(require_user)]):
        app.state.handler_calls += 1
        return {"actor": str(current_user.id)}

    with TestClient(app) as client:
        headers = {"Authorization": "Bearer synthetic-prefix-test-token"}
        denied = client.request(method, prefix + path, headers=headers)
        assert denied.status_code == 403
        assert denied.json()["detail"] == f"Module permission required: {module}.{action}"
        assert app.state.handler_calls == 0
        assert connection.execute.await_count >= 1
        authenticate.assert_awaited_once()

        rule["permissions"] = {
            "view": True,
            "create": True,
            "edit": True,
            "approve": True,
            "admin": False,
        }
        allowed = client.request(method, prefix + path, headers=headers)
        assert allowed.status_code == 200
        assert allowed.json()["actor"] == str(user.id)
        assert app.state.handler_calls == 1


@pytest.mark.parametrize("prefix", ["", "/api/v1"])
@pytest.mark.parametrize("method,action", [("POST", "create"), ("GET", "view")])
def test_chat_collection_mapping_is_exact_and_matches_the_existing_alias(
    prefix: str,
    method: str,
    action: str,
) -> None:
    expected = ("messenger", action)
    assert request_module_action(prefix + "/chats", method) == expected
    assert request_module_action(prefix + "/messenger/chats", method) == expected
    assert request_module_action(prefix + "/chats-extra", method) is None
