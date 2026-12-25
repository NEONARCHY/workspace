"""Real isolated PostgreSQL + OAuth/REST/MCP tests; never use an office database."""

import asyncio
import base64
import hashlib
import json
import os
import re
import secrets
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from io import BytesIO
from urllib.parse import parse_qs, urlsplit
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI, HTTPException, Request, Response
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from pydantic import SecretStr
from reportlab.pdfgen.canvas import Canvas
from sqlalchemy import delete, insert, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api.ai_referent_incoming_access import rules as incoming_rules
from yuksalish_api.auth import load_authenticated_user, require_user
from yuksalish_api.auth_service import encrypt_totp_secret, generate_totp, hash_password
from yuksalish_api.connector import pilot, signature_preview
from yuksalish_api.connector.app import create_connector_app
from yuksalish_api.connector.config import ConnectorSettings, PilotSettings
from yuksalish_api.connector.contracts import (
    ACTION_SCOPES,
    ALL_SCOPES,
    EXTRA_READ_SCOPES,
    MODULE_READ_SCOPES,
    MODULE_TOOLS,
    TOOL_SPECS,
    validator,
)
from yuksalish_api.connector.oauth import digest
from yuksalish_api.connector.pilot import CSRF, PREFIX, Limiter, create_pilot_app
from yuksalish_api.connector.read_model import ConnectorError, excerpt
from yuksalish_api.connector.tables import (
    action_receipts,
    codes,
    grants,
    requests,
    tokens,
    workspace_events,
)
from yuksalish_api.events import WorkspaceEventBus
from yuksalish_api.grant_tables import grant_requests
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.repository import _task_access_row
from yuksalish_api.routers.workspace import router as workspace_router
from yuksalish_api.tables import (
    ai_referent_agents,
    ai_referent_incoming_letters,
    ai_referent_letters,
    approval_requests,
    approval_templates,
    attachments,
    audit_events,
    auth_sessions,
    auth_totp_factors,
    calendar_event_attendees,
    calendar_events,
    chat_members,
    chats,
    employee_efficiency_methodologies,
    hr_settings,
    leave_requests,
    message_receipts,
    messages,
    module_access_rules,
    personal_preferences,
    positions,
    project_document_imports,
    project_hub_projects,
    project_hub_workstreams,
    task_checklist_items,
    task_deadline_requests,
    task_efficiency_events,
    task_participants,
    task_proposals,
    tasks,
    trip_requests,
    users,
    workspace_notification_preferences,
    workspace_notifications,
)

PASSWORD = "Fictional-test-password-not-production"


def test_browser_form_login_preserves_origin_and_rejects_null_or_foreign_origins():
    async def run():
        async with scenario(remote=True, self_service=True) as (
            _,
            client,
            settings,
            _,
            names,
            _,
            _,
            engine,
        ):
            before = await snapshot(engine)
            page = await client.get("/connector/account")
            nonce = re.search(r'name="csrf" value="([^"]+)"', page.text).group(1)
            data = {"csrf": nonce, "username": names["employee"], "password": PASSWORD}
            # HTML form POSTs (unlike fetch CORS mode) send Origin:null under no-referrer.
            # https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy
            form_origin = (
                "null"
                if page.headers.get("referrer-policy") == "no-referrer"
                else settings.connector_issuer
            )
            for origin in (None, "null", "https://untrusted.example.invalid"):
                denied = await client.post(
                    "/connector/login",
                    data=data,
                    headers={"Origin": origin} if origin else {},
                )
                assert denied.status_code == 403
            accepted = await client.post(
                "/connector/login",
                data=data,
                headers={"Origin": form_origin},
            )
            assert accepted.status_code == 303
            account = await client.get(accepted.headers["location"])
            assert account.headers["referrer-policy"] == "same-origin"
            # The same policy applies to authenticated consent/revocation/logout forms.
            csrf = client.cookies.get(CSRF)
            denied = await client.post(
                "/connector/logout",
                data={"csrf": csrf},
                headers={"Origin": "null"},
            )
            assert denied.status_code == 403
            logged_out = await client.post(
                "/connector/logout",
                data={"csrf": csrf},
                headers={"Origin": settings.connector_issuer},
            )
            assert logged_out.status_code == 303
            assert before == await snapshot(engine)

    asyncio.run(run())


