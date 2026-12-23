"""Rollback-only project commands on explicitly isolated connector PostgreSQL databases."""

import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import func, insert, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_projects as projects
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.settings import Settings
from yuksalish_api.tables import (
    audit_events,
    module_access_rules,
    project_hub_item_actions,
    project_hub_item_assignees,
    project_hub_items,
    project_hub_people,
    project_hub_projects,
    project_hub_workstreams,
    users,
)


def database_url():
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Dedicated connector PostgreSQL is not configured")
    parsed = make_url(url)
    assert parsed.host in {"localhost", "127.0.0.1", "::1"}
    assert (parsed.database or "").startswith("yuksalish_test_connector")
    return url


def actor(name, role):
    identifier = uuid4()
    return AuthenticatedUser(
        id=identifier,
        username="project-mcp-" + identifier.hex,
        full_name="Synthetic project " + name,
        role=role,
        position_id=None,
        job_title=None,
    )


async def execute(name, ctx, arguments):
    operation = next(tool for tool in projects.TOOLS if tool.name == name)
    if not operation.read_only:
        arguments = {"requestId": str(uuid4()), **arguments}
    return await operation.prepare(arguments).execute(ctx)


@asynccontextmanager
async def scenario():
    url = database_url()
    engine = create_async_engine(url)
    settings = Settings(
        _env_file=None,
        environment="test",
        database_url=url,
        telegram_notifications_mode="off",
    )
    storage = InMemoryObjectStorage()
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                actors = {
                    name: actor(name, role)
                    for name, role in (
                        ("manager", "manager"),
                        ("responsible", "employee"),
                        ("outsider", "manager"),
                        ("admin", "superadmin"),
                    )
                }
                now = datetime.now(UTC)
                for user in actors.values():
                    await connection.execute(
                        insert(users).values(
                            id=user.id,
                            username=user.username,
                            full_name=user.full_name,
                            role=user.role,
                            status="active",
                            created_at=now,
                            updated_at=now,
                        )
                    )
                contexts = {
                    key: ActionContext(connection, user, settings, storage)
                    for key, user in actors.items()
                }
                yield connection, actors, contexts
                assert transaction.is_active, "Project commands must not commit their transaction"
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


async def seed(contexts, actors):
    manager = contexts["manager"]
    project = await execute(
        "create_project",
        manager,
        {
            "project": {
                "code": "SYN-" + uuid4().hex[:10],
                "title": "Synthetic MCP project",
                "description": "Preserve project description",
                "managerUserId": str(actors["manager"].id),
                "responsibleUserIds": [str(actors["responsible"].id)],
                "budget": 1000,
                "currency": "USD",
                "accessStatus": "closed",
            }
        },
    )
    target = {"projectId": project["resourceId"]}
    workstream = await execute(
        "create_project_workstream",
        manager,
        {
            **target,
            "workstream": {
                "title": "Synthetic direction",
                "description": "Preserve direction description",
                "startDate": "2030-01-01",
                "endDate": "2030-02-01",
            },
        },
    )
    item = await execute(
        "create_project_work_item",
        manager,
        {
            **target,
            "item": {
                "workstreamId": workstream["resourceId"],
                "kind": "task",
                "title": "Synthetic work",
                "description": "Preserve item description",
                "budget": 75,
                "assigneeUserIds": [str(actors["responsible"].id)],
            },
        },
    )
    return target, project, workstream, item


