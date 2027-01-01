import base64
import json
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.testclient import TestClient
from PIL import Image
from starlette.websockets import WebSocketDisconnect

from yuksalish_api.routers.runtime import normalize_logo
from yuksalish_api.saas_access import ensure_licensed_module, license_permissions
from yuksalish_api.saas_middleware import TenantRuntimeMiddleware
from yuksalish_api.saas_policy import (
    TenantPolicyError,
    TenantWriteDisabled,
    canonical_payload,
    current_tenant_policy,
    tenant_can_write,
    tenant_module_enabled,
    validate_tenant_deployment,
    verify_policy,
)
from yuksalish_api.settings import Settings


def encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


@pytest.fixture
def signed_tenant(tmp_path: Path):
    owner = Ed25519PrivateKey.generate()
    second = Ed25519PrivateKey.generate()
    keys = {"temur": encode(owner.public_key().public_bytes_raw()),
            "bakhtiyor": encode(second.public_key().public_bytes_raw())}
    tenant_id = uuid4()
    now = datetime.now(UTC)
    payload = {
        "tenantId": str(tenant_id), "slug": "acme", "origin": "https://acme.example.test",
        "companyName": "Acme", "productName": "Workspace",
        "subscriptionExpiresAt": (now + timedelta(hours=1)).isoformat(),
        "enabledModules": ["home", "tasks", "messenger", "employees", "hr", "payment_requests"],
        "revision": 1, "issuedAt": (now - timedelta(days=1)).isoformat(),
    }

    def write(changes=None):
        value = {**payload, **(changes or {})}
        data = json.dumps({"payload": value, "keyId": "temur",
                           "signature": encode(owner.sign(canonical_payload(value)))}).encode()
        policy_path.write_bytes(data)
        return data

    policy_path = tmp_path / "policy.json"
    write()
    namespace = "workspace_" + tenant_id.hex
    settings = Settings(
        _env_file=None, environment="test", saas_enabled=True, saas_tenant_id=tenant_id,
        saas_policy_path=policy_path, saas_trusted_public_keys=keys,
        database_url=f"postgresql+asyncpg://{namespace}:synthetic@db/{namespace}",
        s3_bucket="workspace-" + tenant_id.hex,
        auth_signing_key="synthetic-signing-key-for-unit-tests-only",
    )
    return settings, payload, keys, write


def test_standalone_is_compatible_without_policy_or_new_database_tables():
    settings = Settings(_env_file=None)
    assert current_tenant_policy(settings) is None
    assert tenant_can_write(settings)
    assert tenant_module_enabled(settings, "ai_referent")
    validate_tenant_deployment(settings)


def test_valid_tenant_and_exact_expiry_boundary(signed_tenant):
    settings, payload, _, _ = signed_tenant
    validate_tenant_deployment(settings)
    policy = current_tenant_policy(settings)
    assert policy is not None
    expiry = datetime.fromisoformat(payload["subscriptionExpiresAt"])
    assert policy.writable(expiry - timedelta(microseconds=1))
    assert not policy.writable(expiry)
    assert tenant_can_write(settings, "tasks")
    assert not tenant_can_write(settings, "assistant")


def test_existing_and_new_signed_quota_values(signed_tenant):
    settings, _, _, write = signed_tenant
    assert current_tenant_policy(settings).storage_quota_bytes == 5_000_000_000
    write({"storageQuotaBytes": 9_876_543_210})
    assert current_tenant_policy(settings).storage_quota_bytes == 9_876_543_210


@pytest.mark.parametrize("limit", [0, -1, 1.5, "5000000000", True, 2**53, None])
def test_invalid_signed_quota_fails_closed(signed_tenant, limit):
    settings, _, _, write = signed_tenant
    write({"storageQuotaBytes": limit})
    with pytest.raises(TenantPolicyError):
        current_tenant_policy(settings)


def test_wrong_tenant_signature_and_tampering_fail_closed(signed_tenant):
    settings, _payload, keys, write = signed_tenant
    data = write()
    with pytest.raises(TenantPolicyError, match="another organization"):
        verify_policy(data, keys, uuid4())
    tampered = json.loads(data)
    tampered["payload"]["enabledModules"].append("assistant")
    assert settings.saas_policy_path is not None
    settings.saas_policy_path.write_text(json.dumps(tampered))
    assert not tenant_can_write(settings)
    assert not tenant_module_enabled(settings, "home")
    with pytest.raises(TenantPolicyError):
        verify_policy(data, {"temur": keys["temur"], "other": keys["temur"]},
                      settings.saas_tenant_id)