@asynccontextmanager
async def scenario(*, remote=False, self_service=False):
    url = os.environ.get("YUKSALISH_CONNECTOR_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Dedicated YUKSALISH_CONNECTOR_TEST_DATABASE_URL is not configured")
    assert (make_url(url).database or "").startswith("yuksalish_test_connector")
    assert make_url(url).host in {"127.0.0.1", "localhost"}
    engine = create_async_engine(url)
    people = {key: uuid4() for key in ["manager", "employee", "other", "admin"]}
    task_ids, event_ids = [uuid4() for _ in range(5)], [uuid4() for _ in range(3)]
    now = datetime.now(UTC)
    methodology = uuid4().hex
    chat_id, message_id = uuid4(), uuid4()
    settings = PilotSettings(
        environment="test",
        database_url=url,
        connector_enabled=True,
        connector_pilot_users=tuple(people.values()),
        connector_client_id="fixture-" + uuid4().hex,
        connector_cursor_key=SecretStr(secrets.token_urlsafe(40)),
        auth_signing_key=SecretStr(secrets.token_urlsafe(40)),
        auth_encryption_key=SecretStr(secrets.token_urlsafe(40)),
    )
    if remote:
        settings = ConnectorSettings(
            **{
                **settings.model_dump(),
                "connector_issuer": "https://workspace-connector.example.invalid",
                "connector_redirect_uri": "https://claude.ai/api/mcp/auth_callback",
                "connector_client_secret": SecretStr(
                    "" if self_service else secrets.token_urlsafe(40)
                ),
                "connector_allowed_users": () if self_service else tuple(people.values()),
                "connector_access_policy": "all_users" if self_service else "selected_users",
                "connector_dynamic_registration": True,
            }
        )
    usernames = {key: f"connector-{user_id.hex}" for key, user_id in people.items()}
    try:
        async with engine.begin() as c:
            await c.execute(
                insert(employee_efficiency_methodologies).values(
                    version=methodology,
                    timezone="Asia/Tashkent",
                    tracking_started_at=now,
                    rules={},
                    created_at=now,
                )
            )
            for key, user_id in people.items():
                await c.execute(
                    insert(users).values(
                        id=user_id,
                        username=usernames[key],
                        full_name=f"Fictional connector {key}",
                        role={"manager": "manager", "admin": "superadmin"}.get(key, "employee"),
                        password_hash=hash_password(PASSWORD),
                        status="active",
                        created_at=now,
                        updated_at=now,
                    )
                )
            await c.execute(
                insert(module_access_rules).values(
                    id=uuid4(),
                    subject_type="user",
                    subject_key=str(people["manager"]),
                    module_key="team_overview",
                    permissions={"view": True},
                    created_by_user_id=people["manager"],
                    created_at=now,
                    updated_at=now,
                )
            )
            for index, task_id in enumerate(task_ids):
                private = index == 2
                await c.execute(
                    insert(tasks).values(
                        id=task_id,
                        title="PRIVATE fixture task"
                        if private
                        else f"Allowed fixture task {index}",
                        description="<p>Fictional description</p><script>do not execute</script>",
                        author_user_id=people["other"] if private else people["manager"],
                        primary_assignee_user_id=people["other"] if private else people["employee"],
                        status="awaiting_review" if index == 0 else "in_progress",
                        priority="urgent" if index == 4 else "normal",
                        result_text="Fictional result",
                        due_at=now + timedelta(days=-1 if index == 1 else 2),
                        created_at=now + timedelta(seconds=index),
                        updated_at=now,
                    )
                )
            await c.execute(
                insert(task_checklist_items).values(
                    id=uuid4(),
                    task_id=task_ids[0],
                    title="Fixture checklist",
                    is_completed=True,
                    sort_order=0,
                    created_by_user_id=people["manager"],
                    created_at=now,
                    updated_at=now,
                )
            )
            await c.execute(
                insert(task_efficiency_events).values(
                    id=uuid4(),
                    task_id=task_ids[0],
                    event_type="result_submitted_for_review",
                    old_value={},
                    new_value={},
                    metadata={},
                    methodology_version=methodology,
                    assignee_user_id=people["employee"],
                    due_at=now + timedelta(days=2),
                    occurred_at=now,
                    actor_user_id=people["employee"],
                    created_at=now,
                )
            )
            await c.execute(
                insert(chats).values(
                    id=chat_id,
                    kind="task",
                    created_by_user_id=people["manager"],
                    created_at=now,
                    updated_at=now,
                )
            )
            await c.execute(
                insert(messages).values(
                    id=message_id,
                    chat_id=chat_id,
                    author_user_id=people["employee"],
                    body="Fictional extension request",
                    created_at=now,
                )
            )
            await c.execute(
                insert(task_deadline_requests).values(
                    id=uuid4(),
                    message_id=message_id,
                    task_id=task_ids[1],
                    requester_user_id=people["employee"],
                    old_due_at=now - timedelta(days=1),
                    proposed_due_at=now + timedelta(days=3),
                    reason="Fictional extension",
                    status="pending",
                    created_at=now,
                )
            )
            await c.execute(
                insert(task_proposals).values(
                    id=uuid4(),
                    creator_user_id=people["employee"],
                    author_user_id=people["manager"],
                    status="pending",
                    payload={
                        "title": "Fictional task proposal",
                        "assigneeId": str(people["employee"]),
                        "dueAt": None,
                    },
                    created_at=now,
                )
            )
            for index, event_id in enumerate(event_ids):
                await c.execute(
                    insert(calendar_events).values(
                        id=event_id,
                        organizer_user_id=people["other"] if index == 2 else people["manager"],
                        title="PRIVATE fixture event"
                        if index == 2
                        else f"Allowed fixture event {index}",
                        description="PRIVATE description never sent",
                        event_type="general",
                        all_day=False,
                        location="Fixture room",
                        status="scheduled",
                        starts_at=now + timedelta(days=index + 1),
                        ends_at=now + timedelta(days=index + 1, hours=1),
                        created_at=now,
                        updated_at=now,
                    )
                )
                await c.execute(
                    insert(calendar_event_attendees).values(
                        event_id=event_id,
                        user_id=people["other"] if index == 2 else people["employee"],
                        status="pending" if index == 0 else "accepted",
                    )
                )
        app = create_connector_app(settings) if remote else create_pilot_app(settings)
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=settings.connector_issuer
            ) as client,
        ):
            yield app, client, settings, people, usernames, task_ids, event_ids, engine
    finally:
        async with engine.begin() as c:
            owned_grants = select(grants.c.id).where(grants.c.user_id.in_(people.values()))
            owned_clients = (
                (
                    await c.execute(
                        select(grants.c.client_id).where(
                            grants.c.user_id.in_(people.values()),
                        )
                    )
                )
                .scalars()
                .all()
            )
            await c.execute(delete(tokens).where(tokens.c.grant_id.in_(owned_grants)))
            await c.execute(delete(workspace_events).where(
                workspace_events.c.grant_id.in_(owned_grants),
            ))
            await c.execute(delete(action_receipts).where(
                action_receipts.c.user_id.in_(people.values()),
            ))
            await c.execute(delete(codes).where(codes.c.grant_id.in_(owned_grants)))
            await c.execute(delete(grants).where(grants.c.user_id.in_(people.values())))
            await c.execute(
                delete(requests).where(
                    requests.c.client_id.in_([*owned_clients, settings.connector_client_id])
                )
            )
            await c.execute(
                delete(audit_events).where(audit_events.c.actor_user_id.in_(people.values()))
            )
            await c.execute(
                delete(auth_sessions).where(auth_sessions.c.user_id.in_(people.values()))
            )
            await c.execute(
                delete(auth_totp_factors).where(auth_totp_factors.c.user_id.in_(people.values()))
            )
            for table in [
                task_deadline_requests,
                task_checklist_items,
                task_efficiency_events,
                task_participants,
            ]:
                await c.execute(delete(table).where(table.c.task_id.in_(task_ids)))
            await c.execute(
                delete(task_proposals).where(task_proposals.c.creator_user_id.in_(people.values()))
            )
            await c.execute(delete(tasks).where(tasks.c.id.in_(task_ids)))
            await c.execute(delete(messages).where(messages.c.id == message_id))
            await c.execute(delete(chats).where(chats.c.id == chat_id))
            await c.execute(
                delete(calendar_event_attendees).where(
                    calendar_event_attendees.c.event_id.in_(event_ids)
                )
            )
            await c.execute(delete(calendar_events).where(calendar_events.c.id.in_(event_ids)))
            await c.execute(
                delete(module_access_rules).where(
                    module_access_rules.c.subject_key.in_(map(str, people.values()))
                )
            )
            await c.execute(delete(users).where(users.c.id.in_(people.values())))
            await c.execute(
                delete(employee_efficiency_methodologies).where(
                    employee_efficiency_methodologies.c.version == methodology
                )
            )
        await engine.dispose()


async def authorize(client, settings, username, scopes, kind="rest"):
    client.cookies.clear()
    verifier = secrets.token_urlsafe(48)
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    )
    start = await client.get(
        "/authorize",
        params={
            "response_type": "code",
            "client_id": settings.connector_client_id,
            "redirect_uri": settings.connector_redirect_uri,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "scope": " ".join(scopes),
            "state": "fixture-state",
            "resource": settings.resource(kind),
        },
    )
    assert start.status_code in {302, 303, 307}
    consent_url = start.headers["location"]
    page = await client.get(consent_url)
    if 'name="username"' in page.text:
        csrf = re.search(r'name="csrf" value="([^"]+)"', page.text).group(1)
        response = await client.post(
            "/connector/login",
            data={
                "csrf": csrf,
                "username": username,
                "password": PASSWORD,
                "requestId": consent_url.rsplit("/", 1)[1],
            },
            headers={"Origin": settings.connector_issuer},
        )
        assert response.status_code == 303
        page = await client.get(response.headers["location"])
    assert "Доступ Claude к Workspace" in page.text
    optional_scopes = MODULE_READ_SCOPES.keys() | ACTION_SCOPES.keys() | EXTRA_READ_SCOPES.keys()
    for scope in optional_scopes & set(scopes):
        checkbox = re.search(r'<input[^>]+value="' + re.escape(scope) + r'"[^>]*>', page.text)
        assert checkbox and "checked" not in checkbox[0]
    response = await client.post(
        "/connector/approve/" + consent_url.rsplit("/", 1)[1],
        data={"csrf": client.cookies.get(CSRF), "scope": scopes},
        headers={"Origin": settings.connector_issuer},
    )
    assert response.status_code == 303
    params = parse_qs(urlsplit(response.headers["location"]).query)
    assert params["state"] == ["fixture-state"]
    assert params["iss"] == [settings.oauth_issuer]
    return {
        "grant_type": "authorization_code",
        "client_id": settings.connector_client_id,
        "code": params["code"][0],
        "code_verifier": verifier,
        "redirect_uri": settings.connector_redirect_uri,
        "resource": settings.resource(kind),
    }


async def grant(client, settings, username, scopes, kind="rest"):
    request = await authorize(client, settings, username, scopes, kind)
    if settings.secure_cookies and settings.connector_client_secret.get_secret_value():
        request["client_secret"] = settings.connector_client_secret.get_secret_value()
    response = await client.post("/token", data=request)
    assert response.status_code == 200
    assert "access_token" in response.json()
    return response.json(), request


async def snapshot(engine, *extra):
    result = {}
    async with engine.connect() as c:
        for table in [
            tasks,
            task_checklist_items,
            task_deadline_requests,
            task_efficiency_events,
            task_participants,
            task_proposals,
            calendar_events,
            calendar_event_attendees,
            workspace_notifications,
            workspace_notification_preferences,
            personal_preferences,
            messages,
            message_receipts,
            *extra,
        ]:
            rows = (await c.execute(select(table))).mappings().all()
            encoded = json.dumps(
                sorted([dict(row) for row in rows], key=str), sort_keys=True, default=str
            )
            result[table.name] = hashlib.sha256(encoded.encode()).hexdigest()
    return result


def test_pilot_rejects_production_and_unbounded_configuration():
    with pytest.raises(ValueError, match="isolated"):
        create_pilot_app(PilotSettings(environment="production"))
    with pytest.raises(ValueError, match="isolated"):
        create_pilot_app(
            PilotSettings(
                environment="test", database_url="postgresql+asyncpg://x:x@192.168.0.119/yuksalish"
            )
        )


def test_text_and_limiter_are_bounded():
    value = excerpt("<p>Sinov</p><script>secret()</script>", 4)
    assert value == {"text": "Sino", "totalChars": 5, "truncated": True}
    limiter = Limiter()
    limiter.check("fixture", maximum=1)
    with pytest.raises(ConnectorError):
        limiter.check("fixture", maximum=1)