@pytest.mark.anyio
@pytest.mark.postgres
async def test_project_mcp_crud_preserves_fields_and_status_history_with_stale_rejection():
    async with scenario() as (connection, actors, contexts):
        target, project, workstream, item = await seed(contexts, actors)
        manager = contexts["manager"]
        edited = await execute(
            "edit_project",
            manager,
            {
                **target,
                "expectedUpdatedAt": project["updatedAt"],
                "changes": {"title": "New project title"},
            },
        )
        assert set(edited) == {"resourceType", "resourceId", "status", "updatedAt"}
        saved = (
            (
                await connection.execute(
                    select(project_hub_projects).where(
                        project_hub_projects.c.id == UUID(project["resourceId"]),
                    )
                )
            )
            .mappings()
            .one()
        )
        assert (saved["budget"], saved["currency"], saved["description"]) == (
            1000,
            "USD",
            "Preserve project description",
        )
        assert (
            await connection.scalar(
                select(project_hub_people.c.user_id).where(
                    project_hub_people.c.project_id == UUID(project["resourceId"]),
                    project_hub_people.c.kind == "responsible",
                )
            )
            == actors["responsible"].id
        )
        with pytest.raises(WorkspaceRepositoryError) as stale_project:
            await execute(
                "edit_project",
                manager,
                {
                    **target,
                    "expectedUpdatedAt": project["updatedAt"],
                    "changes": {"title": "Stale title"},
                },
            )
        assert stale_project.value.status_code == 409
        direction_target = {**target, "workstreamId": workstream["resourceId"]}
        await execute(
            "edit_project_workstream",
            manager,
            {
                **direction_target,
                "expectedUpdatedAt": workstream["updatedAt"],
                "changes": {"title": "New direction title"},
            },
        )
        direction = (
            (
                await connection.execute(
                    select(project_hub_workstreams).where(
                        project_hub_workstreams.c.id == UUID(workstream["resourceId"]),
                    )
                )
            )
            .mappings()
            .one()
        )
        assert direction["end_date"].isoformat() == "2030-02-01"
        assert direction["description"] == "Preserve direction description"
        item_target = {**target, "itemId": item["resourceId"]}
        edited_item = await execute(
            "edit_project_work_item",
            manager,
            {
                **item_target,
                "expectedUpdatedAt": item["updatedAt"],
                "changes": {"title": "New work title"},
            },
        )
        saved_item = (
            (
                await connection.execute(
                    select(project_hub_items).where(
                        project_hub_items.c.id == UUID(item["resourceId"]),
                    )
                )
            )
            .mappings()
            .one()
        )
        assert saved_item["description"] == "Preserve item description"
        assert saved_item["budget"] == 75
        assert saved_item["workstream_id"] == UUID(workstream["resourceId"])
        assert (
            await connection.scalar(
                select(project_hub_item_assignees.c.user_id).where(
                    project_hub_item_assignees.c.item_id == UUID(item["resourceId"]),
                )
            )
            == actors["responsible"].id
        )
        with pytest.raises(WorkspaceRepositoryError) as stale_item:
            await execute(
                "set_project_work_item_status",
                manager,
                {
                    **item_target,
                    "expectedUpdatedAt": item["updatedAt"],
                    "expectedStatus": "planned",
                    "status": "active",
                },
            )
        assert stale_item.value.status_code == 409
        active = await execute(
            "set_project_work_item_status",
            manager,
            {
                **item_target,
                "expectedUpdatedAt": edited_item["updatedAt"],
                "expectedStatus": "planned",
                "status": "active",
            },
        )
        with pytest.raises(WorkspaceRepositoryError) as missing_reason:
            await execute(
                "set_project_work_item_status",
                manager,
                {
                    **item_target,
                    "expectedUpdatedAt": active["updatedAt"],
                    "expectedStatus": "active",
                    "status": "rejected",
                },
            )
        assert missing_reason.value.status_code == 422
        rejected = await execute(
            "set_project_work_item_status",
            manager,
            {
                **item_target,
                "expectedUpdatedAt": active["updatedAt"],
                "expectedStatus": "active",
                "status": "rejected",
                "comment": "Synthetic revision reason",
            },
        )
        with pytest.raises(WorkspaceRepositoryError) as stale_status:
            await execute(
                "set_project_work_item_status",
                manager,
                {
                    **item_target,
                    "expectedUpdatedAt": rejected["updatedAt"],
                    "expectedStatus": "active",
                    "status": "completed",
                },
            )
        assert stale_status.value.status_code == 409
        await execute(
            "set_project_work_item_status",
            manager,
            {
                **item_target,
                "expectedUpdatedAt": rejected["updatedAt"],
                "expectedStatus": "rejected",
                "status": "active",
            },
        )
        actions = (
            (
                await connection.execute(
                    select(project_hub_item_actions)
                    .where(
                        project_hub_item_actions.c.item_id == UUID(item["resourceId"]),
                    )
                    .order_by(project_hub_item_actions.c.created_at)
                )
            )
            .mappings()
            .all()
        )
        assert [(entry["from_status"], entry["to_status"]) for entry in actions] == [
            ("planned", "active"),
            ("active", "rejected"),
            ("rejected", "active"),
        ]
        assert actions[1]["comment"] == "Synthetic revision reason"
        assert {entry["actor_user_id"] for entry in actions} == {actors["manager"].id}
        assert all(event["type"] == "workspace.changed" for event in manager.events)


