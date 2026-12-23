"""Inventory registered routes without entering lifespan or opening a database connection."""

import re
from collections import Counter

import pytest
from fastapi.routing import APIRoute, APIWebSocketRoute, iter_route_contexts

from yuksalish_api.main import create_app
from yuksalish_api.saas_access import (
    PRIVATE_PATHS,
    is_shared_runtime_path,
    module_for_path,
    path_matches,
)
from yuksalish_api.settings import Settings

# Exact baseline paths have their own authentication, object or runtime policy checks.
# A new endpoint in these families still needs an explicit coverage decision.
BASELINE = frozenset(
    {
        ("GET", "/health/live"),
        ("GET", "/health/ready"),
        ("GET", "/runtime"),
        ("GET", "/runtime/logo"),
        ("PUT", "/runtime/branding"),
        ("PUT", "/runtime/branding/logo"),
        ("DELETE", "/runtime/branding/logo"),
        ("GET", "/modules"),
        ("GET", "/workspace/bootstrap"),
        ("WEBSOCKET", "/events"),
        ("GET", "/attachments/{attachment_id}"),
        ("GET", "/attachments/{attachment_id}/preview"),
        ("PUT", "/attachments/{owner_type}/{owner_id}"),
        ("PATCH", "/notifications/{notification_id}/read"),
        ("PATCH", "/notifications/{notification_id}/desktop-delivered"),
        ("DELETE", "/notifications/{notification_id}"),
        ("POST", "/notifications/read-all"),
        ("PUT", "/notification-preferences"),
        ("POST", "/auth/login"),
        ("POST", "/auth/web/login"),
        ("POST", "/auth/refresh"),
        ("POST", "/auth/web/refresh"),
        ("POST", "/auth/web/mobile/{module_key}"),
        ("GET", "/auth/me"),
        ("PUT", "/auth/admin-mode"),
        ("POST", "/auth/invitations/accept"),
        ("POST", "/auth/web/invitations/accept"),
        ("POST", "/auth/password-resets/complete"),
        ("POST", "/auth/web/password-resets/complete"),
        ("PUT", "/auth/password"),
        ("GET", "/auth/totp"),
        ("POST", "/auth/totp/setup"),
        ("POST", "/auth/totp/confirm"),
        ("DELETE", "/auth/totp"),
        ("GET", "/auth/sessions"),
        ("DELETE", "/auth/sessions/{session_id}"),
        ("POST", "/auth/logout"),
        ("POST", "/auth/web/logout"),
    }
)
DENIED_BASELINE = frozenset({("POST", "/auth/development-session")})
TEST_UUID = "a8fe3e06-071c-4491-8c6f-174b164fbab5"


def concrete_route_path(path: str) -> str:
    values = {"owner_type": "task", "module_key": "tasks", "kind": "task"}
    return re.sub(r"\{([^}]+)\}", lambda match: values.get(match[1], TEST_UUID), path)


def registered_routes(app):
    # Included routers are lazy in the pinned FastAPI version. The public iterator
    # resolves prefixes; WebSocket contexts expose their effective path through URL reversal.
    for route in iter_route_contexts(app.routes):
        if isinstance(route.original_route, APIRoute):
            assert route.path is not None
            yield route.path, route.methods
        elif isinstance(route.original_route, APIWebSocketRoute):
            yield str(route.url_path_for(route.original_route.name)), {"WEBSOCKET"}


@pytest.mark.parametrize("prefix", ["/api/v1", "/customer-api/v3"])
def test_every_registered_business_route_has_a_license_or_explicit_baseline(prefix: str) -> None:
    app = create_app(Settings(environment="test", api_prefix=prefix, _env_file=None))
    missing = []
    inventory: Counter[str] = Counter()
    for full_path, methods in registered_routes(app):
        assert full_path.startswith(prefix + "/")
        path = full_path[len(prefix) :]
        for method in methods:
            inventory[path.split("/")[1]] += 1
            if (method, path) in DENIED_BASELINE:
                continue
            if is_shared_runtime_path(concrete_route_path(path), method):
                continue
            if any(path_matches(path, private) for private in PRIVATE_PATHS):
                continue
            if module_for_path(concrete_route_path(path), method) is None:
                missing.append(f"{method} {path}")
    assert len(inventory) >= 30, "The inventory must cover the whole registered API"
    assert not missing, "Unclassified business routes:\n" + "\n".join(sorted(missing))


def test_baseline_is_a_finite_set_of_actual_routes() -> None:
    prefix = "/api/v1"
    app = create_app(Settings(environment="test", api_prefix=prefix, _env_file=None))
    registered = {
        (method, path[len(prefix) :])
        for path, methods in registered_routes(app)
        for method in methods
    }
    assert registered >= BASELINE | DENIED_BASELINE, (
        "A removed baseline must not silently remain in the allowlist"
    )


@pytest.mark.parametrize("method,path", sorted(BASELINE))
def test_only_registered_shared_routes_have_explicit_baseline_access(
    method: str, path: str
) -> None:
    assert is_shared_runtime_path(concrete_route_path(path), method)