def test_oauth_rest_readonly_vertical_slice():
    async def run():
        async with scenario() as (
            _,
            client,
            settings,
            _people,
            names,
            task_ids,
            _event_ids,
            engine,
        ):
            before = await snapshot(engine)
            unauth = await client.get(PREFIX + "/tasks")
            assert unauth.status_code == 401
            assert "/api/v1/assistant" in unauth.headers["www-authenticate"]
            token, request = await grant(client, settings, names["manager"], sorted(ALL_SCOPES))
            headers = {"Authorization": "Bearer " + token["access_token"]}
            for path, schema in [
                ("/me", "MeResponse"),
                ("/overview", "OverviewResponse"),
                ("/tasks", "TaskListResponse"),
                ("/tasks/" + str(task_ids[0]), "TaskResponse"),
                ("/decisions", "DecisionListResponse"),
                ("/calendar/upcoming", "CalendarListResponse"),
            ]:
                response = await client.get(PREFIX + path, headers=headers)
                assert response.status_code == 200, (path, response.status_code)
                validator(schema).validate(response.json())
                assert response.headers["cache-control"] == "private, no-store"
                assert "PRIVATE description" not in response.text
                assert "signatureKey" not in response.text
            queue = (await client.get(PREFIX + "/decisions", headers=headers)).json()["data"][
                "items"
            ]
            assert {item["type"] for item in queue} == {
                "task_result_review",
                "task_deadline_request",
                "task_creation_request",
            }
            assert all(not item["executionAllowed"] for item in queue)
            assert (await client.post("/token", data=request)).status_code == 400
            # No existing product mutation endpoint is mounted at all.
            for path in ["/api/v1/tasks", PREFIX + "/tasks", "/api/v1/approval-requests"]:
                assert (await client.post(path, headers=headers, json={})).status_code in {404, 405}
            assert before == await snapshot(engine)
            # Tokens are persisted only as hashes, never as raw credentials.
            async with engine.connect() as c:
                assert (
                    await c.scalar(
                        select(tokens.c.hash).where(tokens.c.hash == token["access_token"])
                    )
                    is None
                )
                assert await c.scalar(
                    select(tokens.c.hash).where(tokens.c.hash == digest(token["access_token"]))
                )

    asyncio.run(run())


def test_employee_scope_cursor_and_calendar_boundaries():
    async def run():
        async with scenario() as (
            _,
            client,
            settings,
            _people,
            names,
            task_ids,
            _event_ids,
            _engine,
        ):
            token, _ = await grant(client, settings, names["employee"], ["workspace.tasks.read"])
            headers = {"Authorization": "Bearer " + token["access_token"]}
            response = await client.get(PREFIX + "/tasks", headers=headers, params={"limit": 1})
            assert response.status_code == 200
            cursor = response.json()["page"]["nextCursor"]
            assert cursor
            assert (
                await client.get(
                    PREFIX + "/tasks", headers=headers, params={"limit": 1, "cursor": cursor}
                )
            ).status_code == 200
            assert (
                await client.get(
                    PREFIX + "/tasks", headers=headers, params={"limit": 2, "cursor": cursor}
                )
            ).status_code == 400
            assert (
                await client.get(PREFIX + "/tasks/" + str(task_ids[2]), headers=headers)
            ).status_code == 404
            assert (await client.get(PREFIX + "/overview", headers=headers)).status_code == 403
            assert (
                await client.get(PREFIX + "/calendar/upcoming", headers=headers)
            ).status_code == 403
            assert (
                await client.get(PREFIX + "/tasks", headers=headers, params={"limit": 51})
            ).status_code == 422
            assert (
                await client.get(PREFIX + "/tasks?limit=1&limit=2", headers=headers)
            ).status_code == 422
            assert (await client.get(PREFIX + "/tasks?access_token=not-a-token")).status_code == 400
            assert (
                "PRIVATE fixture" not in (await client.get(PREFIX + "/tasks", headers=headers)).text
            )
            calendar_token, _ = await grant(
                client,
                settings,
                names["employee"],
                ["workspace.decisions.read", "workspace.calendar.read"],
            )
            calendar_headers = {"Authorization": "Bearer " + calendar_token["access_token"]}
            queue = await client.get(PREFIX + "/decisions", headers=calendar_headers)
            assert queue.status_code == 200
            assert [item["type"] for item in queue.json()["data"]["items"]] == [
                "calendar_invitation"
            ]
            assert queue.json()["data"]["coverage"]["task_result_review"] == "scope_missing"
            assert (
                await client.get(
                    PREFIX + "/decisions?type=task_result_review", headers=calendar_headers
                )
            ).status_code == 403
            assert (
                "PRIVATE"
                not in (
                    await client.get(PREFIX + "/calendar/upcoming", headers=calendar_headers)
                ).text
            )
            # A new grant cannot reuse an old grant's cursor, even for the same user.
            assert (
                await client.get(
                    PREFIX + "/tasks",
                    headers=calendar_headers,
                    params={"limit": 1, "cursor": cursor},
                )
            ).status_code == 403
            other_token, _ = await grant(
                client, settings, names["employee"], ["workspace.tasks.read"]
            )
            assert (
                await client.get(
                    PREFIX + "/tasks",
                    headers={"Authorization": "Bearer " + other_token["access_token"]},
                    params={"limit": 1, "cursor": cursor},
                )
            ).status_code == 400

    asyncio.run(run())


def test_pkce_resource_rotation_revocation_and_csrf():
    async def run():
        async with scenario() as (
            _,
            client,
            settings,
            _people,
            names,
            _task_ids,
            _event_ids,
            engine,
        ):
            code_request = await authorize(
                client, settings, names["manager"], ["workspace.tasks.read", "offline_access"]
            )
            bad = {**code_request, "code_verifier": secrets.token_urlsafe(48)}
            assert (await client.post("/token", data=bad)).status_code == 400
            bad = {**code_request, "resource": settings.resource("mcp")}
            assert (await client.post("/token", data=bad)).status_code == 400
            response = await client.post("/token", data=code_request)
            assert response.status_code == 200
            old = response.json()
            refresh_request = {
                "grant_type": "refresh_token",
                "refresh_token": old["refresh_token"],
                "client_id": settings.connector_client_id,
                "resource": settings.resource("rest"),
            }
            assert (
                await client.post(
                    "/token", data={**refresh_request, "scope": "workspace.tasks.write"}
                )
            ).status_code == 400
            refreshed = await client.post("/token", data=refresh_request)
            assert refreshed.status_code == 200
            assert (await client.post("/token", data=refresh_request)).status_code == 400
            for value in [old, refreshed.json()]:
                assert (
                    await client.get(
                        PREFIX + "/tasks",
                        headers={"Authorization": "Bearer " + value["access_token"]},
                    )
                ).status_code == 401
            fresh, _ = await grant(client, settings, names["manager"], ["workspace.tasks.read"])
            async with engine.connect() as c:
                grant_id = await c.scalar(
                    select(tokens.c.grant_id).where(tokens.c.hash == digest(fresh["access_token"]))
                )
            forbidden = await client.post(
                f"/connector/grants/{grant_id}/revoke",
                data={"csrf": "wrong"},
                headers={"Origin": settings.connector_issuer},
            )
            assert forbidden.status_code == 403
            assert (
                await client.post(
                    f"/connector/grants/{grant_id}/revoke",
                    data={"csrf": client.cookies.get(CSRF)},
                    headers={"Origin": "https://other.example.invalid"},
                )
            ).status_code == 403
            assert (
                await client.post(
                    f"/connector/grants/{grant_id}/revoke",
                    data={"csrf": client.cookies.get(CSRF)},
                    headers={"Origin": settings.connector_issuer},
                )
            ).status_code == 303
            assert (
                await client.get(
                    PREFIX + "/tasks", headers={"Authorization": "Bearer " + fresh["access_token"]}
                )
            ).status_code == 401

    asyncio.run(run())


