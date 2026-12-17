"""Real isolated transactions for MCP payment, sickness, leave and trip operations."""

import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from io import BytesIO
from uuid import UUID, uuid4

import pytest
from PIL import Image, ImageDraw
from sqlalchemy import func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api.absence_service import AbsenceError
from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_absence as absence
from yuksalish_api.connector import actions_approvals as payment
from yuksalish_api.connector import actions_trips as trip
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.leave_service import LeaveError, save_deputy_signature
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.project_budget_schemas import BudgetArticleWrite
from yuksalish_api.project_budget_service import add_article
from yuksalish_api.project_hub_schemas import ProjectHubWrite, ProjectWorkstreamWrite
from yuksalish_api.project_hub_service import save_project, save_workstream
from yuksalish_api.settings import Settings
from yuksalish_api.tables import (
    absence_request_actions,
    approval_actions,
    approval_edges,
    approval_nodes,
    approval_requests,
    approval_templates,
    hr_settings,
    leave_request_actions,
    leave_requests,
    positions,
    users,
    workspace_notifications,
)


async def execute(module, name, ctx, arguments):
    operation = next(item for item in module.TOOLS if item.name == name)
    if not operation.read_only:
        arguments = {"requestId": str(uuid4()), **arguments}
    return await operation.prepare(arguments).execute(ctx)


@asynccontextmanager
async def scenario():
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Dedicated test PostgreSQL is not configured")
    parsed = make_url(url)
    assert parsed.host in {"localhost", "127.0.0.1"}
    assert "test" in (parsed.database or "").casefold()
    engine = create_async_engine(url)
    storage = InMemoryObjectStorage()
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                now = datetime.now(UTC)
                actors = {}
                for name, role in [
                    ("employee", "employee"), ("manager", "manager"),
                    ("other", "employee"), ("admin", "superadmin"),
                    ("hr", "employee"), ("deputy", "employee"),
                ]:
                    user_id = uuid4()
                    await connection.execute(insert(users).values(
                        id=user_id, username="mcpqa-" + user_id.hex,
                        full_name="Synthetic " + name, role=role, status="active",
                        created_at=now, updated_at=now,
                    ))
                    actors[name] = AuthenticatedUser(
                        id=user_id, username="mcpqa-" + user_id.hex, full_name="Synthetic " + name,
                        role=role, position_id=None, job_title="Synthetic position",
                    )
                await connection.execute(update(users).where(
                    users.c.id == actors["employee"].id,
                ).values(direct_manager_user_id=actors["manager"].id))
                settings = Settings(
                    _env_file=None, environment="test", database_url=url,
                    telegram_notifications_mode="off",
                )
                contexts = {
                    key: ActionContext(connection, actor, settings, storage)
                    for key, actor in actors.items()
                }
                yield connection, actors, contexts, storage
                assert transaction.is_active, "Domain tools must not commit the transaction"
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()


async def payment_route(connection, actor):
    template_id = uuid4()
    await connection.execute(insert(approval_templates).values(
        id=template_id, template_key="payment", name="Synthetic MCP payment route",
        request_kind="payment", version=2_000_000, status="published", form_schema={},
        created_by_user_id=actor.id, created_at=datetime.now(UTC),
    ))
    for key, kind in [
        ("start", "start"), ("review", "approval"), ("payment", "approval"),
        ("revision", "correction"), ("complete", "end"),
    ]:
        await connection.execute(insert(approval_nodes).values(
            id=uuid4(), template_id=template_id, node_key=key, kind=kind,
            title=key, config={"approverUserId": str(actor.id)},
            position_x=0, position_y=0,
        ))
    for source, target, outcome in [
        ("start", "review", "submit"), ("review", "payment", "approve"),
        ("payment", "complete", "approve"), ("review", "revision", "return"),
        ("revision", "review", "resubmit"),
    ]:
        await connection.execute(insert(approval_edges).values(
            id=uuid4(), template_id=template_id, source_node_key=source,
            target_node_key=target, outcome=outcome, condition={}, sort_order=0,
        ))


