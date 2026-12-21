"""Real PostgreSQL isolation proof; only the explicit CI/test database URL is eligible."""

import asyncio
import base64
import json
import os
import re
import secrets
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Annotated
from uuid import UUID, uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from httpx import ASGITransport, AsyncClient
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import DBAPIError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, create_async_engine
from sqlalchemy.pool import NullPool

from yuksalish_api.auth import InvalidTokenError, issue_access_token, read_access_token
from yuksalish_api.database import create_database_engine, get_connection
from yuksalish_api.object_storage import MinioObjectStorage, ObjectStorageError
from yuksalish_api.saas_middleware import TenantRuntimeMiddleware
from yuksalish_api.saas_policy import canonical_payload, validate_tenant_deployment
from yuksalish_api.saas_storage_quota import StorageQuotaExceeded
from yuksalish_api.settings import Settings
from yuksalish_api.tables import metadata, saas_storage_charges, saas_storage_usage

NAMESPACE = re.compile(r"workspace_[a-f0-9]{32}")
bearer = HTTPBearer(auto_error=False)


class ProbeWrite(BaseModel):
    marker: str = Field(min_length=1, max_length=100)


@dataclass
class DisposableNamespace:
    tenant_id: UUID
    password: str = field(repr=False)
    role_created: bool = False
    database_created: bool = False

    @property
    def name(self) -> str:
        value = "workspace_" + self.tenant_id.hex
        assert NAMESPACE.fullmatch(value), "Only generated disposable namespaces are eligible"
        return value