def test_mcp_sdk_tools_and_audience():
    async def run():
        async with scenario() as (
            _,
            client,
            settings,
            _people,
            names,
            task_ids,
            _event_ids,
            _engine,
        ):
            legacy_scopes = (
                ALL_SCOPES - MODULE_READ_SCOPES.keys()
                - ACTION_SCOPES.keys() - EXTRA_READ_SCOPES.keys()
            )
            token, _ = await grant(client, settings, names["manager"], sorted(legacy_scopes), "mcp")
            assert (
                await client.get(
                    PREFIX + "/tasks", headers={"Authorization": "Bearer " + token["access_token"]}
                )
            ).status_code == 401
            assert (await client.post("/mcp", json={})).status_code == 401
            client.headers["Authorization"] = "Bearer " + token["access_token"]
            async with (
                streamable_http_client(settings.resource("mcp"), http_client=client) as (
                    reader,
                    writer,
                    _,
                ),
                ClientSession(reader, writer) as session,
            ):
                await session.initialize()
                tools = await session.list_tools()
                assert {tool.name for tool in tools.tools} == {
                    "get_overview",
                    "get_decision_queue",
                    "list_tasks",
                    "get_task",
                    "get_upcoming_meetings",
                }
                task_tool = next(tool for tool in tools.tools if tool.name == "list_tasks")
                # Claude needs visible root properties to infer numeric parameters reliably.
                assert task_tool.inputSchema["properties"]["limit"]["type"] == "integer"
                assert task_tool.inputSchema["additionalProperties"] is False
                page = await session.call_tool("list_tasks", {"limit": 1})
                assert not page.isError
                validator("TaskListResponse").validate(page.structuredContent)
                for invalid in ({"limit": "1"}, {"limit": 51}, {"unknown": True}):
                    rejected = await session.call_tool("list_tasks", invalid)
                    assert rejected.isError
                response = await session.call_tool("get_task", {"taskId": str(task_ids[0])})
                assert not response.isError
                validator("TaskResponse").validate(response.structuredContent)
                denied = await session.call_tool("approve_payment", {})
                assert denied.isError
                no_consent = await session.call_tool("list_payment_requests", {})
                assert no_consent.isError and "insufficient_scope" in str(no_consent.content)

    asyncio.run(run())


@asynccontextmanager
async def module_records(engine, people):
    now = datetime.now(UTC)
    day = now.date() + timedelta(days=2)
    cleanup = []
    hr_row = None
    employee, manager, admin = (people[key] for key in ("employee", "manager", "admin"))
    tag = uuid4().hex[:12]
    marker = "NEVER_EXPORT_connector_fixture"
    records = {name: [] for name in (
        "payments", "projects", "project_workstreams", "referent_letters", "referent_incoming",
        "chats", "chat_messages", "trips", "leaves", "grants",
    )}
    try:
        async with engine.begin() as c:
            async def seed(table, **fields):
                await c.execute(insert(table).values(**fields))
                cleanup.append(delete(table).where(*(
                    key == fields[key.name] for key in table.primary_key.columns
                )))

            async def record(tool, table, **fields):
                record_id = uuid4()
                await seed(table, id=record_id, **fields)
                records[tool].append(str(record_id))
                return record_id

            for module in sorted({module for _, module in MODULE_TOOLS.values()}):
                await seed(
                    module_access_rules, id=uuid4(), subject_type="user", subject_key=str(employee),
                    module_key=module, permissions={"view": True}, created_by_user_id=admin,
                    created_at=now, updated_at=now,
                )
            position = uuid4()
            await seed(positions, id=position, name=f"Rais birinchi QA {tag}", is_active=True,
                       created_at=now, updated_at=now)
            await c.execute(update(users).where(users.c.id == manager).values(position_id=position))
            hr_row = (await c.execute(select(hr_settings).where(hr_settings.c.id == 1))).mappings(
            ).one_or_none()
            hr = pg_insert(hr_settings).values(id=1, hr_user_id=admin, updated_at=now)
            await c.execute(hr.on_conflict_do_update(
                index_elements=[hr_settings.c.id], set_={"hr_user_id": admin, "updated_at": now},
            ))
            await seed(
                ai_referent_agents, agent_id=tag, display_name="QA", last_seen_at=now,
                created_at=now, updated_at=now,
            )
            await seed(
                incoming_rules, user_id=employee, mode="assigned", updated_at=now,
                responsibles=[{"agentId": tag, "externalId": "seen"}],
                updated_by_user_id=admin,
            )
            template = uuid4()
            await seed(
                approval_templates, id=template, template_key=f"fixture-{tag}", name="QA",
                request_kind="payment", version=1, status="draft", form_schema={},
                created_by_user_id=admin, created_at=now,
            )
            dates = {"created_at": now, "updated_at": now}
            for owner, key in ((employee, "seen"), (people["other"], "hidden")):
                title = f"Connector {tag} {key}"
                await record(
                    "payments", approval_requests, title=title, template_id=template,
                    requester_user_id=owner, responsible_user_id=owner, status="approved",
                    active_node_keys=[], actor_overrides={}, **dates,
                    payload={"number": f"101{key}", "amount": 12500, "source_account": marker},
                )
                project_id = await record(
                    "projects", project_hub_projects, code=f"{tag}-{key}", title=title,
                    manager_user_id=owner, created_by_user_id=owner, **dates,
                )
                await record(
                    "project_workstreams", project_hub_workstreams, project_id=project_id,
                    title=title, created_by_user_id=owner, **dates,
                )
                await record(
                    "referent_letters", ai_referent_letters, subject=title,
                    recipient_organization="QA", recipient_address=marker, status="draft",
                    source="workspace", route="exat", created_by_user_id=owner, **dates,
                )
                await record(
                    "referent_incoming", ai_referent_incoming_letters, agent_id=tag,
                    external_id=key,
                    sequence_number=key, responsible_external_id=key, responsible_user_id=employee,
                    subject=title, source="exat", status="platform_submitted", revision=1,
                    payload_sha256="a" * 64, **dates,
                )
                chat_id = await record(
                    "chats", chats, kind="group", title=title, created_by_user_id=owner, **dates,
                )
                await seed(
                    chat_members, chat_id=chat_id, user_id=owner, joined_at=now,
                    history_visible_from=now - timedelta(hours=1), member_role="owner",
                )
                await record(
                    "chat_messages", messages, chat_id=chat_id, author_user_id=owner, body=title,
                    created_at=now,
                )
                if owner == employee:
                    for sent, deleted_at in ((now - timedelta(hours=2), None), (now, now)):
                        await seed(messages, id=uuid4(), chat_id=chat_id, author_user_id=owner,
                                   body=marker, created_at=sent, deleted_at=deleted_at)
                trip_id = await record(
                    "trips", trip_requests, requester_user_id=owner, workflow_version=3,
                    purpose=marker, destination=title, start_date=day, end_date=day,
                    stage="approved", status="approved", **dates,
                )
                if key == "hidden":
                    hidden_event = uuid4()
                    await seed(
                        calendar_events, id=hidden_event, organizer_user_id=owner, title=marker,
                        event_type="trip", status="scheduled", all_day=True,
                        trip_request_id=trip_id,
                        starts_at=now + timedelta(days=2), ends_at=now + timedelta(days=3), **dates,
                    )
                await record(
                    "leaves", leave_requests, requester_user_id=owner, application_text=marker,
                    application_key=f"{tag}/{key}", application_sha256="b" * 64,
                    requested_starts_on=day, requested_ends_on=day, status="pending_hr", **dates,
                )
                await record(
                    "grants", grant_requests, creation_hash=uuid4().hex * 2, title=title,
                    description="QA", author_user_id=owner, initiator_user_id=owner,
                    assignee_id=owner, co_assignee_ids=[], leader_user_id=manager,
                    chair_user_id=admin, due_at=now + timedelta(days=5), status="in_progress",
                    revision=1, checklist=[], result_text=marker, **dates,
                )
            await record(
                "payments", approval_requests, title=f"Connector {tag} another",
                template_id=template,
                requester_user_id=employee, responsible_user_id=employee, status="approved",
                active_node_keys=[], actor_overrides={}, payload={"amount": 8750}, **dates,
            )
        yield records, str(hidden_event), tag, marker
    finally:
        async with engine.begin() as c:
            await c.execute(update(users).where(users.c.id == manager).values(position_id=None))
            if hr_row is None:
                await c.execute(delete(hr_settings).where(hr_settings.c.id == 1))
            else:
                await c.execute(update(hr_settings).where(hr_settings.c.id == 1).values(**hr_row))
            for statement in reversed(cleanup):
                await c.execute(statement)