@pytest.mark.anyio
@pytest.mark.postgres
async def test_payment_mcp_uses_actor_route_reasons_and_stale_guard():
    async with scenario() as (connection, actors, contexts, _):
        await payment_route(connection, actors["manager"])
        created = await execute(payment, "create_payment_request", contexts["employee"], {
            "payment": {"title": "Synthetic payment", "amount": 123456},
        })
        payment_id = created["resourceId"]
        target = {"paymentRequestId": payment_id}
        owner_options = await execute(
            payment, "get_payment_action_options", contexts["employee"], target,
        )
        assert not any(action["action"] == "approve" for action in owner_options["allowedActions"])
        with pytest.raises(WorkspaceRepositoryError) as hidden:
            await execute(payment, "get_payment_action_options", contexts["other"], target)
        assert hidden.value.status_code == 404
        options = await execute(payment, "get_payment_action_options", contexts["manager"], target)
        assert any(
            action["action"] == "return" and action["requiredFields"] == ["comment"]
            for action in options["allowedActions"]
        )
        base = {**target, "expectedUpdatedAt": options["expectedUpdatedAt"]}
        with pytest.raises(WorkspaceRepositoryError) as denied:
            await execute(payment, "act_on_payment_request", contexts["employee"], {
                **base, "decision": {"action": "approve", "nodeKey": "review"},
            })
        assert denied.value.status_code == 403
        with pytest.raises(WorkspaceRepositoryError) as no_reason:
            await execute(payment, "act_on_payment_request", contexts["manager"], {
                **base, "decision": {"action": "return", "nodeKey": "review"},
            })
        assert no_reason.value.status_code == 422
        approved_stage = await execute(payment, "act_on_payment_request", contexts["manager"], {
            **base, "decision": {"action": "approve", "nodeKey": "review"},
        })
        assert approved_stage["status"] == "running"
        with pytest.raises(WorkspaceRepositoryError) as stale:
            await execute(payment, "act_on_payment_request", contexts["manager"], {
                **base, "decision": {"action": "approve", "nodeKey": "payment"},
            })
        assert stale.value.status_code == 409
        options = await execute(payment, "get_payment_action_options", contexts["manager"], target)
        done = await execute(payment, "act_on_payment_request", contexts["manager"], {
            **target, "expectedUpdatedAt": options["expectedUpdatedAt"],
            "decision": {"action": "approve", "nodeKey": "payment"},
        })
        assert done["status"] == "approved"
        assert await connection.scalar(select(func.count()).select_from(approval_actions).where(
            approval_actions.c.request_id == UUID(payment_id),
        )) == 2
        assert await connection.scalar(select(approval_requests.c.status).where(
            approval_requests.c.id == UUID(payment_id),
        )) == "approved"


@pytest.mark.anyio
@pytest.mark.postgres
async def test_sickness_is_self_service_visible_to_manager_and_audited():
    async with scenario() as (connection, _, contexts, _):
        start = datetime.now(UTC) + timedelta(days=90)
        created = await execute(absence, "create_absence", contexts["employee"], {
            "absence": {
                "kind": "sick_leave", "reason": "Synthetic sick leave",
                "startsAt": start.isoformat(), "endsAt": (start + timedelta(days=2)).isoformat(),
            },
        })
        target = {"absenceId": created["resourceId"]}
        with pytest.raises(WorkspaceRepositoryError) as hidden:
            await execute(absence, "get_absence_action_options", contexts["other"], target)
        assert hidden.value.status_code == 404
        options = await execute(absence, "get_absence_action_options", contexts["manager"], target)
        assert options["allowedActions"] == [{"action": "acknowledge", "requiredFields": []}]
        with pytest.raises(AbsenceError) as invalid:
            await execute(absence, "act_on_absence", contexts["manager"], {
                **target, "expectedUpdatedAt": options["expectedUpdatedAt"],
                "decision": {"action": "approve"},
            })
        assert invalid.value.status_code == 409
        acknowledged = await execute(absence, "act_on_absence", contexts["manager"], {
            **target, "expectedUpdatedAt": options["expectedUpdatedAt"],
            "decision": {"action": "acknowledge"},
        })
        assert acknowledged["status"] == "acknowledged"
        options = await execute(absence, "get_absence_action_options", contexts["employee"], target)
        cancelled = await execute(absence, "act_on_absence", contexts["employee"], {
            **target, "expectedUpdatedAt": options["expectedUpdatedAt"],
            "decision": {"action": "cancel"},
        })
        assert cancelled["status"] == "cancelled"
        assert await connection.scalar(select(func.count()).select_from(
            absence_request_actions,
        ).where(absence_request_actions.c.request_id == UUID(created["resourceId"]))) == 3
        assert await connection.scalar(select(func.count()).select_from(
            workspace_notifications,
        ).where(workspace_notifications.c.entity_id == UUID(created["resourceId"]))) >= 2


