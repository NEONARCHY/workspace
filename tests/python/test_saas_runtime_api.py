"""HTTP proofs for the actual runtime router; all actors and files are synthetic."""

import base64
import json
from collections.abc import Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from PIL import Image
from PIL.PngImagePlugin import PngInfo
from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from test_saas_tenant_isolation import tenant_pair as tenant_pair
from test_saas_tenant_isolation import write_policy
from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.main import create_app
from yuksalish_api.object_storage import InMemoryObjectStorage, ObjectStorageError
from yuksalish_api.routers import runtime
from yuksalish_api.saas_middleware import TenantRuntimeMiddleware
from yuksalish_api.saas_storage_quota import StorageQuotaExceeded
from yuksalish_api.settings import Settings
from yuksalish_api.tables import audit_events, workspace_branding


def synthetic_png(*, metadata: bool = False) -> bytes:
    output = BytesIO()
    info = PngInfo()
    if metadata:
        info.add_text("private-note", "synthetic-private-image-metadata")
    Image.new("RGB", (1200, 160), "#208060").save(output, format="PNG", pnginfo=info)
    return output.getvalue()


def synthetic_user(role: str = "admin") -> AuthenticatedUser:
    return AuthenticatedUser(uuid4(), "runtime.test", "Synthetic Runtime User", None, None, role)


def test_unavailable_logo_storage_does_not_save_a_broken_branding_reference(runtime_case):
    runtime_case.storage.put.side_effect = ObjectStorageError("synthetic storage failure")
    result = runtime_case.client.put(
        "/api/v1/runtime/branding/logo",
        files={"file": ("company.png", synthetic_png(), "image/png")},
    )
    assert result.status_code == 503
    runtime_case.connection.execute.assert_not_awaited()
    runtime_case.connection.commit.assert_not_awaited()


@pytest.mark.anyio
async def test_logo_upload_at_quota_returns_413_without_changing_branding(runtime_case):
    runtime_case.storage.put.side_effect = StorageQuotaExceeded()
    # Use the production router and exception handlers without starting services.
    app = create_app(runtime_case.settings)
    fixture_app = runtime_case.client.app
    app.state.database_engine = fixture_app.state.database_engine
    app.state.object_storage = runtime_case.storage
    app.dependency_overrides.update(fixture_app.dependency_overrides)

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url=runtime_case.payload["origin"],
    ) as client:
        result = await client.put(
            "/api/v1/runtime/branding/logo",
            files={"file": ("company.png", synthetic_png(), "image/png")},
        )

    assert result.status_code == 413
    assert result.json()["detail"]["code"] == "storage_quota_exceeded"
    runtime_case.storage.put.assert_awaited_once()
    runtime_case.connection.execute.assert_not_awaited()
    runtime_case.connection.commit.assert_not_awaited()


