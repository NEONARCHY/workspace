import base64
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI, WebSocket
from fastapi.testclient import TestClient
from httpx import ASGITransport, ConnectError, MockTransport, Request, Response
from pydantic import SecretStr
from scripts.saas import license_authority, manage
from scripts.saas.owner_console import SESSION_SECONDS, create_app
from starlette.websockets import WebSocketDisconnect

from yuksalish_api import main as api_main
from yuksalish_api import saas_middleware
from yuksalish_api.saas_box_license import BoxLicenseClient
from yuksalish_api.saas_policy import current_tenant_policy, tenant_can_write
from yuksalish_api.settings import Settings

ORIGIN = "http://127.0.0.1:8765"
LICENSE_ORIGIN = "https://licenses.example.invalid"
WRITE_HEADERS = {"Origin": ORIGIN, "X-Workspace-Owner": "1"}


@dataclass
class Console:
    app: FastAPI
    tenants: Path
    trust: Path
    advance: Callable[[float], None]


def passphrase(owner: str) -> str:
    return f"protected-test-key-for-{owner}"


@pytest.fixture
def console(tmp_path: Path) -> Console:
    tenants, keys = tmp_path / "tenants", tmp_path / "keys"
    tenants.mkdir()
    keys.mkdir()
    public = {}
    for owner in ("owner-a", "owner-b"):
        private = Ed25519PrivateKey.generate()
        public[owner] = base64.b64encode(private.public_key().public_bytes_raw()).decode("ascii")
        folder = keys / owner
        folder.mkdir()
        (folder / "owner-private.pem").write_bytes(
            private.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.BestAvailableEncryption(passphrase(owner).encode()),
            )
        )
    trust_path = keys / "trusted.json"
    trust_path.write_bytes(manage.canonical_json(public))
    elapsed = 0.0

    def advance(seconds: float) -> None:
        nonlocal elapsed
        elapsed += seconds

    app = create_app(
        tenant_root=tenants,
        owner_keys_dir=keys,
        public_keys=trust_path,
        image="example.invalid/workspace@sha256:" + "a" * 64,
        preview_image="example.invalid/preview@sha256:" + "b" * 64,
        origin=ORIGIN,
        license_origin=LICENSE_ORIGIN,
        clock=lambda: elapsed,
    )
    return Console(app, tenants, trust_path, advance)


def login(client: TestClient, owner: str) -> Response:
    return client.post(
        "/api/owner/session",
        json={"owner": owner, "passphrase": passphrase(owner)},
        headers=WRITE_HEADERS,
    )