@pytest.mark.parametrize("module", ["assistant", "ai_referent", "ai_hisobot",
                                   "ai_monthly_reports", "survey_analytics"])
def test_private_modules_cannot_be_enabled_even_in_signed_external_policy(signed_tenant, module):
    settings, payload, _, write = signed_tenant
    write({"enabledModules": [*payload["enabledModules"], module]})
    assert not tenant_can_write(settings)


@pytest.mark.parametrize("field,value", [
    ("database_url", "postgresql+asyncpg://yuksalish:synthetic@db/yuksalish"),
    ("s3_bucket", "workspace-files"), ("seed_demo_data", True),
    ("ai_referent_offline_authority_enabled", True), ("gemini_api_key", "synthetic"),
    ("edo_service_credential", "synthetic"), ("edo_assertion_key_base64", "synthetic"),
    ("edo_directory_credential", "synthetic"),
    ("edo_directory_assertion_key_base64", "synthetic"), ("edo_employee_sync_enabled", True),
    ("onec_enabled", True), ("onec_password", "synthetic"),
])
def test_customer_cannot_bind_legacy_resources_or_private_credentials(signed_tenant, field, value):
    settings = signed_tenant[0].model_copy(update={field: value})
    if field == "gemini_api_key" or field.endswith(("credential", "base64", "password")):
        from pydantic import SecretStr
        settings = settings.model_copy(update={field: SecretStr(value)})
    with pytest.raises(TenantPolicyError):
        validate_tenant_deployment(settings)


def test_role_permissions_never_exceed_license_and_expiry(signed_tenant):
    settings, _, _, write = signed_tenant
    connection = SimpleNamespace(info={"workspace_settings": settings})
    permissions = {key: {"view": True, "admin": True} for key in ["tasks", "assistant"]}
    assert not license_permissions(connection, permissions)["assistant"]["view"]
    with pytest.raises(HTTPException) as disabled:
        ensure_licensed_module(connection, "assistant", "view")
    assert disabled.value.status_code == 403
    write({"subscriptionExpiresAt": (datetime.now(UTC) - timedelta(seconds=1)).isoformat()})
    actual = license_permissions(connection, permissions)
    assert actual["tasks"] == {"view": True, "admin": False}
    with pytest.raises(HTTPException) as expired:
        ensure_licensed_module(connection, "tasks", "edit")
    assert expired.value.detail["code"] == "subscription_read_only"


def test_both_owner_keys_must_be_valid_and_distinct_decoded_keys(signed_tenant):
    settings, _, keys, write = signed_tenant
    for second in ("not-a-key", keys["temur"] + "="):
        with pytest.raises(TenantPolicyError):
            verify_policy(write(), {"temur": keys["temur"], "bakhtiyor": second},
                          settings.saas_tenant_id)


@pytest.mark.parametrize("changes", [
    {"origin": "https://acme..example.test"},
    {"origin": "https://-acme.example.test"},
    {"enabledModules": ["home", "unknown_future_module"]},
])
def test_invalid_host_or_unknown_module_is_not_a_valid_license(signed_tenant, changes):
    settings, _, _, write = signed_tenant
    write(changes)
    assert not tenant_can_write(settings)


def test_read_only_event_socket_is_host_bound_but_available_after_expiry(signed_tenant):
    settings, _, _, write = signed_tenant
    write({"subscriptionExpiresAt": (datetime.now(UTC) - timedelta(seconds=1)).isoformat()})
    app = FastAPI()
    app.add_middleware(TenantRuntimeMiddleware, settings=settings)

    @app.websocket("/api/v1/events")
    async def events(socket: WebSocket):
        assert socket.scope["state"]["saas_read_only"] is True
        await socket.accept()
        await socket.send_json({"type": "stored_event"})
        await socket.close()

    with TestClient(app, base_url="https://acme.example.test") as client:
        with client.websocket_connect("wss://acme.example.test/api/v1/events") as socket:
            assert socket.receive_json() == {"type": "stored_event"}
        with (
            pytest.raises(WebSocketDisconnect) as rejected,
            client.websocket_connect("wss://another.example.test/api/v1/events"),
        ):
            pass
        assert rejected.value.code == 1008