@pytest.mark.anyio
@pytest.mark.postgres
async def test_trip_mcp_creates_draft_and_cannot_bypass_new_route():
    async with scenario() as (_, actors, contexts, _):
        start = datetime.now(UTC).date() + timedelta(days=90)
        fields = {
            "purpose": "Regional development workshop and partner coordination meeting",
            "expenseSource": "Approved organizational operating budget",
            "destination": "Synthetic city",
            "startDate": start.isoformat(), "endDate": (start + timedelta(days=2)).isoformat(),
            "employeeIds": [str(actors["employee"].id)],
        }
        with pytest.raises(WorkspaceRepositoryError) as impersonation:
            await execute(trip, "create_trip", contexts["employee"], {
                "trip": {**fields, "employeeIds": [str(actors["other"].id)]},
            })
        assert impersonation.value.status_code == 403
        created = await execute(trip, "create_trip", contexts["employee"], {"trip": fields})
        assert created["status"] == "draft" and created["stage"] == "launch"
        target = {"tripId": created["resourceId"]}
        options = await execute(trip, "get_trip_action_options", contexts["employee"], target)
        assert any(item["action"] == "submit" for item in options["allowedActions"])
        assert not any(item["action"] == "move" for item in options["allowedActions"])
        with pytest.raises(WorkspaceRepositoryError) as bypass:
            await execute(trip, "act_on_trip", contexts["admin"], {
                **target, "expectedUpdatedAt": options["expectedUpdatedAt"],
                "decision": {"action": "move", "targetStage": "approved"},
            })
        assert bypass.value.status_code == 403




@pytest.mark.anyio
@pytest.mark.postgres
async def test_payment_creation_choices_are_bounded_and_use_real_project_access():
    async with scenario() as (connection, actors, contexts, _):
        await payment_route(connection, actors["manager"])
        prefix = "MCP choices " + uuid4().hex[:10]
        projects = []
        for index in range(4):
            projects.append(await save_project(connection, actors["admin"], ProjectHubWrite(
                code=uuid4().hex[:12], title=f"{prefix} {index}",
                manager_user_id=str(actors["admin"].id), access_status="open",
            )))
        hidden = await save_project(connection, actors["admin"], ProjectHubWrite(
            code=uuid4().hex[:12], title=prefix + " private",
            manager_user_id=str(actors["admin"].id), access_status="closed",
        ))
        stream = await save_workstream(connection, actors["admin"], UUID(projects[0].id),
            ProjectWorkstreamWrite(title="Synthetic direction"))
        article = await add_article(connection, actors["admin"], UUID(projects[0].id),
            BudgetArticleWrite(title="Synthetic article", amount="100", currency="UZS"))
        first = await execute(payment, "get_payment_creation_options", contexts["employee"], {
            "search": prefix, "limit": 2,
        })
        assert first["canCreate"] is True
        assert len(first["items"]) <= 2 and first["nextOffset"] == 2
        assert hidden.id not in {row["id"] for row in first["items"]}
        second = await execute(payment, "get_payment_creation_options", contexts["employee"], {
            "search": prefix, "limit": 2, "offset": first["nextOffset"],
        })
        assert len(second["items"]) <= 2
        assert not (
            {row["id"] for row in first["items"]} & {row["id"] for row in second["items"]}
        )
        exact = await execute(payment, "get_payment_creation_options", contexts["employee"], {
            "kind": "workstreams", "projectId": projects[0].id,
        })
        assert exact["items"] == [{
            "id": stream.id, "projectId": projects[0].id, "title": "Synthetic direction",
        }]
        articles = await execute(payment, "get_payment_creation_options", contexts["employee"], {
            "kind": "budget_articles", "projectId": projects[0].id,
        })
        assert articles["items"] == [{
            "id": article.id, "projectId": projects[0].id,
            "title": "Synthetic article", "currency": "UZS",
        }]
        with pytest.raises(WorkspaceRepositoryError) as forbidden:
            await execute(payment, "get_payment_creation_options", contexts["employee"], {
                "kind": "workstreams", "projectId": hidden.id,
            })
        assert forbidden.value.status_code == 404
        await connection.execute(update(approval_nodes).where(
            approval_nodes.c.node_key == "start",
            approval_nodes.c.template_id == (
                select(approval_templates.c.id).where(
                    approval_templates.c.name == "Synthetic MCP payment route",
                ).limit(1).scalar_subquery()
            ),
        ).values(config={"creatorPositionIds": []}))
        denied = await execute(payment, "get_payment_creation_options", contexts["employee"], {})
        assert denied["canCreate"] is False and denied["items"] == []