def test_mcp_opt_in_modules_share_live_workspace_visibility():
    async def run():
        async with (
            scenario() as (_, client, settings, people, names, _, event_ids, engine),
            module_records(engine, people) as (records, hidden_event, tag, marker),
        ):
            token, _ = await grant(
                client, settings, names["employee"],
                sorted(ALL_SCOPES - ACTION_SCOPES.keys() - EXTRA_READ_SCOPES.keys()), "mcp",
            )
            client.headers["Authorization"] = "Bearer " + token["access_token"]
            business = (
                approval_requests, project_hub_projects, project_hub_workstreams,
                ai_referent_letters, ai_referent_incoming_letters, chats, chat_members,
                trip_requests, leave_requests, grant_requests,
            )
            before = await snapshot(engine, *business)
            async with (
                streamable_http_client(settings.resource("mcp"), http_client=client) as (
                    reader, writer, _,
                ),
                ClientSession(reader, writer) as session,
            ):
                await session.initialize()
                new_tools = {name for name, _, _, method in TOOL_SPECS if method in MODULE_TOOLS}
                tools = (await session.list_tools()).tools
                assert new_tools <= {tool.name for tool in tools}
                assert all(tool.annotations.readOnlyHint for tool in tools)
                for tool, schema, _, method in TOOL_SPECS:
                    if tool not in new_tools:
                        continue
                    arguments = {
                        "chat_messages": {"chatId": records["chats"][0]},
                        "project_workstreams": {"projectId": records["projects"][0]},
                    }.get(method, {})
                    answer = await session.call_tool(tool, arguments)
                    assert not answer.isError, (tool, answer.content)
                    body = answer.structuredContent
                    validator(schema).validate(body)
                    assert marker not in json.dumps(body)
                    if method == "calendar_history":
                        expected = {str(event_id) for event_id in event_ids}
                        assert expected <= {item["id"] for item in body["data"]}
                        assert hidden_event not in {item["id"] for item in body["data"]}
                        continue
                    expected = {records[method][0]}
                    if method == "grants":
                        # A grant participant can read the register, including the other grant.
                        expected.update(records[method])
                    if method == "payments":
                        expected.add(records[method][2])
                        payment = next(
                            item for item in body["data"] if item["id"] == records[method][0]
                        )
                        assert payment["amount"] == "12500" and payment["number"] == "101seen"
                    assert {item["id"] for item in body["data"]} == expected, tool

                for tool, arguments in (
                    ("list_chat_messages", {"chatId": records["chats"][1]}),
                    ("list_project_workstreams", {"projectId": records["projects"][1]}),
                ):
                    denied = await session.call_tool(tool, arguments)
                    assert denied.isError and "not_found" in str(denied.content)
                args = {"q": tag, "limit": 1}
                first = (await session.call_tool("list_payment_requests", args)).structuredContent
                assert first["page"]["hasMore"]
                args["cursor"] = first["page"]["nextCursor"]
                second = (await session.call_tool("list_payment_requests", args)).structuredContent
                assert {first["data"][0]["id"], second["data"][0]["id"]} == {
                    records["payments"][0], records["payments"][2],
                }
                invalid = await session.call_tool("list_projects", args)
                assert invalid.isError and "invalid_cursor" in str(invalid.content)
                assert await snapshot(engine, *business) == before
                async with engine.begin() as c:
                    await c.execute(
                        update(module_access_rules).where(
                            module_access_rules.c.subject_key == str(people["employee"]),
                            module_access_rules.c.module_key == "payment_requests",
                        ).values(permissions={"view": False})
                    )
                assert "list_payment_requests" not in {
                    tool.name for tool in (await session.list_tools()).tools
                }
                denied = await session.call_tool("list_payment_requests", {})
                assert denied.isError and "permission_denied" in str(denied.content)

    asyncio.run(run())


def test_mcp_signature_original_requires_separate_consent_and_current_assignment(monkeypatch):
    async def run():
        content = b"synthetic DOCX contents"
        storage = InMemoryObjectStorage()
        await storage.put("fixture/signature-docx", content, "application/octet-stream")
        monkeypatch.setattr(pilot, "InMemoryObjectStorage", lambda: storage)
        pdf = BytesIO()
        canvas = Canvas(pdf)
        for page in (1, 2):
            canvas.drawString(40, 600, f"Original page {page}")
            canvas.showPage()
        canvas.save()

        async def convert(_settings, _name, original):
            assert original == content
            return Response(pdf.getvalue())

        async def render_page(_pdf, page):
            return jpeg if page == 2 else b"\xff\xd8first-page"

        jpeg = b"\xff\xd8second-page"
        monkeypatch.setattr(signature_preview, "render_word_pdf", convert)
        monkeypatch.setattr(signature_preview, "page_image", render_page)
        async with scenario(remote=True) as (_, client, settings, people, names, _, _, engine):
            letter, attachment = uuid4(), uuid4()
            now = datetime.now(UTC)
            async with engine.begin() as c:
                await c.execute(insert(module_access_rules).values(
                    id=uuid4(), subject_type="user", subject_key=str(people["employee"]),
                    module_key="ai_referent", permissions={"view": True, "approve": True},
                    created_at=now, updated_at=now,
                ))
                await c.execute(insert(ai_referent_letters).values(
                    id=letter, subject="Synthetic approval", recipient_organization="",
                    recipient_address="", note="", route="exat", source="workspace",
                    workflow_kind="sign_only", status="pending_review", revision=2,
                    created_by_user_id=people["manager"], reviewer_user_id=people["employee"],
                    created_at=now, updated_at=now,
                ))
                await c.execute(insert(attachments).values(
                    id=attachment, owner_type="ai_referent_letter", owner_id=letter,
                    file_name="original.docx", content_type="application/octet-stream",
                    byte_size=len(content), sha256=hashlib.sha256(content).hexdigest(),
                    document_role="primary", storage_key="fixture/signature-docx",
                    uploaded_by_user_id=people["manager"], created_at=now,
                ))
            try:
                args = {"letterId": str(letter), "expectedRevision": 2, "page": 2}
                for permitted in (False, True):
                    scopes = ["workspace.identity.read", "workspace.referent.signatures.read"]
                    if permitted:
                        scopes.append(signature_preview.SCOPE)
                    token, _ = await grant(client, settings, names["employee"], scopes, "mcp")
                    client.headers["Authorization"] = "Bearer " + token["access_token"]
                    async with (
                        streamable_http_client(settings.resource("mcp"), http_client=client) as (
                            reader, writer, _,
                        ),
                        ClientSession(reader, writer) as session,
                    ):
                        await session.initialize()
                        tools = (await session.list_tools()).tools
                        names_to_tools = {tool.name: tool for tool in tools}
                        view = await session.call_tool(signature_preview.TOOL_NAME, args)
                        if not permitted:
                            assert signature_preview.TOOL_NAME not in names_to_tools
                            assert view.isError and "insufficient_scope" in str(view.content)
                            assert not (await session.list_resources()).resources
                            continue
                        assert names_to_tools[signature_preview.TOOL_NAME].meta["ui"] == {
                            "resourceUri": signature_preview.UI_URI,
                        }
                        [resource] = (await session.list_resources()).resources
                        assert str(resource.uri) == signature_preview.UI_URI
                        [html] = (await session.read_resource(resource.uri)).contents
                        assert html.mimeType == signature_preview.UI_MIME
                        assert "ui/notifications/tool-result" in html.text
                        assert not view.isError and view.structuredContent["pageCount"] == 2
                        assert view.structuredContent["text"].strip() == "Original page 2"
                        assert base64.b64decode(view.meta["pageJpeg"]) == jpeg
                        assert "pageJpeg" not in view.structuredContent
                        assert "fixture/signature-docx" not in str(view)
                        stale = await session.call_tool(
                            signature_preview.TOOL_NAME, {**args, "expectedRevision": 1},
                        )
                        assert stale.isError and "workspace_409" in str(stale.content)
                        async with engine.begin() as c:
                            assert await c.scalar(select(ai_referent_letters.c.status).where(
                                ai_referent_letters.c.id == letter,
                            )) == "pending_review"
                            await c.execute(update(ai_referent_letters).where(
                                ai_referent_letters.c.id == letter,
                            ).values(reviewer_user_id=people["manager"]))
                        denied = await session.call_tool(signature_preview.TOOL_NAME, args)
                        assert denied.isError and "workspace_404" in str(denied.content)
            finally:
                async with engine.begin() as c:
                    await c.execute(delete(attachments).where(attachments.c.id == attachment))
                    await c.execute(delete(ai_referent_letters).where(
                        ai_referent_letters.c.id == letter,
                    ))

    asyncio.run(run())


