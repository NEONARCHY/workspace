import asyncio
import json
import os
from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from pydantic import SecretStr
from sqlalchemy import func, insert, select, text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from yuksalish_api.auth import authenticate_access_token
from yuksalish_api.auth_service import (
    AuthServiceError,
    bootstrap_initial_admin,
    login_with_password,
)
from yuksalish_api.repository import _validate_graph, get_workflow, load_workspace
from yuksalish_api.saas_bootstrap import (
    ADMIN_POSITION_NAME,
    bootstrap_initial_workspace,
    initial_company_workflows,
    sanitize_initial_company_positions,
)
from yuksalish_api.settings import Settings
from yuksalish_api.tables import approval_nodes, approval_templates, hr_settings, positions, users


@pytest.mark.parametrize("key", ["payment", "project", "trip"])
def test_initial_routes_are_valid_and_reference_only_the_company_admin(key: str) -> None:
    admin_id, position_id = uuid4(), uuid4()
    workflow = next(item for item in initial_company_workflows(admin_id, position_id)
                    if item.key == key)
    _validate_graph(workflow.graph)
    for node in workflow.graph.nodes:
        if node.kind == "start":
            assert node.config == {"creatorPositionIds": [str(position_id)]}
        elif node.kind == "approval":
            assert node.config == {"approverUserId": str(admin_id)}
        else:
            assert node.config == {}
    encoded = json.dumps(workflow.graph.model_dump(mode="json"), ensure_ascii=False).lower()
    assert "yuksalish" not in encoded
    assert "председател" not in encoded
    assert "заместител" not in encoded
    if key == "trip":
        assert {"deputy_approval", "manager_approval", "hr"}.issubset(
            {node.id for node in workflow.graph.nodes if node.kind == "approval"}
        )


@pytest.mark.anyio
async def test_position_sanitation_refuses_a_database_with_existing_users() -> None:
    connection = AsyncMock(spec=AsyncConnection)
    connection.scalar.return_value = 1
    with pytest.raises(ValueError, match="empty user table"):
        await sanitize_initial_company_positions(connection)
    connection.execute.assert_not_awaited()


@pytest.mark.anyio
async def test_standalone_first_admin_does_not_change_positions_or_workflows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from yuksalish_api import auth_service

    connection = AsyncMock(spec=AsyncConnection)
    count = MagicMock()
    count.scalar_one.return_value = 0
    connection.execute.return_value = count
    initialize = AsyncMock()
    sanitize = AsyncMock()
    monkeypatch.setattr(auth_service, "bootstrap_initial_workspace", initialize)
    monkeypatch.setattr(auth_service, "sanitize_initial_company_positions", sanitize)
    monkeypatch.setattr(auth_service, "hash_password", lambda _password: "synthetic-hash")
    await bootstrap_initial_admin(
        connection, "standalone.admin", "Standalone Administrator", "Secure-Standalone-2026!",
        settings=Settings(environment="test", saas_enabled=False),
    )
    initialize.assert_not_awaited()
    sanitize.assert_not_awaited()


async def _first_company_admin_workspace(database_url: str) -> None:
    settings = Settings(
        environment="test", database_url=database_url, saas_enabled=True,
        auth_signing_key=SecretStr("synthetic-bootstrap-signing-key"),
        auth_encryption_key=SecretStr("synthetic-bootstrap-encryption-key"),
    )
    engine = create_async_engine(database_url, pool_pre_ping=True)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                # This test owns an isolated, rolled-back test DB state; no demo seeding.
                await connection.execute(text(
                    "TRUNCATE TABLE core_users, core_positions, approval_templates, "
                    "hr_settings CASCADE"
                ))
                now = datetime.now(UTC).replace(microsecond=0)
                await connection.execute(insert(positions), [
                    {"id": uuid4(), "name": "Imported organisation position", "is_active": True,
                     "sort_order": 10, "source": "bitrix", "aliases": [],
                     "created_at": now, "updated_at": now},
                    {"id": uuid4(), "name": "Company specialist", "is_active": True,
                     "sort_order": 20, "source": "workspace", "aliases": [],
                     "created_at": now, "updated_at": now},
                ])
                admin_id = await bootstrap_initial_admin(
                    connection, "company.admin", "Company Administrator",
                    "Secure-Company-2026!", now=now, settings=settings,
                )
                result = await login_with_password(
                    connection, "company.admin", "Secure-Company-2026!", None,
                    "Company bootstrap verification", settings, now=now,
                )
                actor = await authenticate_access_token(connection, result.access_token, settings)
                assert actor.id == admin_id
                assert actor.role == "admin"
                assert actor.position_id is not None
                assert actor.job_title == ADMIN_POSITION_NAME
                assert await connection.scalar(select(func.count()).select_from(users)) == 1
                active_positions = (await connection.execute(select(positions).where(
                    positions.c.is_active.is_(True),
                ))).mappings().all()
                assert {row["name"] for row in active_positions} == {
                    "Company specialist", ADMIN_POSITION_NAME,
                }
                assert all(row["source"] != "bitrix" for row in active_positions)
                hr = (await connection.execute(select(hr_settings))).mappings().one()
                assert hr["chair_user_id"] == hr["hr_user_id"] == admin_id
                templates = (await connection.execute(select(approval_templates))).mappings().all()
                assert {(row["template_key"], row["status"], row["version"])
                        for row in templates} == {
                    (key, status, version) for key in ("payment", "project", "trip")
                    for status, version in (("published", 1), ("draft", 2))
                }
                # The helper publishes via the real repository validator, which also checks
                # the trip approver against active users and produces an editable version.
                for key in ("payment", "project", "trip"):
                    workflow = await get_workflow(connection, key)
                    assert workflow.status == "draft" and workflow.published_version == 1
                    assert all(node.config.get("approverUserId") == str(admin_id)
                               for node in workflow.nodes if node.kind == "approval")
                workspace = await load_workspace(connection, actor)
                assert workspace.current_user.id == str(admin_id)
                assert workspace.can_create_payment_requests
                assert workspace.workflow is not None
                assert workspace.project_workflow is not None
                assert workspace.trip_workflow is not None
                assert workspace.requests == workspace.projects == workspace.trip_requests == []
                published_trip = next(row for row in templates
                                      if row["template_key"] == "trip"
                                      and row["status"] == "published")
                trip_configs = (await connection.execute(select(approval_nodes.c.config).where(
                    approval_nodes.c.template_id == published_trip["id"],
                    approval_nodes.c.kind == "approval",
                ))).scalars().all()
                assert all(config["approverUserId"] == str(admin_id) for config in trip_configs)
                await bootstrap_initial_workspace(connection, actor, now=now)
                assert await connection.scalar(select(func.count()).select_from(
                    approval_templates,
                )) == 6
                assert await connection.scalar(select(func.count()).select_from(positions)) == 2
                with pytest.raises(AuthServiceError, match="empty database"):
                    await bootstrap_initial_admin(
                        connection, "second.admin", "Second Administrator",
                        "Secure-Second-2026!", now=now, settings=settings,
                    )
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


@pytest.mark.postgres
def test_first_company_admin_can_load_workspace_with_published_routes() -> None:
    database_url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    asyncio.run(_first_company_admin_workspace(database_url))