@dataclass
class RuntimeCase:
    settings: Settings = field(repr=False)
    payload: dict
    owner: Ed25519PrivateKey = field(repr=False)
    connection: SimpleNamespace = field(repr=False)
    storage: SimpleNamespace = field(repr=False)
    user: AuthenticatedUser
    row: dict
    client: TestClient = field(init=False, repr=False)

    def expire(self) -> None:
        self.payload["revision"] += 1
        self.payload["subscriptionExpiresAt"] = (
            datetime.now(UTC) - timedelta(seconds=1)
        ).isoformat()
        assert self.settings.saas_policy_path is not None
        write_policy(self.settings.saas_policy_path, self.payload, self.owner)

    def inserts(self, table_name: str) -> list[dict]:
        return [
            call.args[0].compile(dialect=postgresql.dialect()).params
            for call in self.connection.execute.await_args_list
            if getattr(call.args[0], "is_insert", False) and call.args[0].table.name == table_name
        ]

    def assert_unchanged(self) -> None:
        self.connection.execute.assert_not_awaited()
        self.connection.commit.assert_not_awaited()
        self.storage.put.assert_not_awaited()


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def runtime_case(tmp_path: Path) -> Iterator[RuntimeCase]:
    tenant_id = uuid4()
    owner, second = Ed25519PrivateKey.generate(), Ed25519PrivateKey.generate()
    keys = {
        "owner-a": base64.b64encode(owner.public_key().public_bytes_raw()).decode(),
        "owner-b": base64.b64encode(second.public_key().public_bytes_raw()).decode(),
    }
    instant = datetime.now(UTC)
    payload = {
        "tenantId": str(tenant_id),
        "slug": "runtime-test",
        "origin": "https://runtime.example.test",
        "companyName": "Licensed Company",
        "productName": "Licensed Product",
        "subscriptionExpiresAt": (instant + timedelta(hours=1)).isoformat(),
        "enabledModules": ["home", "tasks"],
        "revision": 1,
        "issuedAt": (instant - timedelta(days=1)).isoformat(),
    }
    policy_path = tmp_path / "runtime-policy.json"
    write_policy(policy_path, payload, owner)
    namespace = "workspace_" + tenant_id.hex
    settings = Settings(
        _env_file=None,
        environment="test",
        api_prefix="/api/v1",
        saas_enabled=True,
        saas_tenant_id=tenant_id,
        saas_policy_path=policy_path,
        saas_trusted_public_keys=keys,
        database_url=f"postgresql+asyncpg://{namespace}:synthetic-runtime-db-secret@db/{namespace}",
        s3_bucket="workspace-" + tenant_id.hex,
        auth_signing_key="synthetic-runtime-signing-secret-must-not-leak",
        auth_encryption_key="synthetic-runtime-encryption-secret-must-not-leak",
        s3_secret_key="synthetic-runtime-storage-secret-must-not-leak",
    )
    user = synthetic_user()
    row = {
        "id": 1,
        "company_name": "Custom Company",
        "logo_storage_key": "branding/private-object.png",
        "revision": 7,
        "updated_by_user_id": user.id,
        "updated_at": instant,
    }
    result = SimpleNamespace(mappings=lambda: SimpleNamespace(first=lambda: row or None))
    connection = SimpleNamespace(
        execute=AsyncMock(return_value=result),
        scalar=AsyncMock(side_effect=lambda _: row.get("logo_storage_key")),
        commit=AsyncMock(),
    )
    storage = SimpleNamespace(put=AsyncMock(), get=AsyncMock(return_value=synthetic_png()))
    case = RuntimeCase(settings, payload, owner, connection, storage, user, row)

    @asynccontextmanager
    async def connect():
        yield connection

    async def unit_connection():
        yield connection

    async def unit_user():
        return case.user

    app = FastAPI()
    app.state.settings = settings
    app.state.database_engine = SimpleNamespace(connect=connect)
    app.state.object_storage = storage
    app.add_middleware(TenantRuntimeMiddleware, settings=settings)
    app.include_router(runtime.router, prefix=settings.api_prefix)
    app.dependency_overrides[get_connection] = unit_connection
    app.dependency_overrides[require_user] = unit_user
    with TestClient(app, base_url=payload["origin"]) as client:
        case.client = client
        yield case


def test_public_runtime_descriptor_is_safe_and_uses_licensed_tenant_origin(runtime_case) -> None:
    response = runtime_case.client.get("/api/v1/runtime")
    assert response.status_code == 200
    value = response.json()
    assert set(value) == {
        "deploymentMode",
        "tenant",
        "branding",
        "serverNow",
        "subscriptionExpiresAt",
        "readOnly",
        "entitledModules",
        "revision",
    }
    assert value["tenant"] == {
        "id": runtime_case.payload["tenantId"],
        "slug": "runtime-test",
        "origin": runtime_case.payload["origin"],
    }
    assert value["branding"] == {
        "companyName": "Custom Company",
        "productName": "Licensed Product",
        "logoUrl": "https://runtime.example.test/api/v1/runtime/logo?v=7",
    }
    assert not value["readOnly"]
    assert value["entitledModules"] == ["home", "tasks"]
    for forbidden in (
        "synthetic-runtime-db-secret",
        runtime_case.settings.auth_signing_key.get_secret_value(),
        runtime_case.settings.auth_encryption_key.get_secret_value(),
        runtime_case.settings.s3_secret_key.get_secret_value(),
        "branding/private-object.png",
        "signature",
        "keyId",
        "trusted_public_keys",
    ):
        assert forbidden not in response.text
    assert (
        runtime_case.client.get(
            "/api/v1/runtime", headers={"Host": "other.example.test"}
        ).status_code
        == 421
    )


def test_descriptor_falls_back_to_signed_company_without_a_saved_brand(runtime_case) -> None:
    runtime_case.row.clear()
    response = runtime_case.client.get("/api/v1/runtime")
    assert response.status_code == 200
    assert response.json()["branding"] == {
        "companyName": "Licensed Company",
        "productName": "Licensed Product",
        "logoUrl": None,
    }


