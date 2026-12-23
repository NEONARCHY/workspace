"""Closed calendar commands reject guesses and preserve native authorization."""

import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, create_autospec
from uuid import uuid4

import pytest
from fastapi import HTTPException
from jsonschema import ValidationError as SchemaValidationError
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncConnection

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_calendar as calendar
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.settings import Settings

TOOLS = {spec.name: spec for spec in calendar.TOOLS}
START = datetime.now(UTC) + timedelta(days=60)


def event():
    return {"title": "Synthetic event", "eventType": "meeting", "attendeeIds": [],
            "startsAt": START.isoformat(), "endsAt": (START + timedelta(hours=1)).isoformat()}


def versioned():
    return {"requestId": str(uuid4()), "eventId": str(uuid4()),
            "expectedUpdatedAt": datetime.now(UTC).isoformat()}


@pytest.mark.parametrize("fields", [
    {"title": " "}, {"startsAt": "2027-01-10T10:00:00"},
    {"endsAt": "2027-01-10T11:00:00"}, {"endsAt": START.isoformat()},
    {"attendeeIds": ["guess"]}, {"attendeeIds": [str(uuid4())] * 2},
    {"organizerUserId": str(uuid4())}, {"status": "cancelled"}, {"eventType": "trip"},
    {"eventType": "task"}, {"projectId": str(uuid4())}, {"workstreamId": str(uuid4())},
    {"projectId": "guess", "workstreamId": str(uuid4())},
    {"audienceScope": "all", "attendeeIds": [str(uuid4())]},
])
def test_create_rejects_ambiguous_forged_and_naive_input(fields):
    with pytest.raises((ValidationError, SchemaValidationError)):
        TOOLS["create_calendar_event"].prepare({
            "requestId": str(uuid4()), "event": {**event(), **fields},
        })


@pytest.mark.parametrize("missing", ["attendeeIds", "startsAt", "endsAt", "eventType"])
def test_creation_requires_explicit_participants_and_time(missing):
    fields = event()
    fields.pop(missing)
    with pytest.raises((ValidationError, SchemaValidationError)):
        TOOLS["create_calendar_event"].prepare({"requestId": str(uuid4()), "event": fields})


@pytest.mark.parametrize("changes", [
    {}, {"title": " "}, {"title": None}, {"description": None}, {"attendeeIds": None},
    {"startsAt": None}, {"startsAt": "2027-01-10T10:00:00"},
    {"endsAt": START.isoformat(), "startsAt": START.isoformat()},
    {"attendeeIds": ["unknown"]}, {"organizerUserId": str(uuid4())},
    {"tripRequestId": str(uuid4())}, {"audienceScope": "all"}, {"status": "cancelled"},
])
def test_changes_are_sparse_but_cannot_erase_required_fields(changes):
    with pytest.raises((ValidationError, SchemaValidationError)):
        TOOLS["update_calendar_event"].prepare({**versioned(), "changes": changes})


def test_schemas_scope_annotations_and_explicit_version():
    for spec in calendar.TOOLS:
        assert spec.scope == "workspace.calendar.write" and spec.module == "calendar"
        assert spec.input_schema["additionalProperties"] is False
        if not spec.read_only:
            assert "requestId" in spec.input_schema["required"]
    assert TOOLS["get_calendar_event_action_context"].read_only
    for name in ("cancel_calendar_event", "respond_to_calendar_invitation"):
        for bad in ({}, {"expectedUpdatedAt": "2027-01-10T10:00:00"}):
            values = versioned()
            values.pop("expectedUpdatedAt")
            with pytest.raises((ValidationError, SchemaValidationError)):
                TOOLS[name].prepare({**values, **bad, **(
                    {"status": "accepted"} if "invitation" in name else {}
                )})
    with pytest.raises((ValidationError, SchemaValidationError)):
        TOOLS["get_calendar_event_action_context"].prepare({
            "eventId": str(uuid4()), "attendeeLimit": 31,
        })
    prepared = TOOLS["update_calendar_event"].prepare({
        **versioned(), "changes": {"color": None, "title": " Retitled "},
    })
    assert prepared.arguments["changes"]["title"] == "Retitled"


@pytest.mark.parametrize("field", [
    "color", "iconKey", "projectId", "workstreamId", "projectItemId",
])
def test_calendar_sparse_fingerprint_distinguishes_omission_from_explicit_null(field):
    arguments = {**versioned(), "changes": {"title": "Synthetic rename"}}
    omitted = TOOLS["update_calendar_event"].prepare(arguments)
    cleared = TOOLS["update_calendar_event"].prepare({
        **arguments, "changes": {"title": "Synthetic rename", field: None},
    })
    assert omitted.arguments["changes"] == {"title": "Synthetic rename"}
    assert cleared.arguments["changes"] == {"title": "Synthetic rename", field: None}
    assert omitted.arguments != cleared.arguments
    assert TOOLS["update_calendar_event"].prepare(arguments).arguments == omitted.arguments


@pytest.mark.parametrize(("name", "arguments"), [
    ("create_calendar_event", {"requestId": str(uuid4()), "event": event()}),
    ("update_calendar_event", {**versioned(), "changes": {"title": "Changed"}}),
    ("cancel_calendar_event", versioned()),
    ("respond_to_calendar_invitation", {**versioned(), "status": "accepted"}),
    ("get_calendar_event_action_context", {"eventId": str(uuid4())}),
])
def test_module_denial_happens_before_reads_writes_or_events(name, arguments):
    async def run():
        connection = create_autospec(AsyncConnection, instance=True)
        ctx = ActionContext(connection, AuthenticatedUser(
            id=uuid4(), username="synthetic", full_name="Synthetic", role="employee",
            position_id=None, job_title=None,
        ), Settings(_env_file=None, environment="test"), InMemoryObjectStorage())
        ctx.require = AsyncMock(side_effect=HTTPException(status_code=403))
        with pytest.raises(HTTPException):
            await TOOLS[name].prepare(arguments).execute(ctx)
        connection.execute.assert_not_called()
        assert ctx.events == []

    asyncio.run(run())