def test_mcp_files_share_workspace_permissions_and_targeted_uploads():
    async def run():
        async with (
            scenario() as (app, client, settings, people, names, tasks, _, engine),
            module_records(engine, people) as (records, _, _, _),
        ):
            project, hidden_project = records["projects"]
            archive_id, archived_file_id = uuid4(), uuid4()
            archived_text = b"Published project source"
            archive_key = f"private-fixture/{archived_file_id}"
            storage = app.state.object_storage
            await storage.put(archive_key, archived_text, "text/plain")
            async with engine.begin() as connection:
                rule = (
                    module_access_rules.c.subject_key == str(people["employee"]),
                    module_access_rules.c.module_key == "project_hub",
                )
                await connection.execute(update(module_access_rules).where(*rule).values(
                    permissions={"view": True, "edit": True},
                ))
                await connection.execute(insert(project_document_imports).values(
                    id=archive_id, project_id=UUID(project), state="published", revision=1,
                    created_by_user_id=people["employee"], content={},
                    documents=[{
                        "id": str(archived_file_id), "name": "archive.txt",
                        "mime_type": "text/plain",
                        "storage_key": archive_key, "size": len(archived_text),
                    }],
                    created_at=datetime.now(UTC), updated_at=datetime.now(UTC),
                ))

            web = FastAPI()
            web.include_router(workspace_router, prefix="/api/v1")
            web.state.settings = settings
            web.state.database_engine = engine
            web.state.event_bus = WorkspaceEventBus()
            web.state.object_storage = storage

            async def fixture_user(request: Request):
                role = request.headers.get("x-fixture-user")
                if role not in {"employee", "other"}:
                    raise HTTPException(401)
                async with engine.connect() as connection:
                    return await load_authenticated_user(connection, people[role])

            web.dependency_overrides[require_user] = fixture_user
            task_args = {"ownerType": "task", "ownerId": str(tasks[0])}
            project_args = {"ownerType": "project", "ownerId": project}
            scopes = ["workspace.tasks.read", "workspace.projects.read"]
            payload = "Текст тестового вложения".encode()
            browser_project_path = f"/api/v1/work-item-files/project/{project}"
            try:
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=web), base_url=settings.connector_issuer,
                ) as browser:
                    assert (await browser.get(browser_project_path)).status_code == 401
                    browser.headers["x-fixture-user"] = "employee"
                    for args in (task_args, project_args):
                        owner_type, owner_id = args["ownerType"], args["ownerId"]
                        upload = await browser.put(
                            f"/api/v1/attachments/{owner_type}/{owner_id}",
                            params={"fileName": "report.txt"}, content=payload,
                            headers={"content-type": "text/plain"},
                        )
                        assert upload.status_code == 201, upload.text
                        args["fileId"] = upload.json()["id"]
                    path = f'{browser_project_path}/{project_args["fileId"]}'
                    for denied in (f'{browser_project_path}/{task_args["fileId"]}',
                                   f"/api/v1/work-item-files/project/{hidden_project}"):
                        assert (await browser.get(denied)).status_code == 404
                    downloaded = await browser.get(path)
                    assert downloaded.content == payload
                    assert downloaded.headers["cache-control"] == "private, no-store"
                    assert downloaded.headers["content-disposition"].startswith("attachment;")
                    assert (await browser.get(
                        f"{browser_project_path}/{archived_file_id}",
                    )).content == archived_text
                    assert (await browser.get(path, headers={"x-fixture-user": "other"})
                            ).status_code in (403, 404)

                for consent in ([], ["workspace.files.read", "workspace.files.upload"]):
                    token, _ = await grant(
                        client, settings, names["employee"], scopes + consent, "mcp",
                    )
                    client.headers["Authorization"] = "Bearer " + token["access_token"]
                    async with (
                        streamable_http_client(settings.resource("mcp"), http_client=client) as (
                            reader, writer, _,
                        ),
                        ClientSession(reader, writer) as session,
                    ):
                        await session.initialize()
                        tool_names = {tool.name for tool in (await session.list_tools()).tools}
                        tools = {
                            "list_workspace_files", "read_workspace_file",
                            "open_workspace_file_upload",
                        }
                        assert (tool_names & tools) == (tools if consent else set())
                        file_read = await session.call_tool("read_workspace_file", task_args)
                        if not consent:
                            assert file_read.isError
                            continue
                        assert not file_read.isError, file_read.content
                        info = file_read.structuredContent
                        validator("WorkspaceFileResponse").validate(info)
                        assert info["data"]["text"] == payload.decode()
                        link = urlsplit(info["data"]["file"]["downloadUrl"])
                        assert link.netloc == urlsplit(settings.connector_issuer).netloc
                        assert not link.query
                        assert parse_qs(link.fragment)["fileId"] == [task_args["fileId"]]
                        project_owner = {k: v for k, v in project_args.items() if k != "fileId"}
                        files = await session.call_tool("list_workspace_files", project_owner)
                        assert not files.isError, files.content
                        validator("WorkspaceFileListResponse").validate(files.structuredContent)
                        names_in_project = [
                            row["name"] for row in files.structuredContent["data"]["items"]
                        ]
                        assert names_in_project == ["archive.txt", "report.txt"]
                        assert archive_key not in json.dumps(files.structuredContent)
                        mismatch = await session.call_tool(
                            "read_workspace_file", {**project_owner, "fileId": task_args["fileId"]},
                        )
                        assert mismatch.isError and "workspace_404" in str(mismatch.content)
                        for args in (project_owner, {
                            k: v for k, v in task_args.items() if k != "fileId"
                        }):
                            opened = await session.call_tool("open_workspace_file_upload", args)
                            assert not opened.isError, opened.content
                            data = opened.structuredContent["data"]
                            assert parse_qs(urlsplit(data["uploadUrl"]).fragment) == {
                                "workspaceFiles": ["upload"], "ownerType": [args["ownerType"]],
                                "ownerId": [args["ownerId"]],
                            }
                        async with engine.begin() as connection:
                            await connection.execute(update(module_access_rules).where(
                                *rule,
                            ).values(permissions={"view": True, "edit": False}))
                        denied = await session.call_tool(
                            "open_workspace_file_upload", project_owner,
                        )
                        assert denied.isError and "permission_denied" in str(denied.content)
            finally:
                async with engine.begin() as connection:
                    await connection.execute(delete(attachments).where(
                        attachments.c.owner_id.in_([tasks[0], UUID(project)]),
                    ))
                    await connection.execute(delete(project_document_imports).where(
                        project_document_imports.c.id == archive_id,
                    ))

    asyncio.run(run())


def test_live_permissions_roles_and_disable():
    async def run():
        async with scenario() as (app, client, settings, people, names, ids, _, engine):
            token, _ = await grant(client, settings, names["manager"], sorted(ALL_SCOPES))
            headers = {"Authorization": "Bearer " + token["access_token"]}
            # The manager role alone must not read an unrelated employee's task.
            async with engine.begin() as c:
                await c.execute(
                    update(tasks).where(tasks.c.id == ids[0]).values(author_user_id=people["other"])
                )
            assert (
                await client.get(PREFIX + "/tasks/" + str(ids[0]), headers=headers)
            ).status_code == 404
            queue = (await client.get(PREFIX + "/decisions", headers=headers)).json()["data"][
                "items"
            ]
            assert not any(x["type"] == "task_result_review" for x in queue)
            # A role change affects the very same token immediately.
            async with engine.begin() as c:
                await c.execute(
                    update(users).where(users.c.id == people["manager"]).values(role="employee")
                )
            assert (
                await client.get(PREFIX + "/tasks/" + str(ids[2]), headers=headers)
            ).status_code == 404
            assert (await client.get(PREFIX + "/overview", headers=headers)).status_code == 403
            async with engine.begin() as c:
                await c.execute(
                    insert(module_access_rules).values(
                        id=uuid4(),
                        subject_type="user",
                        subject_key=str(people["manager"]),
                        module_key="tasks",
                        permissions={"view": False},
                        created_by_user_id=people["manager"],
                        created_at=datetime.now(UTC),
                        updated_at=datetime.now(UTC),
                    )
                )
            assert (await client.get(PREFIX + "/tasks", headers=headers)).status_code == 403
            settings.connector_enabled = False
            assert (await client.get(PREFIX + "/tasks", headers=headers)).json()["error"][
                "code"
            ] == "connector_disabled"
            settings.connector_enabled = True
            async with engine.begin() as c:
                await c.execute(
                    update(users).where(users.c.id == people["manager"]).values(status="blocked")
                )
            assert (await client.get(PREFIX + "/tasks", headers=headers)).status_code == 401
            assert app.state.engine is not None

    asyncio.run(run())