@pytest.mark.parametrize(
    "method,path,expected",
    [
        ("GET", "/context/exchange-rates", "home"),
        ("GET", "/context/weather", "home"),
        ("GET", "/personal-preferences", "home"),
        ("GET", "/personal-preferences/release-history", "home"),
        ("PATCH", "/personal-preferences/chats/chat-id", "home"),
        ("POST", "/personal-preferences/release-history", "home"),
        ("PUT", "/personal-preferences/locale", "home"),
        ("PUT", "/personal-preferences/navigation", "home"),
        ("PUT", "/personal-preferences/pinned-chats", "home"),
        ("GET", "/profile/avatar/user-id", "home"),
        ("GET", "/profile/me/efficiency", "home"),
        ("PUT", "/profile/avatar", "home"),
        ("POST", "/chats", "messenger"),
        ("GET", "/chats/chat-id/messages", "messenger"),
        ("GET", "/updates/releases", "home"),
        ("GET", "/updates/policy", "home"),
        ("GET", "/updates/feed/latest.yml", "home"),
        ("POST", "/updates/releases", "home"),
        ("POST", "/updates/releases/upload", "home"),
        ("POST", "/updates/releases/1.2.3/publish", "home"),
        ("PUT", "/updates/mandatory", "home"),
        ("GET", "/project-hub", "project_hub"),
        ("GET", "/project-hub/requests", "project_funding"),
        ("POST", "/project-hub/requests/request-id/submit", "project_funding"),
        ("POST", "/project-hub/requests/request-id/decision", "project_funding"),
        ("GET", "/project-hub/request-targets", "project_funding"),
        ("POST", "/project-hub/projects/project-id/requests", "project_funding"),
        ("POST", "/project-hub/projects/project-id/requests/drafts", "project_funding"),
        ("GET", "/project-hub/payment-targets", "payment_requests"),
        ("GET", "/project-hub/calendar-targets", "calendar"),
        ("POST", "/project-hub/projects/project-id/items/item-id/publish", "calendar"),
        ("GET", "/project-hub/projects/project-id/budget", "project_hub"),
        ("GET", f"/work-item-files/task/{TEST_UUID}", "tasks"),
        ("GET", f"/work-item-files/project/{TEST_UUID}/{TEST_UUID}", "project_hub"),
        ("PUT", f"/attachments/project/{TEST_UUID}", "project_hub"),
        ("GET", "/workday/team", "team_overview"),
        ("PUT", "/workday/schedules/user-id", "team_overview"),
        ("GET", "/workday/me", "home"),
        ("POST", "/workday/start", "home"),
        ("POST", "/workday/finish", "home"),
        ("GET", "/recognition/profiles/user-id", "home"),
        ("PATCH", "/recognition/settings", "home"),
        ("GET", "/home/approval-inbox/payment", "team_overview"),
    ],
)
def test_route_uses_its_actual_feature_entitlement(method: str, path: str, expected: str) -> None:
    assert module_for_path(path, method) == expected
    assert not is_shared_runtime_path(path, method)


@pytest.mark.parametrize(
    "path",
    [
        "/chats-evil",
        "/projects-extra",
        "/mailbox",
        "/hr-outsider",
        "/home-unclassified",
        "/project-hub-unknown",
        "/workday/private-future",
        "/directory-extra",
        "/personal-preferences-extra",
        "/profiled",
        "/runtime/future",
        "/unknown-future",
        f"/work-item-files/message/{TEST_UUID}",
        f"/work-item-files/project/{TEST_UUID}/future",
    ],
)
def test_unknown_or_nearby_family_paths_are_not_implicitly_licensed(path: str) -> None:
    assert module_for_path(path, "GET") is None
    assert not is_shared_runtime_path(path, "GET")


@pytest.mark.parametrize(
    "method,path",
    [
        ("POST", "/auth/development-session"),
        ("GET", "/auth/login"),
        ("POST", "/runtime/branding"),
        ("PUT", "/runtime/branding/future"),
        ("GET", "/modules/future"),
        ("GET", "/workspace/bootstrap/future"),
        ("POST", "/auth/future"),
        ("GET", "/auth/sessions/not-a-uuid"),
        ("DELETE", "/auth/sessions/not-a-uuid"),
        ("PUT", f"/attachments/unknown-owner/{TEST_UUID}"),
        ("GET", f"/attachments/{TEST_UUID}/future"),
        ("PUT", f"/attachments/task/{TEST_UUID}/delete"),
        ("POST", f"/notifications/{TEST_UUID}/read"),
        ("GET", "/events"),
        ("OPTIONS", "/events"),
        ("OPTIONS", "/runtime/future"),
    ],
)
def test_shared_allowlist_rejects_unknown_paths_and_methods(method: str, path: str) -> None:
    assert not is_shared_runtime_path(path, method)


@pytest.mark.parametrize(
    "method,path",
    [
        ("HEAD", "/runtime"),
        ("OPTIONS", "/runtime"),
        ("OPTIONS", f"/notifications/{TEST_UUID}/read"),
        ("HEAD", f"/attachments/{TEST_UUID}"),
        ("WEBSOCKET", "/events"),
    ],
)
def test_shared_safe_methods_require_a_known_endpoint(method: str, path: str) -> None:
    assert is_shared_runtime_path(path, method)