def test_box_admission_tracks_owner_access_and_never_uses_stale_policy(
    console: Console, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner = TestClient(console.app, base_url=ORIGIN)
    assert login(owner, "owner-a").status_code == 200
    public_origin = "https://boxed.example.invalid"
    response = owner.post("/api/owner/organizations", headers=WRITE_HEADERS, json={
        "slug": "boxed", "origin": public_origin, "companyName": "Test Company",
        "productName": "Spacy", "boxed": True,
        "expiresAt": (datetime.now(UTC) + timedelta(days=30)).isoformat(),
        "enabledModules": ["tasks", "messenger"],
    })
    assert response.status_code == 201, response.text
    assert response.json()["boxed"] is True
    bundle = console.tenants / "boxed"
    installed_policy = tmp_path / "installed-policy.json"
    installed_policy.write_bytes((bundle / "policy" / "saas-policy.json").read_bytes())
    token = next(
        line.split("=", 1)[1].strip("'") for line in (bundle / ".env").read_text().splitlines()
        if line.startswith("YUKSALISH_SAAS_BOX_TOKEN=")
    )
    tenant_id = UUID(response.json()["tenantId"])
    namespace = "workspace_" + tenant_id.hex
    settings = Settings(
        environment="test", seed_demo_data=False,
        database_url=f"postgresql+asyncpg://{namespace}:synthetic@127.0.0.1/{namespace}",
        auth_signing_key=SecretStr(secrets.token_urlsafe(32)),
        s3_bucket="workspace-" + tenant_id.hex,
        saas_enabled=True, saas_tenant_id=tenant_id, saas_policy_path=installed_policy,
        saas_trusted_public_keys=manage.trusted_keys(console.trust),
        saas_box_token=SecretStr(token),
    )
    authority = license_authority.create_app(
        tenant_root=console.tenants, public_keys=console.trust, origin=LICENSE_ORIGIN,
    )
    public = TestClient(authority, base_url=LICENSE_ORIGIN)
    assert public.get("/v1/licenses/boxed").status_code == 404
    assert public.get("/api/owner/organizations").status_code == 404
    transport = ASGITransport(app=authority)
    connected = True

    async def route(request: Request) -> Response:
        if not connected:
            raise ConnectError("test link unavailable", request=request)
        return await transport.handle_async_request(request)

    class EmptyBoxStorage:
        async def ensure_ready(self) -> None:
            assert tenant_can_write(settings), "Cold storage needs verified online admission"

    with monkeypatch.context() as startup:
        startup.setattr(api_main, "InMemoryObjectStorage", EmptyBoxStorage)
        engine = MagicMock(dispose=AsyncMock())
        startup.setattr(api_main, "create_database_engine", lambda _: engine)
        boot_license = BoxLicenseClient(settings, MockTransport(route))
        startup.setattr(api_main, "BoxLicenseClient", lambda _: boot_license)
        with TestClient(api_main.create_app(settings), base_url=public_origin):
            pass

    box = BoxLicenseClient(settings, MockTransport(route))
    app = FastAPI()
    app.add_middleware(saas_middleware.TenantRuntimeMiddleware, settings=settings, box_license=box)
    monkeypatch.setattr(saas_middleware, "RECHECK_SECONDS", 0.02)

    @app.get("/api/v1/tasks")
    def read() -> dict[str, bool]:
        return {"writable": tenant_can_write(settings, "tasks")}

    @app.api_route("/api/v1/chats", methods=["GET", "POST"])
    def read_chats() -> dict[str, bool]:
        return {"writable": tenant_can_write(settings, "messenger")}

    @app.websocket("/api/v1/events")
    async def events(socket: WebSocket) -> None:
        await socket.accept()
        await socket.send_json({"connected": True})
        await socket.receive_text()

    with TestClient(app, base_url=public_origin) as customer:
        active = customer.get("/api/v1/tasks")
        assert active.json() == {"writable": True}
        assert active.headers["cache-control"] == "no-store"
        with customer.websocket_connect("wss://boxed.example.invalid/api/v1/events") as socket:
            assert socket.receive_json() == {"connected": True}
            paused = owner.patch("/api/owner/organizations/boxed", headers=WRITE_HEADERS, json={
                "expectedRevision": 1, "accessSuspended": True,
            })
            assert paused.status_code == 200, paused.text
            assert paused.json()["accessSuspended"] is True
            with pytest.raises(WebSocketDisconnect) as closed:
                socket.receive_json()
            assert closed.value.code == 1008
        suspended = customer.get("/api/v1/tasks")
        assert suspended.status_code == 403
        assert suspended.json()["detail"]["code"] == "box_access_suspended"
        resumed = owner.patch("/api/owner/organizations/boxed", headers=WRITE_HEADERS, json={
            "expectedRevision": 2, "accessSuspended": False, "enabledModules": ["messenger"],
        })
        assert resumed.status_code == 200, resumed.text
        assert customer.get("/api/v1/tasks").status_code == 403
        assert customer.get("/api/v1/chats").json() == {"writable": True}

        class ExpiredAuthorityClock(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime.now(tz) + timedelta(days=31)

        monkeypatch.setattr(license_authority, "datetime", ExpiredAuthorityClock)
        assert customer.get("/api/v1/chats").json() == {"writable": False}
        expired_write = customer.post("/api/v1/chats")
        assert expired_write.status_code == 403
        assert expired_write.json()["detail"]["code"] == "subscription_read_only"
        connected = False
        offline = customer.get("/api/v1/tasks")
        assert offline.status_code == 503
        assert offline.json()["detail"]["code"] == "box_license_unavailable"
        local = current_tenant_policy(settings)
        assert local is not None and local.revision == 1
        assert customer.portal is not None
        customer.portal.call(box.aclose)


def test_two_owners_share_a_signed_registry(console: Console) -> None:
    first = TestClient(console.app, base_url=ORIGIN)
    second = TestClient(console.app, base_url=ORIGIN)
    assert login(first, "owner-a").json() == {"owner": "owner-a"}
    assert login(second, "owner-b").json() == {"owner": "owner-b"}
    assert first.get("/api/owner/session").json() == {"owner": "owner-a"}

    expires = (datetime.now(UTC) + timedelta(days=30)).isoformat()
    create = {
        "slug": "pilot",
        "origin": "https://pilot.example.invalid",
        "companyName": "Pilot Company",
        "productName": "Workspace",
        "expiresAt": expires,
        "enabledModules": ["tasks", "incoming_letters"],
    }
    blocked = first.post(
        "/api/owner/organizations",
        json={**create, "enabledModules": ["ai_referent"]},
        headers=WRITE_HEADERS,
    )
    assert blocked.status_code == 422
    assert not (console.tenants / "pilot").exists()
    created = first.post("/api/owner/organizations", json=create, headers=WRITE_HEADERS)
    assert created.status_code == 201, created.text
    assert created.json()["storageQuotaBytes"] == 5_000_000_000
    assert created.json()["readOnly"] is False
    assert set(created.json()["enabledModules"]) == {"home", "tasks", "incoming_letters"}
    duplicate = first.post("/api/owner/organizations", json=create, headers=WRITE_HEADERS)
    assert duplicate.status_code == 409
    assert (
        first.post(
            "/api/owner/organizations",
            json={**create, "slug": "another"},
            headers=WRITE_HEADERS,
        ).status_code
        == 409
    )

    registered = second.get("/api/owner/organizations").json()
    assert registered["organizations"] == [created.json()]
    assert registered["defaultStorageQuotaBytes"] == 5_000_000_000
    assert {"home", "incoming_letters", "tasks"} <= set(registered["pilotModules"])
    assert not ({"ai_referent", "assistant"} & {item["key"] for item in registered["modules"]})
    assert "POSTGRES_PASSWORD" not in str(registered)

    settings = {
        "expectedRevision": 1,
        "enabledModules": ["calendar"],
        "storageQuotaBytes": 8_000_000_000,
    }
    changed = second.patch("/api/owner/organizations/pilot", json=settings, headers=WRITE_HEADERS)
    assert changed.status_code == 200, changed.text
    assert changed.json()["storageQuotaBytes"] == 8_000_000_000
    assert changed.json()["enabledModules"] == ["calendar", "home"]
    assert changed.json()["revision"] == 2
    stale = first.patch("/api/owner/organizations/pilot", json=settings, headers=WRITE_HEADERS)
    assert stale.status_code == 409

    renewal = first.post(
        "/api/owner/organizations/pilot/renew",
        json={"expectedRevision": 2, "period": "year"},
        headers=WRITE_HEADERS,
    )
    assert renewal.status_code == 200, renewal.text
    assert renewal.json()["revision"] == 3
    assert renewal.json()["storageQuotaBytes"] == 8_000_000_000
    assert renewal.json()["enabledModules"] == changed.json()["enabledModules"]
    assert manage.timestamp(renewal.json()["subscriptionExpiresAt"]) > manage.timestamp(expires)
    policy_file = console.tenants / "pilot" / "policy" / "saas-policy.json"
    stored = manage.verify_policy(manage.read_json(policy_file), manage.trusted_keys(console.trust))
    assert stored["storageQuotaBytes"] == 8_000_000_000
    assert stored["revision"] == 3
    audit = (console.tenants / "pilot" / "audit.jsonl").read_text()
    assert '"keyId":"owner-a"' in audit
    assert '"keyId":"owner-b"' in audit


def test_owner_sessions_require_configured_credentials_and_same_origin(console: Console) -> None:
    client = TestClient(console.app, base_url=ORIGIN)
    assert client.get("/api/owner/organizations").status_code == 401
    page = client.get("/")
    assert page.status_code == 200
    assert '<script type="module" src="/app.js"></script>' in page.text
    assert client.get("/app.js").headers["content-type"] == "application/javascript"
    assert client.get("/styles.css").headers["content-type"].startswith("text/css")
    tenant_auth = client.get("/api/owner/organizations", headers={"Authorization": "Bearer first"})
    assert tenant_auth.status_code == 401
    forged = client.post(
        "/api/owner/session",
        json={"owner": "owner-a", "passphrase": passphrase("owner-a")},
        headers={**WRITE_HEADERS, "Origin": "https://other.example.invalid"},
    )
    assert forged.status_code == 403
    assert client.get("/api/owner/session").status_code == 401
    session = login(client, "owner-b")
    assert session.status_code == 200
    cookie = session.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie
    assert "frame-ancestors 'none'" in session.headers["content-security-policy"]
    assert session.headers["cache-control"] == "no-store"
    other_host = client.get("/api/owner/session", headers={"Host": "other.example.invalid"})
    assert other_host.status_code == 403
    assert client.delete("/api/owner/session").status_code == 403
    assert client.get("/api/owner/session").status_code == 200
    console.advance(SESSION_SECONDS)
    assert client.get("/api/owner/session").status_code == 401

    for _ in range(5):
        wrong = client.post(
            "/api/owner/session",
            json={"owner": "owner-a", "passphrase": "invalid-owner-credential"},
            headers=WRITE_HEADERS,
        )
        assert wrong.status_code == 401
    assert login(client, "owner-a").status_code == 429
    assert login(client, "owner-b").status_code == 200
    console.advance(60)
    assert login(client, "owner-a").status_code == 200
    assert client.delete("/api/owner/session", headers=WRITE_HEADERS).status_code == 204
    assert client.get("/api/owner/session").status_code == 401
