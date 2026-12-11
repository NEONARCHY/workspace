"""Donor facts do not impersonate the internal grant approval workflow."""

import asyncio
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import null, select, update

from test_grants import draft, scenario
from yuksalish_api import grant_registry_service, grant_service
from yuksalish_api.access_control import request_module_action
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.grant_schemas import GrantRegistry, GrantRegistryWrite
from yuksalish_api.grant_tables import grant_events, grant_requests
from yuksalish_api.tables import module_access_rules


@pytest.mark.parametrize("changes", [
    {"budgetAmount": "-1"}, {"budgetAmount": "1.001"}, {"budgetAmount": "1e6"},
    {"budgetAmount": "1000000000000000"}, {"budgetAmount": 1.5},
    {"budgetCurrency": "usd"}, {"submissionDueAt": "2026-12-01T09:00:00"},
    {"stage": "completed"}, {"reason": "   "},
])
def test_registry_validation(changes):
    with pytest.raises(ValidationError):
        GrantRegistryWrite.model_validate({
            "expectedRevision": 1, "reason": "Donor letter", **changes,
        })


def test_exact_amount_and_edit_permission_contract():
    registry = GrantRegistry(budget_amount="999999999999999.99")
    assert registry.model_dump(mode="json", by_alias=True)["budgetAmount"] == "999999999999999.99"
    assert registry.stage is None
    assert request_module_action("/api/v1/grants/id/registry", "PUT") == ("grants", "edit")


@pytest.mark.postgres
def test_registry_rights_terminal_updates_conflicts_and_audit():
    async def run():
        async with scenario() as (connection, actors):
            initiator, assignee, coexecutor, leader, _chair, admin, outsider = actors
            grant = await grant_service.create_grant(
                connection, initiator, draft(assignee, coexecutor),
            )
            grant_id = UUID(grant.id)
            assert grant.registry.stage == "planned"
            assert "update_registry" in grant.allowed_actions
            # A finished preparation record still needs donor facts. Legacy data is unknown.
            await connection.execute(update(grant_requests).where(
                grant_requests.c.id == grant_id,
            ).values(status="completed", registry=null(), workflow_version=1,
                     author_user_id=initiator.id))
            legacy = await grant_service.get_grant(connection, initiator, grant_id)
            assert legacy.registry is None
            payload = GrantRegistryWrite(
                stage="submitted", donor="Test foundation", country="Uzbekistan",
                budget_amount="999999999999999.99", budget_currency="USD",
                expected_revision=grant.revision, reason="Submission confirmation",
            )
            for forbidden in (coexecutor, leader, admin, outsider):
                with pytest.raises(WorkspaceRepositoryError) as denied:
                    await grant_registry_service.update_registry(
                        connection, forbidden, grant_id, payload,
                    )
                assert denied.value.status_code in {403, 404}
            saved = await grant_registry_service.update_registry(
                connection, assignee, grant_id, payload,
            )
            assert saved.status == "completed"
            assert saved.registry.stage == "submitted"
            assert saved.registry.budget_amount == "999999999999999.99"
            assert saved.revision == grant.revision + 1
            assert saved.chat_id == grant.chat_id
            event = (await connection.execute(select(grant_events).where(
                grant_events.c.grant_id == grant_id,
                grant_events.c.action == "registry_updated",
            ))).mappings().one()
            assert "Submission confirmation" in event["text"]
            assert "999999999999999.99" in event["text"]
            assert event["from_status"] == event["to_status"] == "completed"
            with pytest.raises(WorkspaceRepositoryError) as conflict:
                await grant_registry_service.update_registry(
                    connection, assignee, grant_id, payload,
                )
            assert conflict.value.status_code == 409
            # The module edit permission is required even for the designated responsible person.
            await connection.execute(module_access_rules.insert().values(
                id=uuid4(), subject_type="user", subject_key=str(assignee.id),
                module_key="grants", permissions={
                    "view": True, "create": False, "edit": False, "approve": False, "admin": False,
                }, created_by_user_id=admin.id,
                created_at=datetime.now(UTC), updated_at=datetime.now(UTC),
            ))
            with pytest.raises(HTTPException) as denied:
                await grant_registry_service.update_registry(
                    connection, assignee, grant_id,
                    payload.model_copy(update={"expected_revision": saved.revision}),
                )
            assert denied.value.status_code == 403
    asyncio.run(run())