def test_discovery_invalid_authorization_and_concurrent_exchange():
    async def run():
        async with scenario() as (_, client, settings, _, names, _, _, engine):
            discovery = await client.get("/.well-known/oauth-authorization-server")
            assert discovery.status_code == 200
            assert discovery.json()["code_challenge_methods_supported"] == ["S256"]
            assert "registration_endpoint" not in discovery.json()
            for kind in ("rest", "mcp"):
                metadata = await client.get(settings.metadata_url(kind))
                assert metadata.status_code == 200
                assert metadata.json()["resource"] == settings.resource(kind)
            params = {
                "response_type": "code",
                "client_id": settings.connector_client_id,
                "redirect_uri": settings.connector_redirect_uri,
                "code_challenge": "A" * 43,
                "code_challenge_method": "S256",
                "scope": "workspace.tasks.read",
                "resource": settings.resource("rest"),
            }
            for changed in [
                {"redirect_uri": "https://untrusted.invalid/callback"},
                {"client_id": "unknown-client"},
                {"scope": "workspace.unregistered.write"},
                {"code_challenge_method": "plain"},
                {"resource": "https://untrusted.invalid"},
            ]:
                response = await client.get("/authorize", params={**params, **changed})
                assert response.status_code in {302, 303, 307, 400}
                assert "untrusted.invalid" not in response.headers.get("location", "")
                assert "/connector/consent/" not in response.headers.get("location", "")
            code = await authorize(
                client, settings, names["manager"], ["workspace.tasks.read", "offline_access"]
            )
            responses = await asyncio.gather(*[client.post("/token", data=code) for _ in range(2)])
            assert sorted(x.status_code for x in responses) == [200, 400]
            token = next(x.json() for x in responses if x.status_code == 200)
            refresh = {
                "grant_type": "refresh_token",
                "refresh_token": token["refresh_token"],
                "client_id": settings.connector_client_id,
                "resource": settings.resource("rest"),
            }
            responses = await asyncio.gather(
                *[client.post("/token", data=refresh) for _ in range(2)]
            )
            assert sorted(x.status_code for x in responses) == [200, 400]
            # Refresh reuse commits revocation even if racing with first use.
            latest = next(x.json() for x in responses if x.status_code == 200)
            assert (
                await client.get(
                    PREFIX + "/tasks", headers={"Authorization": "Bearer " + latest["access_token"]}
                )
            ).status_code == 401
            async with engine.connect() as c:
                assert not (
                    await c.execute(select(grants).where(grants.c.revoked_at.is_(None)))
                ).first()

    asyncio.run(run())


def test_grant_ownership_scope_minimization_and_expiry():
    async def run():
        async with scenario() as (_, client, settings, people, names, ids, _, engine):
            manager, _ = await grant(client, settings, names["manager"], ["workspace.tasks.read"])
            async with engine.connect() as c:
                grant_id = await c.scalar(
                    select(tokens.c.grant_id).where(
                        tokens.c.hash == digest(manager["access_token"])
                    )
                )
            admin, _ = await grant(client, settings, names["admin"], ["workspace.identity.read"])
            assert (
                await client.get(
                    PREFIX + "/tasks", headers={"Authorization": "Bearer " + admin["access_token"]}
                )
            ).status_code == 403
            # Even a superadmin cannot revoke a different account's consent here.
            assert (
                await client.post(
                    f"/connector/grants/{grant_id}/revoke",
                    data={"csrf": client.cookies.get(CSRF)},
                    headers={"Origin": settings.connector_issuer},
                )
            ).status_code == 404
            calendar, _ = await grant(client, settings, names["admin"], ["workspace.calendar.read"])
            assert (
                await client.get(
                    PREFIX + "/calendar/upcoming",
                    headers={"Authorization": "Bearer " + calendar["access_token"]},
                )
            ).json()["data"] == []
            async with engine.begin() as c:
                await c.execute(
                    update(tokens)
                    .where(tokens.c.hash == digest(manager["access_token"]))
                    .values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
                )
            assert (
                await client.get(
                    PREFIX + "/tasks",
                    headers={"Authorization": "Bearer " + manager["access_token"]},
                )
            ).status_code == 401
            # SELECT list and existing object guard agree, including participants.
            async with engine.begin() as c:
                await c.execute(
                    insert(task_participants).values(
                        task_id=ids[2], user_id=people["employee"], participant_role="observer"
                    )
                )
            employee, _ = await grant(client, settings, names["employee"], ["workspace.tasks.read"])
            headers = {"Authorization": "Bearer " + employee["access_token"]}
            listing = (await client.get(PREFIX + "/tasks", headers=headers)).json()["data"]
            assert str(ids[2]) in {x["id"] for x in listing}
            async with engine.connect() as c:
                user = await load_authenticated_user(c, people["employee"])
                assert user is not None
                assert (await _task_access_row(c, user, ids[2]))["id"] == ids[2]

    asyncio.run(run())


def test_login_requires_totp_and_rejects_replay():
    async def run():
        async with scenario() as (_, client, settings, people, names, _, _, engine):
            secret = base64.b32encode(secrets.token_bytes(20)).decode()
            async with engine.begin() as c:
                await c.execute(
                    insert(auth_totp_factors).values(
                        user_id=people["manager"],
                        secret_ciphertext=encrypt_totp_secret(secret, settings.auth_encryption_key),
                        created_at=datetime.now(UTC),
                        confirmed_at=datetime.now(UTC),
                        last_used_step=None,
                    )
                )

            async def login(code):
                client.cookies.clear()
                page = await client.get("/connector/account")
                csrf = re.search(r'name="csrf" value="([^"]+)"', page.text).group(1)
                return await client.post(
                    "/connector/login",
                    data={
                        "csrf": csrf,
                        "username": names["manager"],
                        "password": PASSWORD,
                        "totp": code,
                    },
                    headers={"Origin": settings.connector_issuer},
                )

            assert (await login("")).status_code == 200
            assert not client.cookies.get("connector-pilot-session")
            code, _ = generate_totp(secret)
            assert (await login(code)).status_code == 303
            assert (await login(code)).status_code == 200
            assert not client.cookies.get("connector-pilot-session")

    asyncio.run(run())


def test_mcp_concurrent_principals_are_isolated():
    async def run():
        async with scenario() as (app, _, settings, _, names, ids, _, _engine):

            async def read_as(key):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app), base_url=settings.connector_issuer
                ) as client:
                    token, _ = await grant(
                        client, settings, names[key], ["workspace.tasks.read"], "mcp"
                    )
                    client.headers["Authorization"] = "Bearer " + token["access_token"]
                    async with (
                        streamable_http_client(settings.resource("mcp"), http_client=client) as (
                            reader,
                            writer,
                            _,
                        ),
                        ClientSession(reader, writer) as session,
                    ):
                        await session.initialize()
                        tools = await session.list_tools()
                        assert {x.name for x in tools.tools} == {"list_tasks", "get_task"}
                        result = await session.call_tool("list_tasks", {})
                        assert not result.isError
                        return {x["id"] for x in result.structuredContent["data"]}

            employee, other = await asyncio.gather(read_as("employee"), read_as("other"))
            assert str(ids[2]) not in employee
            assert other == {str(ids[2])}
            assert employee.isdisjoint(other)

    asyncio.run(run())


def test_chunked_bodies_are_bounded_before_parsing():
    from yuksalish_api.connector.pilot import BodyLimitMiddleware

    async def run():
        called, responses = [], []

        async def app(scope, receive, send):
            called.append(True)

        chunks = iter(
            [
                {"type": "http.request", "body": b"a" * 20000, "more_body": True},
                {"type": "http.request", "body": b"b" * 20000, "more_body": False},
            ]
        )

        async def receive():
            return next(chunks)

        async def send(message):
            responses.append(message)

        await BodyLimitMiddleware(app)({"type": "http", "method": "POST"}, receive, send)
        assert not called
        assert responses[0]["status"] == 422

    asyncio.run(run())


def test_remote_configuration_rejects_unsafe_or_incomplete_settings():
    values = {
        "environment": "production",
        "connector_issuer": "https://workspace.example.invalid",
        "connector_allowed_users": (uuid4(),),
        "connector_client_secret": SecretStr(secrets.token_urlsafe(40)),
        "connector_cursor_key": SecretStr(secrets.token_urlsafe(40)),
        "auth_signing_key": SecretStr(secrets.token_urlsafe(40)),
        "auth_encryption_key": SecretStr(secrets.token_urlsafe(40)),
    }
    ConnectorSettings(**values).check_configuration()
    for invalid in [
        {"connector_issuer": "http://workspace.example.invalid"},
        {"connector_issuer": "https://workspace.example.invalid/"},
        {"connector_issuer": "https://user@workspace.example.invalid"},
        {"connector_redirect_uri": "https://attacker.example.invalid/callback"},
        {"connector_allowed_users": ()},
        {"connector_client_secret": SecretStr(""), "connector_dynamic_registration": False},
        {"connector_client_secret": SecretStr("replace-with-random-secret-at-least-32-characters")},
        {"connector_cursor_key": SecretStr("short")},
        {"auth_signing_key": SecretStr("development-only-change-me")},
    ]:
        with pytest.raises(ValueError):
            create_connector_app(ConnectorSettings(**{**values, **invalid}))