def test_admin_can_change_company_name_and_audits_the_tenant(runtime_case) -> None:
    response = runtime_case.client.put(
        "/api/v1/runtime/branding", json={"companyName": "  New Company  "}
    )
    assert response.status_code == 204
    assert runtime_case.inserts(workspace_branding.name)[0]["company_name"] == "New Company"
    audit = runtime_case.inserts(audit_events.name)[0]
    assert audit["action"] == "organization.branding_changed"
    assert audit["target_type"] == "organization"
    assert audit["target_id"] == UUID(runtime_case.payload["tenantId"]) != runtime_case.user.id
    assert audit["actor_user_id"] == runtime_case.user.id
    assert audit["details"] == {"fields": ["company_name"]}
    runtime_case.connection.commit.assert_awaited_once()


def test_admin_logo_upload_is_normalized_committed_and_audited(runtime_case) -> None:
    response = runtime_case.client.put(
        "/api/v1/runtime/branding/logo",
        files={
            "file": ("synthetic.png", synthetic_png(metadata=True), "image/png"),
        },
    )
    assert response.status_code == 204
    runtime_case.storage.put.assert_awaited_once()
    key, content, media_type = runtime_case.storage.put.await_args.args
    assert key.startswith("branding/") and key.endswith(".png")
    assert media_type == "image/png"
    with Image.open(BytesIO(content)) as normalized:
        assert normalized.format == "PNG"
        assert normalized.width <= 1024
        assert not normalized.info
    assert b"synthetic-private-image-metadata" not in content
    assert runtime_case.inserts(workspace_branding.name)[0]["logo_storage_key"] == key
    audit = runtime_case.inserts(audit_events.name)[0]
    assert audit["target_id"] == UUID(runtime_case.payload["tenantId"])
    assert audit["details"] == {"fields": ["logo_storage_key"]}
    runtime_case.connection.commit.assert_awaited_once()


def test_admin_can_remove_the_custom_logo(runtime_case) -> None:
    response = runtime_case.client.delete("/api/v1/runtime/branding/logo")
    assert response.status_code == 204
    assert runtime_case.inserts(workspace_branding.name)[0]["logo_storage_key"] is None
    assert runtime_case.inserts(audit_events.name)[0]["target_id"] == UUID(
        runtime_case.payload["tenantId"]
    )
    runtime_case.connection.commit.assert_awaited_once()
    runtime_case.storage.put.assert_not_awaited()