@dataclass
class TenantProbe:
    namespace: DisposableNamespace
    settings: Settings = field(repr=False)
    engine: AsyncEngine = field(repr=False)
    app: FastAPI = field(repr=False)
    policy_path: Path
    token: str = field(repr=False)
    marker: str
    existing_file: bytes


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def write_policy(path: Path, payload: dict, owner: Ed25519PrivateKey) -> None:
    envelope = {
        "payload": payload,
        "keyId": "owner-a",
        "signature": base64.urlsafe_b64encode(owner.sign(canonical_payload(payload)))
        .rstrip(b"=")
        .decode(),
    }
    previous_mtime = path.stat().st_mtime_ns if path.exists() else None
    temporary = path.with_suffix(".new")
    temporary.write_text(json.dumps(envelope, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, path)
    if previous_mtime is not None:
        # Keep hot-reload deterministic even on filesystems with coarse timestamps.
        info = path.stat()
        os.utime(path, ns=(info.st_atime_ns, max(info.st_mtime_ns, previous_mtime + 1_000_000_000)))


def mini_app(settings: Settings, engine: AsyncEngine, object_id: UUID, user_id: UUID) -> FastAPI:
    app = FastAPI()
    app.state.settings = settings
    app.state.database_engine = engine
    app.add_middleware(TenantRuntimeMiddleware, settings=settings)

    async def require_probe_user(
        request: Request,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    ) -> UUID:
        if credentials is None or credentials.scheme.lower() != "bearer":
            raise HTTPException(401, "Synthetic test token required")
        try:
            claims = read_access_token(
                credentials.credentials, request.app.state.settings.auth_signing_key
            )
        except InvalidTokenError as error:
            raise HTTPException(401, "Invalid synthetic test token") from error
        if claims.user_id != user_id:
            raise HTTPException(401, "Wrong synthetic test user")
        return claims.user_id

    @app.get("/api/v1/tasks")
    async def read_tasks(
        _: Annotated[UUID, Depends(require_probe_user)],
        connection: Annotated[AsyncConnection, Depends(get_connection)],
    ) -> dict[str, str]:
        marker = await connection.scalar(
            text("SELECT marker FROM tenant_probe WHERE id = :id"), {"id": object_id}
        )
        return {"id": str(object_id), "marker": marker}

    @app.post("/api/v1/tasks")
    async def change_task(
        value: ProbeWrite,
        _: Annotated[UUID, Depends(require_probe_user)],
        connection: Annotated[AsyncConnection, Depends(get_connection)],
    ) -> dict[str, str]:
        await connection.execute(
            text("UPDATE tenant_probe SET marker = :marker WHERE id = :id"),
            {"id": object_id, "marker": value.marker},
        )
        return {"id": str(object_id), "marker": value.marker}

    @app.get("/api/v1/attachments/{attachment_id}")
    async def download_existing(
        attachment_id: UUID,
        _: Annotated[UUID, Depends(require_probe_user)],
        connection: Annotated[AsyncConnection, Depends(get_connection)],
    ) -> Response:
        content = await connection.scalar(
            text("SELECT existing_file FROM tenant_probe WHERE id = :id"), {"id": attachment_id}
        )
        if content is None:
            raise HTTPException(404, "Stored test file not found")
        return Response(content, media_type="application/octet-stream")

    return app


async def create_namespace(connection: AsyncConnection, namespace: DisposableNamespace) -> None:
    name = namespace.name
    assert re.fullmatch(r"[a-f0-9]{64}", namespace.password)
    # PostgreSQL role/database DDL cannot bind identifiers or PASSWORD parameters.
    # Both interpolated values are generated here and checked against finite alphabets.
    try:
        await connection.exec_driver_sql(
            f'CREATE ROLE "{name}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION '
            f"PASSWORD '{namespace.password}'",
        )
        namespace.role_created = True
        await connection.exec_driver_sql(
            f'CREATE DATABASE "{name}" OWNER "{name}" TEMPLATE template0',
        )
        namespace.database_created = True
        await connection.exec_driver_sql(f'REVOKE ALL ON DATABASE "{name}" FROM PUBLIC')
    except SQLAlchemyError as error:
        code = getattr(getattr(error, "orig", None), "sqlstate", "unknown")
        raise AssertionError(
            f"Disposable test namespace creation failed (SQLSTATE {code})"
        ) from None


async def cleanup_namespaces(admin: AsyncEngine, namespaces: list[DisposableNamespace]) -> None:
    failures = []
    async with admin.connect() as connection:
        for namespace in reversed(namespaces):
            if namespace.database_created:
                try:
                    await connection.exec_driver_sql(
                        f'DROP DATABASE IF EXISTS "{namespace.name}" WITH (FORCE)',
                    )
                except SQLAlchemyError as error:
                    failures.append(error)
            if namespace.role_created:
                try:
                    await connection.exec_driver_sql(f'DROP ROLE IF EXISTS "{namespace.name}"')
                except SQLAlchemyError as error:
                    failures.append(error)
    if failures:
        raise ExceptionGroup("Disposable tenant database/role cleanup failed", failures)


@pytest.fixture
async def tenant_pair(
    tmp_path: Path,
) -> AsyncIterator[tuple[list[TenantProbe], Ed25519PrivateKey, UUID]]:
    configured = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not configured:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured; no database was contacted")
    server = make_url(configured)
    assert server.get_backend_name() == "postgresql", "The explicit test URL must use PostgreSQL"
    assert server.host in {"127.0.0.1", "localhost", "::1", "postgres"}, (
        "This integration proof only connects to the local/CI PostgreSQL fixture"
    )
    server = server.set(drivername="postgresql+asyncpg")
    admin = create_async_engine(server, isolation_level="AUTOCOMMIT", hide_parameters=True)
    namespaces: list[DisposableNamespace] = []
    probes: list[TenantProbe] = []
    engines: list[AsyncEngine] = []
    owners = [Ed25519PrivateKey.generate(), Ed25519PrivateKey.generate()]
    trust = {
        f"owner-{label}": base64.b64encode(owner.public_key().public_bytes_raw()).decode()
        for label, owner in zip(("a", "b"), owners, strict=True)
    }
    object_id, user_id = uuid4(), uuid4()
    instant = datetime.now(UTC)
    try:
        async with admin.connect() as connection:
            for _ in range(2):
                namespace = DisposableNamespace(uuid4(), secrets.token_hex(32))
                namespaces.append(namespace)
                await create_namespace(connection, namespace)
        for label, namespace in zip(("a", "b"), namespaces, strict=True):
            origin = f"https://tenant-{label}-{namespace.tenant_id.hex}.isolation.example"
            policy_path = tmp_path / f"policy-{label}.json"
            payload = {
                "tenantId": str(namespace.tenant_id),
                "slug": f"isolation-{label}",
                "origin": origin,
                "companyName": f"Synthetic tenant {label}",
                "productName": "Isolation test",
                "enabledModules": ["home", "tasks"],
                "revision": 1,
                "issuedAt": (instant - timedelta(minutes=5)).isoformat(),
                "subscriptionExpiresAt": (instant + timedelta(hours=1)).isoformat(),
            }
            write_policy(policy_path, payload, owners[0])
            database = server.set(
                database=namespace.name, username=namespace.name, password=namespace.password
            )
            settings = Settings(
                _env_file=None,
                environment="test",
                database_url=database.render_as_string(hide_password=False),
                saas_enabled=True,
                saas_tenant_id=namespace.tenant_id,
                saas_policy_path=policy_path,
                saas_trusted_public_keys=trust,
                auth_signing_key=SecretStr(secrets.token_urlsafe(64)),
                auth_encryption_key=SecretStr(secrets.token_urlsafe(64)),
                s3_bucket="workspace-" + namespace.tenant_id.hex,
                seed_demo_data=False,
                gemini_api_key=SecretStr(""),
                ai_referent_agent_token=SecretStr(""),
                hisobot_bridge_token=SecretStr(""),
                members_integration_key=SecretStr(""),
                members_api_url="",
                telegram_notifications_bridge_token=SecretStr(""),
                telegram_notifications_mode="off",
                ai_referent_offline_authority_enabled=False,
                ai_referent_mailing_enabled=False,
                edo_api_url="",
                edo_employee_sync_enabled=False,
                edo_service_credential=SecretStr(""),
                edo_assertion_key_base64=SecretStr(""),
                edo_directory_credential=SecretStr(""),
                edo_directory_assertion_key_base64=SecretStr(""),
            )
            validate_tenant_deployment(settings)
            engine = create_database_engine(settings)
            engines.append(engine)
            marker, existing_file = (
                f"tenant-{label}-private-row",
                f"tenant-{label}-stored-file".encode(),
            )
            async with engine.begin() as connection:
                identity = (
                    await connection.execute(
                        text(
                            "SELECT current_database(), current_user",
                        )
                    )
                ).one()
                assert identity == (namespace.name, namespace.name)
                await connection.execute(
                    text(
                        "CREATE TABLE tenant_probe (id UUID PRIMARY KEY, marker TEXT NOT NULL, "
                        "existing_file BYTEA NOT NULL)",
                    )
                )
                await connection.execute(
                    text(
                        "INSERT INTO tenant_probe (id, marker, existing_file) "
                        "VALUES (:id, :marker, :file)",
                    ),
                    {"id": object_id, "marker": marker, "file": existing_file},
                )
            app = mini_app(settings, engine, object_id, user_id)
            probes.append(
                TenantProbe(
                    namespace,
                    settings,
                    engine,
                    app,
                    policy_path,
                    issue_access_token(user_id, settings.auth_signing_key, ttl_seconds=3600),
                    marker,
                    existing_file,
                )
            )
        yield probes, owners[0], object_id
    finally:
        cleanup_errors = []
        try:
            for engine in engines:
                try:
                    await engine.dispose()
                except Exception as error:
                    cleanup_errors.append(error)
            if any(item.role_created or item.database_created for item in namespaces):
                try:
                    await cleanup_namespaces(admin, namespaces)
                except Exception as error:
                    cleanup_errors.append(error)
        finally:
            try:
                await admin.dispose()
            except Exception as error:
                cleanup_errors.append(error)
        if cleanup_errors:
            raise ExceptionGroup("Disposable tenant test cleanup did not complete", cleanup_errors)


async def stored_marker(probe: TenantProbe, object_id: UUID) -> str:
    async with probe.engine.connect() as connection:
        return await connection.scalar(
            text("SELECT marker FROM tenant_probe WHERE id = :id"), {"id": object_id}
        )


@pytest.mark.anyio
@pytest.mark.postgres
async def test_real_databases_roles_tokens_hosts_and_expiry_isolate_two_tenants(
    tenant_pair,
) -> None:
    probes, owner, object_id = tenant_pair
    tenant_a, tenant_b = probes
    headers_a = {"Authorization": f"Bearer {tenant_a.token}"}
    headers_b = {"Authorization": f"Bearer {tenant_b.token}"}
    origin_a = json.loads(tenant_a.policy_path.read_text())["payload"]["origin"]
    origin_b = json.loads(tenant_b.policy_path.read_text())["payload"]["origin"]
    async with (
        AsyncClient(transport=ASGITransport(app=tenant_a.app), base_url=origin_a) as client_a,
        AsyncClient(transport=ASGITransport(app=tenant_b.app), base_url=origin_b) as client_b,
    ):
        read_a = await client_a.get("/api/v1/tasks", headers=headers_a)
        read_b = await client_b.get("/api/v1/tasks", headers=headers_b)
        assert read_a.status_code == read_b.status_code == 200
        assert read_a.json() == {"id": str(object_id), "marker": tenant_a.marker}
        assert read_b.json() == {"id": str(object_id), "marker": tenant_b.marker}
        assert read_a.json()["marker"] != read_b.json()["marker"]
        assert (await client_b.get("/api/v1/tasks", headers=headers_a)).status_code == 401
        assert (await client_a.get("/api/v1/tasks", headers=headers_b)).status_code == 401
        assert (
            await client_a.get(
                "/api/v1/tasks",
                headers={
                    **headers_a,
                    "Host": origin_b.removeprefix("https://"),
                },
            )
        ).status_code == 421

        # Even an administrator-provided connection URL cannot let role A open database B.
        cross_url: URL = make_url(tenant_b.settings.database_url).set(
            username=tenant_a.namespace.name,
            password=tenant_a.namespace.password,
        )
        cross_engine = create_async_engine(cross_url, poolclass=NullPool, hide_parameters=True)
        try:
            with pytest.raises((DBAPIError, asyncpg.PostgresError)) as forbidden:
                async with cross_engine.connect() as connection:
                    await connection.execute(text("SELECT marker FROM tenant_probe"))
            original = getattr(forbidden.value, "orig", forbidden.value)
            assert getattr(original, "sqlstate", None) == "42501"
        finally:
            await cross_engine.dispose()

        changed_a = await client_a.post(
            "/api/v1/tasks", headers=headers_a, json={"marker": "tenant-a-active-write"}
        )
        assert changed_a.status_code == 200
        assert await stored_marker(tenant_a, object_id) == "tenant-a-active-write"
        assert await stored_marker(tenant_b, object_id) == tenant_b.marker

        payload = json.loads(tenant_a.policy_path.read_text())["payload"]
        payload["revision"] += 1
        payload["subscriptionExpiresAt"] = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
        write_policy(tenant_a.policy_path, payload, owner)
        denied = await client_a.post(
            "/api/v1/tasks", headers=headers_a, json={"marker": "must-not-be-persisted"}
        )
        assert denied.status_code == 403
        assert denied.json()["detail"]["code"] == "subscription_read_only"
        assert await stored_marker(tenant_a, object_id) == "tenant-a-active-write"
        expired_read = await client_a.get("/api/v1/tasks", headers=headers_a)
        assert expired_read.status_code == 200
        assert expired_read.json()["marker"] == "tenant-a-active-write"
        downloaded = await client_a.get(f"/api/v1/attachments/{object_id}", headers=headers_a)
        assert downloaded.status_code == 200
        assert downloaded.content == tenant_a.existing_file
        other_file = await client_b.get(f"/api/v1/attachments/{object_id}", headers=headers_b)
        assert other_file.content == tenant_b.existing_file != downloaded.content

        changed_b = await client_b.post(
            "/api/v1/tasks", headers=headers_b, json={"marker": "tenant-b-active-write"}
        )
        assert changed_b.status_code == 200
        assert await stored_marker(tenant_b, object_id) == "tenant-b-active-write"
        assert await stored_marker(tenant_a, object_id) == "tenant-a-active-write"


class QuotaBucket:
    def __init__(self, initial_size):
        self.objects = {"existing": b"a" * initial_size}
        self.inventories = 0
        self.ambiguous_key = None

    def list_objects(self, _bucket, *, recursive):
        assert recursive
        self.inventories += 1
        for key, content in self.objects.copy().items():
            yield SimpleNamespace(object_name=key, size=len(content))

    def put_object(self, _bucket, key, content, length, *, content_type):
        self.objects[key] = content.read()
        assert len(self.objects[key]) == length
        if key == self.ambiguous_key:
            raise TimeoutError("Result unknown after write")

    def stat_object(self, _bucket, key):
        size = len(self.objects[key])
        return SimpleNamespace(size=size, etag=f"synthetic-{size}")

    def copy_object(self, bucket, target, source):
        etag = self.stat_object(bucket, source.object_name).etag
        assert source.gen_copy_headers()["x-amz-copy-source-if-match"] == f'"{etag}"'
        self.objects[target] = self.objects[source.object_name]

    def remove_object(self, _bucket, key):
        self.objects.pop(key, None)

    def get_object(self, _bucket, key):
        return SimpleNamespace(
            read=lambda: self.objects[key],
            close=lambda: None,
            release_conn=lambda: None,
        )


@pytest.mark.anyio
@pytest.mark.postgres
async def test_quota_counts_existing_files_and_serializes_tenant_writers(
    tenant_pair,
    monkeypatch,
) -> None:
    (tenant_a, tenant_b), owner, _ = tenant_pair

    def change_limit(tenant, amount):
        payload = json.loads(tenant.policy_path.read_text())["payload"]
        payload["revision"] += 1
        payload["storageQuotaBytes"] = amount
        write_policy(tenant.policy_path, payload, owner)

    for tenant in (tenant_a, tenant_b):
        change_limit(tenant, 10)
        async with tenant.engine.begin() as connection:
            await connection.run_sync(
                lambda sync: metadata.create_all(
                    sync,
                    tables=[saas_storage_usage, saas_storage_charges],
                ),
            )
    bucket_a, bucket_b = QuotaBucket(6), QuotaBucket(1)
    settings_a = tenant_a.settings.model_copy(update={"s3_access_key": "test-tenant-a"})
    settings_b = tenant_b.settings.model_copy(update={"s3_access_key": "test-tenant-b"})
    buckets = {settings_a.s3_access_key: bucket_a, settings_b.s3_access_key: bucket_b}
    # The fake SDK is only an in-memory replacement. Each quota writer has a
    # distinct SQLAlchemy engine and takes the real database advisory lock.
    monkeypatch.setattr(
        "yuksalish_api.object_storage.Minio",
        lambda *_args, **kw: buckets[kw["access_key"]],
    )
    a = MinioObjectStorage(settings_a)
    same_tenant_worker = MinioObjectStorage(settings_a)
    b = MinioObjectStorage(settings_b)
    with pytest.raises(StorageQuotaExceeded):
        await a.copy("existing", "too-large-copy")
    await a.put("existing", b"ab", "application/octet-stream")
    await a.copy("existing", "copy")
    assert bucket_a.objects["copy"] == b"ab"

    results = await asyncio.gather(
        a.put("writer-api", b"1234", "application/octet-stream"),
        same_tenant_worker.put("writer-worker", b"5678", "application/octet-stream"),
        b.put("other", b"123456789", "application/octet-stream"),
        return_exceptions=True,
    )
    assert sum(isinstance(result, StorageQuotaExceeded) for result in results) == 1
    assert results[2] is None
    written = [key for key in bucket_a.objects if key.startswith("writer-")]
    assert len(written) == 1
    assert bucket_a.inventories == bucket_b.inventories == 1

    change_limit(tenant_a, 2)
    assert await a.get("copy") == b"ab"
    with pytest.raises(StorageQuotaExceeded):
        await same_tenant_worker.put("blocked", b"x", "application/octet-stream")
    await a.delete(written[0])
    await a.delete("copy")
    change_limit(tenant_a, 8)

    bucket_a.ambiguous_key = "uncertain"
    with pytest.raises(ObjectStorageError):
        await a.put("uncertain", b"123", "application/octet-stream")
    await same_tenant_worker.delete("uncertain")
    # An incomplete PUT can still have reached remote storage. An observed delete
    # cannot prove that it will not arrive afterwards, so keep the reservation.
    with pytest.raises(StorageQuotaExceeded):
        await same_tenant_worker.put("reserved", b"1234", "application/octet-stream")
    await a.put("within-limit", b"123", "application/octet-stream")
    assert "reserved" not in bucket_a.objects
    assert "other" not in bucket_a.objects
    assert await b.get("other") == b"123456789"