@pytest.mark.anyio
@pytest.mark.postgres
async def test_project_mcp_keeps_object_module_participant_budget_and_completed_guards():
    async with scenario() as (connection, actors, contexts):
        target, project, workstream, item = await seed(contexts, actors)
        for name, status in (("outsider", 404), ("responsible", 403)):
            with pytest.raises(WorkspaceRepositoryError) as denied:
                await execute(
                    "create_project_workstream",
                    contexts[name],
                    {
                        **target,
                        "workstream": {"title": "Forbidden direction"},
                    },
                )
            assert denied.value.status_code == status
        with pytest.raises(WorkspaceRepositoryError) as no_role:
            await execute(
                "create_project",
                contexts["responsible"],
                {
                    "project": {
                        "code": "SYN-" + uuid4().hex[:10],
                        "title": "Forbidden project",
                        "managerUserId": str(actors["responsible"].id),
                    }
                },
            )
        assert no_role.value.status_code == 403
        with pytest.raises(WorkspaceRepositoryError) as participant:
            await execute(
                "create_project_work_item",
                contexts["manager"],
                {
                    **target,
                    "item": {
                        "workstreamId": workstream["resourceId"],
                        "kind": "task",
                        "title": "Bad participant",
                        "assigneeUserIds": [str(uuid4())],
                    },
                },
            )
        assert participant.value.status_code == 422
        with pytest.raises(WorkspaceRepositoryError) as invalid_deputy:
            await execute(
                "edit_project",
                contexts["manager"],
                {
                    **target,
                    "expectedUpdatedAt": project["updatedAt"],
                    "changes": {"paymentApproverUserIds": [str(actors["responsible"].id)]},
                },
            )
        assert invalid_deputy.value.status_code == 422
        with pytest.raises(WorkspaceRepositoryError) as admin_budget:
            await execute(
                "edit_project",
                contexts["admin"],
                {
                    **target,
                    "expectedUpdatedAt": project["updatedAt"],
                    "changes": {"budget": 1500},
                },
            )
        assert admin_budget.value.status_code == 403
        updated = await execute(
            "edit_project",
            contexts["manager"],
            {
                **target,
                "expectedUpdatedAt": project["updatedAt"],
                "changes": {"budget": 1500},
            },
        )
        budget_actions = await connection.scalar(
            select(func.count())
            .select_from(audit_events)
            .where(
                audit_events.c.target_id == UUID(project["resourceId"]),
                audit_events.c.action == "project_budget.plan_updated",
            )
        )
        assert budget_actions == 1
        completed = await execute(
            "edit_project",
            contexts["manager"],
            {
                **target,
                "expectedUpdatedAt": updated["updatedAt"],
                "changes": {"lifecycleStatus": "completed"},
            },
        )
        assert completed["status"] == "completed"
        for name, fields in (
            ("create_project_workstream", {"workstream": {"title": "Too late"}}),
            (
                "edit_project_workstream",
                {
                    "workstreamId": workstream["resourceId"],
                    "expectedUpdatedAt": workstream["updatedAt"],
                    "changes": {"title": "Too late"},
                },
            ),
            (
                "set_project_work_item_status",
                {
                    "itemId": item["resourceId"],
                    "expectedUpdatedAt": item["updatedAt"],
                    "expectedStatus": "planned",
                    "status": "active",
                },
            ),
        ):
            with pytest.raises(WorkspaceRepositoryError) as finished:
                await execute(name, contexts["manager"], {**target, **fields})
            assert finished.value.status_code == 409
        await connection.execute(
            insert(module_access_rules).values(
                id=uuid4(),
                subject_type="user",
                subject_key=str(actors["manager"].id),
                module_key="project_hub",
                permissions={"view": True},
                created_by_user_id=actors["admin"].id,
                created_at=datetime.now(UTC),
                updated_at=datetime.now(UTC),
            )
        )
        with pytest.raises(HTTPException) as module_denied:
            await execute(
                "edit_project",
                contexts["manager"],
                {
                    **target,
                    "expectedUpdatedAt": completed["updatedAt"],
                    "changes": {"title": "Denied"},
                },
            )
        assert module_denied.value.status_code == 403
        options = await execute("get_project_creation_options", contexts["manager"], {})
        assert options["canCreateProject"] is False and options["people"] == []


@pytest.mark.anyio
@pytest.mark.postgres
async def test_project_lookups_run_in_an_actual_read_only_transaction():
    url = database_url()
    engine = create_async_engine(url)
    settings = Settings(_env_file=None, environment="test", database_url=url)
    try:
        async with engine.connect() as connection:
            connection = await connection.execution_options(isolation_level="REPEATABLE READ")
            await connection.execute(text("SET TRANSACTION READ ONLY"))
            ctx = ActionContext(
                connection, actor("readonly", "superadmin"), settings, InMemoryObjectStorage()
            )
            assert await connection.scalar(text("SHOW transaction_read_only")) == "on"
            search = "Synthetic-never-present-" + uuid4().hex
            people = await execute(
                "get_project_creation_options", ctx, {"search": search, "limit": 30}
            )
            options = await execute("search_project_options", ctx, {"search": search, "limit": 30})
            assert people["people"] == [] and options["projects"] == []
            for name, fields in (
                ("get_project_context", {}),
                ("get_project_workstream_context", {"workstreamId": str(uuid4())}),
                ("get_project_work_item_context", {"itemId": str(uuid4())}),
            ):
                with pytest.raises(WorkspaceRepositoryError) as absent:
                    await execute(name, ctx, {"projectId": str(uuid4()), **fields})
                assert absent.value.status_code == 404
            assert not ctx.events
            await connection.rollback()
    finally:
        await engine.dispose()