def app_client(settings):
    app = FastAPI()
    app.add_middleware(TenantRuntimeMiddleware, settings=settings)
    app.state.calls = 0

    @app.api_route("/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    async def domain(path: str):
        app.state.calls += 1
        return {"path": path}

    return TestClient(app, base_url="https://acme.example.test"), app


def test_missing_policy_never_relies_on_optimization_sensitive_asserts(signed_tenant, monkeypatch):
    from yuksalish_api import saas_access, saas_middleware

    settings = signed_tenant[0]
    monkeypatch.setattr(saas_access, "current_tenant_policy", lambda _: None)
    connection = SimpleNamespace(info={"workspace_settings": settings})
    with pytest.raises(TenantPolicyError, match="unavailable"):
        license_permissions(connection, {"tasks": {"view": True}})
    with pytest.raises(TenantPolicyError, match="unavailable"):
        ensure_licensed_module(connection, "tasks", "view")
    monkeypatch.setattr(saas_middleware, "load_tenant_policy", lambda _: None)
    client, app = app_client(settings)
    assert client.get("/api/v1/tasks").status_code == 503
    assert app.state.calls == 0


def test_wrong_host_and_disabled_modules_never_reach_handler(signed_tenant):
    client, app = app_client(signed_tenant[0])
    assert client.get("/api/v1/tasks", headers={"host": "other.example.test"}).status_code == 421
    for path in ["assistant/chat", "ai-referent/letters", "hisobot/profile",
                 "monthly-reports", "survey-analyses", "project-imports", "members"]:
        response = client.get("/api/v1/" + path, headers={"Authorization": "Bearer admin"})
        assert response.status_code == 403, path
    assert app.state.calls == 0
    assert client.get("/api/v1/tasks").status_code == 200


@pytest.mark.parametrize("path", ["/tasks", "/approval-requests", "/directory/employees",
                                 "/messenger/chats/demo/messages",
                                 "/auth/invitations/accept", "/auth/web/invitations/accept"])
def test_expired_writes_never_reach_domain_handler(signed_tenant, path):
    settings, _, _, write = signed_tenant
    write({"subscriptionExpiresAt": (datetime.now(UTC) - timedelta(seconds=1)).isoformat()})
    client, app = app_client(settings)
    response = client.post("/api/v1" + path, headers={"Authorization": "Bearer superadmin"})
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "subscription_read_only"
    assert app.state.calls == 0


def test_expiry_preserves_reads_existing_downloads_and_security_not_invitation(signed_tenant):
    settings, _, _, write = signed_tenant
    write({"subscriptionExpiresAt": (datetime.now(UTC) - timedelta(seconds=1)).isoformat()})
    client, _ = app_client(settings)
    for path in ["/tasks", f"/attachments/{uuid4()}", "/messenger/chats", "/runtime"]:
        assert client.get("/api/v1" + path).status_code == 200
    for path in ["/auth/login", "/auth/web/refresh", "/auth/logout"]:
        assert client.post("/api/v1" + path).status_code == 200
    assert client.get("/api/v1/personnel-dossiers/person/pdf").status_code == 403
    assert client.get("/api/v1/trip-requests/trip/documents/order-preview").status_code == 403
    assert client.get("/api/v1/messenger/link-preview?url=https://example.test").status_code == 403


def test_logo_normalization_strips_format_and_rejects_active_content():
    image = BytesIO()
    Image.new("RGB", (1200, 150), "white").save(image, "JPEG", comment=b"private metadata")
    normalized = normalize_logo(image.getvalue())
    with Image.open(BytesIO(normalized)) as result:
        assert result.format == "PNG"
        assert result.width <= 1024
        assert not result.info
    with pytest.raises(HTTPException):
        normalize_logo(b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')


def test_expiry_before_commit_cannot_return_a_false_success(signed_tenant):
    settings = signed_tenant[0]
    state = {"rolled_back": False}

    class PendingConnection:
        def in_transaction(self):
            return True

        async def commit(self):
            raise TenantWriteDisabled("deadline passed while processing")

        async def rollback(self):
            state["rolled_back"] = True

    app = FastAPI()
    app.add_middleware(TenantRuntimeMiddleware, settings=settings)

    @app.post("/api/v1/tasks")
    async def create(request: Request):
        request.state.saas_connection = PendingConnection()
        return {"id": "must-not-appear"}

    client = TestClient(app, base_url="https://acme.example.test")
    result = client.post("/api/v1/tasks")
    assert result.status_code == 403
    assert result.json()["detail"]["code"] == "subscription_read_only"
    assert "must-not-appear" not in result.text
    assert state["rolled_back"]
