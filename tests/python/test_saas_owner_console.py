import base64
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response
from scripts.saas import manage
from scripts.saas.owner_console import SESSION_SECONDS, create_app

ORIGIN = "http://127.0.0.1:8765"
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
        clock=lambda: elapsed,
    )
    return Console(app, tenants, trust_path, advance)


def login(client: TestClient, owner: str) -> Response:
    return client.post(
        "/api/owner/session",
        json={"owner": owner, "passphrase": passphrase(owner)},
        headers=WRITE_HEADERS,
    )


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