def signature_image():
    image = Image.new("RGBA", (320, 100), (0, 0, 0, 0))
    ImageDraw.Draw(image).line([(10, 70), (95, 10), (180, 70), (300, 30)], fill="blue", width=4)
    output = BytesIO()
    image.save(output, "PNG")
    return output.getvalue()


@pytest.mark.anyio
@pytest.mark.postgres
async def test_paid_leave_mcp_retains_hr_review_named_deputy_and_real_signature():
    async with scenario() as (connection, actors, contexts, storage):
        # This isolated transaction appoints exactly one synthetic first deputy.
        deputy_positions = select(positions.c.id).where(positions.c.name.ilike("Rais birinchi%"))
        await connection.execute(update(users).where(
            users.c.position_id.in_(deputy_positions),
        ).values(position_id=None))
        position_id = uuid4()
        now = datetime.now(UTC)
        await connection.execute(insert(positions).values(
            id=position_id, name="Rais birinchi MCP " + uuid4().hex[:8],
            is_active=True, sort_order=999, source="manual", aliases=[],
            created_at=now, updated_at=now,
        ))
        await connection.execute(update(users).where(
            users.c.id == actors["deputy"].id,
        ).values(position_id=position_id))
        setting = pg_insert(hr_settings).values(
            id=1, hr_user_id=actors["hr"].id, chair_user_id=actors["admin"].id,
            updated_by_user_id=actors["admin"].id, updated_at=now,
        )
        await connection.execute(setting.on_conflict_do_update(
            index_elements=[hr_settings.c.id], set_={
                "hr_user_id": actors["hr"].id, "chair_user_id": actors["admin"].id,
                "updated_by_user_id": actors["admin"].id, "updated_at": now,
            },
        ))
        start = now.date() + timedelta(days=180)
        end = start + timedelta(days=20)
        created = await execute(absence, "create_leave", contexts["employee"], {
            "leave": {
                "applicationText": "Synthetic paid leave application",
                "startsOn": start.isoformat(), "endsOn": end.isoformat(),
            },
        })
        target = {"leaveId": created["resourceId"]}
        with pytest.raises(WorkspaceRepositoryError) as hidden:
            await execute(absence, "get_leave_action_options", contexts["other"], target)
        assert hidden.value.status_code == 404
        options = await execute(absence, "get_leave_action_options", contexts["hr"], target)
        assert any(item["tool"] == "review_leave_hr" for item in options["allowedActions"])
        reviewed = await execute(absence, "review_leave_hr", contexts["hr"], {
            **target, "decision": {
                "expectedUpdatedAt": options["expectedUpdatedAt"], "action": "approve",
                "startsOn": start.isoformat(), "endsOn": end.isoformat(),
                "workYearStartsOn": (start - timedelta(days=365)).isoformat(),
                "workYearEndsOn": (start - timedelta(days=1)).isoformat(),
                "calendarDays": 21, "paidDays": 21,
                "returnOn": (end + timedelta(days=1)).isoformat(),
                "orderEmployeeName": "Synthetic Employee", "orderJobTitle": "Synthetic Position",
                "orderSignerName": "Synthetic Deputy", "orderNumber": uuid4().hex[:10],
            },
        })
        assert reviewed["status"] == "pending_deputy"
        options = await execute(absence, "get_leave_action_options", contexts["deputy"], target)
        payload = {**target, "decision": {
            "expectedUpdatedAt": options["expectedUpdatedAt"], "action": "approve",
        }}
        with pytest.raises(LeaveError) as no_signature:
            await execute(absence, "review_leave_deputy", contexts["deputy"], payload)
        assert no_signature.value.status_code == 409
        await save_deputy_signature(
            connection, actors["deputy"], storage, signature_image(),
        )
        approved = await execute(absence, "review_leave_deputy", contexts["deputy"], payload)
        assert approved["status"] == "approved"
        row = (await connection.execute(select(leave_requests).where(
            leave_requests.c.id == UUID(created["resourceId"]),
        ))).mappings().one()
        assert row["signed_by_user_id"] == actors["deputy"].id and row["order_key"]
        assert await connection.scalar(select(func.count()).select_from(
            leave_request_actions,
        ).where(leave_request_actions.c.request_id == UUID(created["resourceId"]))) == 3