def test_claude_https_oauth_mcp_refresh_and_owner_revocation():
    async def run():
        async with scenario(remote=True) as (
            _,
            client,
            settings,
            people,
            names,
            task_ids,
            _,
            engine,
        ):
            before = await snapshot(engine)
            response = await client.post("/mcp", json={})
            assert response.status_code == 401
            assert settings.metadata_url("mcp") in response.headers["www-authenticate"]
            metadata = (await client.get(settings.metadata_url("mcp"))).json()
            assert metadata["resource"] == settings.resource("mcp")
            assert metadata["authorization_servers"] == [settings.oauth_issuer]
            auth = (await client.get("/.well-known/oauth-authorization-server")).json()
            assert auth["issuer"] == settings.oauth_issuer
            assert auth["token_endpoint_auth_methods_supported"] == ["none", "client_secret_post"]
            assert "offline_access" in auth["scopes_supported"]
            assert auth["code_challenge_methods_supported"] == ["S256"]
            assert auth["registration_endpoint"] == settings.connector_issuer + "/register"

            request = await authorize(
                client,
                settings,
                names["employee"],
                sorted(ALL_SCOPES),
                "mcp",
            )
            assert (await client.post("/token", data=request)).status_code == 401
            secret = settings.connector_client_secret.get_secret_value()
            assert (
                await client.post(
                    "/token",
                    data={
                        **request,
                        "client_secret": "incorrect-client-secret",
                    },
                )
            ).status_code == 401
            response = await client.post("/token", data={**request, "client_secret": secret})
            assert response.status_code == 200
            token = response.json()
            assert "refresh_token" in token
            account = await client.get("/connector/account")
            for cookie in client.cookies.jar:
                assert cookie.secure and cookie.has_nonstandard_attr("HttpOnly")
            assert secret not in account.text
            assert "claude.ai" not in token["access_token"]
            client.headers["Authorization"] = "Bearer " + token["access_token"]
            async with (
                streamable_http_client(settings.resource("mcp"), http_client=client) as (
                    reader,
                    writer,
                    _,
                ),
                ClientSession(reader, writer) as session,
            ):
                await session.initialize()
                tools = await session.list_tools()
                assert "get_task" in {tool.name for tool in tools.tools}
                result = await session.call_tool("get_task", {"taskId": str(task_ids[0])})
                assert not result.isError
                assert result.structuredContent["meta"]["readOnly"] is True
                denied = await session.call_tool("get_task", {"taskId": str(task_ids[2])})
                assert denied.isError
            client.headers.pop("Authorization")
            refresh = await client.post(
                "/token",
                data={
                    "grant_type": "refresh_token",
                    "client_id": settings.connector_client_id,
                    "client_secret": secret,
                    "refresh_token": token["refresh_token"],
                    "resource": settings.resource("mcp"),
                },
            )
            assert refresh.status_code == 200
            assert refresh.json()["refresh_token"] != token["refresh_token"]
            async with engine.connect() as c:
                grant_id = await c.scalar(
                    select(grants.c.id).where(
                        grants.c.user_id == people["employee"],
                    )
                )
            revoked = await client.post(
                f"/connector/grants/{grant_id}/revoke",
                data={
                    "csrf": client.cookies.get(CSRF),
                },
                headers={"Origin": settings.connector_issuer},
            )
            assert revoked.status_code == 303
            for access in (token["access_token"], refresh.json()["access_token"]):
                assert (
                    await client.post(
                        "/mcp",
                        json={},
                        headers={
                            "Authorization": "Bearer " + access,
                        },
                    )
                ).status_code == 401
            assert (
                await client.post(
                    "/connector/logout",
                    data={
                        "csrf": client.cookies.get(CSRF),
                    },
                    headers={"Origin": settings.connector_issuer},
                )
            ).status_code == 303
            assert not client.cookies
            assert before == await snapshot(engine)

    asyncio.run(run())


def test_every_employee_can_self_connect_without_shared_secret_and_remains_isolated():
    async def run():
        async with scenario(remote=True, self_service=True) as (
            app,
            client,
            settings,
            people,
            names,
            task_ids,
            _,
            engine,
        ):
            assert not settings.allowed_users
            assert not settings.connector_client_secret.get_secret_value()
            metadata = (await client.get("/.well-known/oauth-authorization-server")).json()
            assert metadata["token_endpoint_auth_methods_supported"] == ["none"]
            registration = {
                "client_name": "Untrusted client label",
                "redirect_uris": [settings.connector_redirect_uri],
                "token_endpoint_auth_method": "none",
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                "logo_uri": "http://127.0.0.1/private-metadata",
            }
            for invalid in [
                {"redirect_uris": ["https://attacker.example.invalid/callback"]},
                {"redirect_uris": ["https://claude.ai/api/mcp/auth_callback/extra"]},
                {"redirect_uris": [settings.connector_redirect_uri, "http://localhost/callback"]},
                {"token_endpoint_auth_method": "client_secret_post"},
                {"scope": "workspace.unregistered.write"},
            ]:
                assert (
                    await client.post("/register", json={**registration, **invalid})
                ).status_code == 400
            registered = await client.post("/register", json=registration)
            assert registered.status_code == 201
            info = registered.json()
            assert not info.get("client_secret")
            assert not info.get("logo_uri")
            assert info["client_name"] == "Claude · Yuksalish Workspace"
            first_id = info["client_id"]
            assert len(first_id) <= 120
            # Registration is durable across process restarts without storing untrusted metadata.
            from yuksalish_api.connector.oauth import Provider

            assert await Provider(engine, settings).get_client(first_id) is not None
            assert (
                await app.state.provider.get_client(
                    first_id[:-1] + ("a" if first_id[-1] != "a" else "b")
                )
                is None
            )
            other_origin = settings.model_copy(
                update={"connector_issuer": "https://other.example.invalid"}
            )
            assert await Provider(engine, other_origin).get_client(first_id) is None
            settings.connector_client_id = first_id
            token1, _ = await grant(
                client,
                settings,
                names["employee"],
                ["workspace.tasks.read", "offline_access"],
                "mcp",
            )
            second = (await client.post("/register", json=registration)).json()["client_id"]
            assert second != first_id
            settings.connector_client_id = second
            token2, _ = await grant(
                client, settings, names["other"], ["workspace.tasks.read"], "mcp"
            )
            # Resource audience remains strict even for independently registered public clients.
            assert (
                await client.get(
                    PREFIX + "/tasks",
                    headers={
                        "Authorization": "Bearer " + token1["access_token"],
                    },
                )
            ).status_code == 401

            async def task_read(access, task_id):
                client.headers["Authorization"] = "Bearer " + access
                async with (
                    streamable_http_client(settings.resource("mcp"), http_client=client) as (
                        r,
                        w,
                        _,
                    ),
                    ClientSession(r, w) as session,
                ):
                    await session.initialize()
                    result = await session.call_tool("get_task", {"taskId": str(task_id)})
                client.headers.pop("Authorization")
                return result

            assert not (await task_read(token1["access_token"], task_ids[0])).isError
            assert (await task_read(token1["access_token"], task_ids[2])).isError
            assert not (await task_read(token2["access_token"], task_ids[2])).isError
            assert (await task_read(token2["access_token"], task_ids[0])).isError
            async with engine.connect() as c:
                own_grant = await c.scalar(
                    select(tokens.c.grant_id).where(
                        tokens.c.hash == digest(token1["access_token"]),
                    )
                )
            assert (
                await client.post(
                    f"/connector/grants/{own_grant}/revoke",
                    data={
                        "csrf": client.cookies.get(CSRF),
                    },
                    headers={"Origin": settings.connector_issuer},
                )
            ).status_code == 404
            refresh = await client.post(
                "/token",
                data={
                    "grant_type": "refresh_token",
                    "client_id": first_id,
                    "refresh_token": token1["refresh_token"],
                    "resource": settings.resource("mcp"),
                },
            )
            assert refresh.status_code == 200
            # Organisation can still restrict or disable access immediately for existing grants.
            settings.connector_access_policy = "selected_users"
            settings.connector_allowed_users = (people["employee"],)
            assert (
                await client.post(
                    "/mcp",
                    json={},
                    headers={
                        "Authorization": "Bearer " + token2["access_token"],
                    },
                )
            ).status_code == 401
            assert not (await task_read(token1["access_token"], task_ids[0])).isError

    asyncio.run(run())