def test_expiry_during_logo_conversion_stops_before_upload(
    runtime_case,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def conversion(function, content):
        result = function(content)
        runtime_case.expire()
        return result

    monkeypatch.setattr(runtime, "run_in_threadpool", conversion)
    response = runtime_case.client.put(
        "/api/v1/runtime/branding/logo",
        files={
            "file": ("synthetic.png", synthetic_png(), "image/png"),
        },
    )
    assert response.status_code == 403
    runtime_case.assert_unchanged()


@pytest.mark.parametrize(
    "method,path",
    [
        ("PUT", "/api/v1/runtime/branding"),
        ("PUT", "/api/v1/runtime/branding/logo"),
        ("DELETE", "/api/v1/runtime/branding/logo"),
    ],
)
@pytest.mark.parametrize("denial", ["employee", "expired-admin"])
def test_branding_denials_never_change_database_or_storage(
    runtime_case, method, path, denial
) -> None:
    if denial == "employee":
        runtime_case.user = synthetic_user("employee")
    else:
        runtime_case.expire()
    arguments = (
        {"json": {"companyName": "Unauthorized"}}
        if path.endswith("/branding")
        else {"files": {"file": ("logo.png", synthetic_png(), "image/png")}}
        if method == "PUT"
        else {}
    )
    response = runtime_case.client.request(method, path, **arguments)
    assert response.status_code == 403
    runtime_case.assert_unchanged()


@pytest.mark.parametrize("value", ["", "   \t", "A" * 161])
def test_invalid_company_name_is_rejected_without_a_write(runtime_case, value) -> None:
    assert (
        runtime_case.client.put("/api/v1/runtime/branding", json={"companyName": value}).status_code
        == 422
    )
    runtime_case.assert_unchanged()


def test_branding_cannot_change_licensing_or_product_name(runtime_case) -> None:
    response = runtime_case.client.put(
        "/api/v1/runtime/branding",
        json={
            "companyName": "Synthetic",
            "productName": "Unlicensed Product",
            "enabledModules": ["assistant"],
            "subscriptionExpiresAt": "2035-01-01T00:00:00Z",
        },
    )
    assert response.status_code == 422
    runtime_case.assert_unchanged()


@pytest.mark.parametrize(
    "content,media_type,status",
    [
        (
            b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
            "image/svg+xml",
            422,
        ),
        (b"x" * (runtime.MAX_LOGO_BYTES + 1), "image/png", 413),
    ],
    ids=["svg", "oversized"],
)
def test_svg_and_oversized_logo_are_rejected_without_persistence(
    runtime_case, content, media_type, status
) -> None:
    response = runtime_case.client.put(
        "/api/v1/runtime/branding/logo",
        files={
            "file": ("invalid-logo", content, media_type),
        },
    )
    assert response.status_code == status
    runtime_case.assert_unchanged()


def test_expiry_keeps_public_descriptor_and_existing_logo_download_available(runtime_case) -> None:
    assert runtime_case.client.get("/api/v1/runtime/logo").status_code == 200
    runtime_case.expire()
    descriptor = runtime_case.client.get("/api/v1/runtime")
    assert descriptor.status_code == 200 and descriptor.json()["readOnly"]
    response = runtime_case.client.get("/api/v1/runtime/logo")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content == runtime_case.storage.get.return_value
    runtime_case.storage.put.assert_not_awaited()
    runtime_case.connection.commit.assert_not_awaited()


@pytest.mark.anyio
@pytest.mark.postgres
async def test_real_postgres_branding_roundtrip_is_tenant_scoped(tenant_pair) -> None:
    probes, owner, _ = tenant_pair
    clients = []
    for probe in probes:
        async with probe.engine.begin() as connection:
            await connection.run_sync(
                lambda sync: workspace_branding.metadata.create_all(
                    sync,
                    tables=[workspace_branding, audit_events],
                )
            )
        app = FastAPI()
        app.state.settings = probe.settings
        app.state.database_engine = probe.engine
        app.state.object_storage = InMemoryObjectStorage()
        app.add_middleware(TenantRuntimeMiddleware, settings=probe.settings)
        app.include_router(runtime.router, prefix=probe.settings.api_prefix)
        actor = synthetic_user()

        def actor_override(selected):
            async def identity():
                return selected

            return identity

        app.dependency_overrides[require_user] = actor_override(actor)
        origin = json.loads(probe.policy_path.read_text())["payload"]["origin"]
        clients.append(AsyncClient(transport=ASGITransport(app=app), base_url=origin))
    client_a, client_b = clients
    try:
        assert (
            await client_a.put("/api/v1/runtime/branding", json={"companyName": "Tenant A Custom"})
        ).status_code == 204
        assert (
            await client_a.put(
                "/api/v1/runtime/branding/logo",
                files={
                    "file": ("synthetic.png", synthetic_png(metadata=True), "image/png"),
                },
            )
        ).status_code == 204
        descriptor_a = (await client_a.get("/api/v1/runtime")).json()
        descriptor_b = (await client_b.get("/api/v1/runtime")).json()
        assert descriptor_a["branding"]["companyName"] == "Tenant A Custom"
        assert descriptor_a["branding"]["logoUrl"].startswith(str(client_a.base_url).rstrip("/"))
        assert descriptor_b["branding"]["companyName"] == "Synthetic tenant b"
        assert descriptor_b["branding"]["logoUrl"] is None
        assert (await client_b.get("/api/v1/runtime/logo")).status_code == 404
        async with probes[0].engine.connect() as connection:
            events = (await connection.execute(select(audit_events))).mappings().all()
        assert len(events) == 2
        assert all(event["target_id"] == probes[0].namespace.tenant_id for event in events)
        async with probes[1].engine.connect() as connection:
            assert (await connection.execute(select(audit_events))).first() is None
        payload = json.loads(probes[0].policy_path.read_text())["payload"]
        payload["revision"] += 1
        payload["subscriptionExpiresAt"] = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
        write_policy(probes[0].policy_path, payload, owner)
        assert (await client_a.get("/api/v1/runtime/logo")).status_code == 200
        assert (
            await client_a.put("/api/v1/runtime/branding", json={"companyName": "Blocked"})
        ).status_code == 403
        async with probes[0].engine.connect() as connection:
            saved = (await connection.execute(select(workspace_branding))).mappings().one()
        assert saved["company_name"] == "Tenant A Custom"
    finally:
        for client in clients:
            await client.aclose()
