"""Tenant expiry fences Zoom transport and preserves stored bootstrap notices."""

import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from yuksalish_api import hisobot_service, repository, zoom_client, zoom_service
from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.settings import Settings
from yuksalish_api.workspace_schemas import NotificationPreferencesResponse
from yuksalish_api.zoom_client import ZoomClient, ZoomError, ZoomMeeting
from yuksalish_api.zoom_schemas import ZoomMeetingWriteRequest


def settings(**changes):
    return Settings(
        _env_file=None, environment="test", zoom_account_id="synthetic-account",
        zoom_client_id="synthetic-client", zoom_client_secret="synthetic-secret",
        zoom_host_user_id="synthetic-host", **changes,
    )


async def mutation(client, operation):
    if operation == "delete":
        return await client.delete_meeting("synthetic-meeting")
    payload = {
        "topic": "Synthetic", "starts_at": datetime(2027, 1, 1, 9, tzinfo=UTC),
        "duration_minutes": 30, "description": None,
    }
    if operation == "create":
        return await client.create_meeting(**payload)
    return await client.update_meeting("synthetic-meeting", **payload)


@pytest.mark.parametrize("operation", ["create", "update", "delete"])
def test_expired_or_invalid_zoom_cannot_contact_oauth_or_meetings(operation):
    async def check():
        seen = []

        def handler(request):
            seen.append(request)
            raise AssertionError("An expired tenant cannot initiate a provider write")

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = ZoomClient(settings(saas_enabled=True), http)
            with pytest.raises(ZoomError) as failure:
                await mutation(client, operation)
            assert failure.value.status_code == 403
            assert not failure.value.mutation_attempted
        assert not seen

    asyncio.run(check())


@pytest.mark.parametrize("operation", ["create", "update", "delete"])
def test_zoom_rechecks_expiry_after_oauth_before_meeting_mutation(monkeypatch, operation):
    async def check():
        writable = True
        seen = []
        monkeypatch.setattr(zoom_client, "tenant_can_write", lambda *_: writable)

        def handler(request):
            nonlocal writable
            seen.append(request.url.path)
            writable = False
            return httpx.Response(200, json={"access_token": "synthetic-token", "expires_in": 3600})

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = ZoomClient(settings(), http)
            with pytest.raises(ZoomError) as failure:
                await mutation(client, operation)
            assert failure.value.status_code == 403
            assert not failure.value.mutation_attempted
        assert seen == ["/oauth/token"]

    asyncio.run(check())


def test_zoom_waiting_for_token_lock_cannot_start_oauth_after_expiry(monkeypatch):
    async def check():
        writable = True
        monkeypatch.setattr(zoom_client, "tenant_can_write", lambda *_: writable)
        handler = MagicMock(side_effect=AssertionError("No OAuth request is allowed"))
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = ZoomClient(settings(), http)
            await client._token_lock.acquire()
            pending = asyncio.create_task(mutation(client, "create"))
            await asyncio.sleep(0)
            writable = False
            client._token_lock.release()
            with pytest.raises(ZoomError) as failure:
                await pending
            assert failure.value.status_code == 403
        handler.assert_not_called()

    asyncio.run(check())


def test_zoom_cannot_retry_a_mutation_after_subscription_expiry(monkeypatch):
    async def check():
        writable = True
        meeting_calls = 0
        monkeypatch.setattr(zoom_client, "tenant_can_write", lambda *_: writable)
        monkeypatch.setattr(zoom_client.asyncio, "sleep", AsyncMock())

        def handler(request):
            nonlocal writable, meeting_calls
            if request.url.path == "/oauth/token":
                return httpx.Response(200, json={"access_token": "synthetic-token"})
            meeting_calls += 1
            writable = False
            return httpx.Response(503)

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = ZoomClient(settings(), http)
            with pytest.raises(ZoomError) as failure:
                await mutation(client, "create")
            assert failure.value.status_code == 403
            assert failure.value.mutation_attempted
        assert meeting_calls == 1

    asyncio.run(check())


def test_completed_zoom_reply_remains_available_when_expiry_happens_inflight(monkeypatch):
    async def check():
        writable = True
        monkeypatch.setattr(zoom_client, "tenant_can_write", lambda *_: writable)

        def handler(request):
            nonlocal writable
            if request.url.path == "/oauth/token":
                return httpx.Response(200, json={"access_token": "synthetic-token"})
            writable = False
            return httpx.Response(201, json={
                "id": "synthetic-created", "join_url": "https://example.invalid/meeting",
            })

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = ZoomClient(settings(), http)
            result = await mutation(client, "create")
            assert result.meeting_id == "synthetic-created"

    asyncio.run(check())


@pytest.mark.parametrize("malformed_json", [True, False])
def test_zoom_incomplete_create_reply_retains_evidence_of_the_provider_attempt(malformed_json):
    async def check():
        def handler(request):
            if request.url.path == "/oauth/token":
                return httpx.Response(200, json={"access_token": "synthetic-token"})
            return (
                httpx.Response(201, text="Synthetic invalid JSON") if malformed_json
                else httpx.Response(201, json={"id": "synthetic-created"})
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = ZoomClient(settings(), http)
            with pytest.raises(ZoomError) as failure:
                await mutation(client, "create")
            assert failure.value.mutation_attempted

    asyncio.run(check())


def test_expired_zoom_result_does_not_create_chat_invitations(monkeypatch):
    engine = MagicMock(spec=AsyncEngine)
    deliver = AsyncMock()
    monkeypatch.setattr(zoom_service, "deliver_zoom_invitations", deliver)

    asyncio.run(zoom_service._deliver_pending_invitations(
        engine, uuid4(), settings(saas_enabled=True),
    ))
    engine.begin.assert_not_called()
    deliver.assert_not_awaited()


def test_recovery_keeps_started_delete_receipt_and_stops_before_next_delete():
    async def check():
        connection = AsyncMock(spec=AsyncConnection)
        connection.info = {}
        manager = AsyncMock()
        manager.__aenter__.return_value = connection
        engine = MagicMock(spec=AsyncEngine)
        engine.begin.return_value = manager
        pending = MagicMock()
        pending.mappings.return_value.all.return_value = [
            {"id": uuid4(), "zoom_meeting_id": "first"},
            {"id": uuid4(), "zoom_meeting_id": "second"},
        ]
        stale = MagicMock(rowcount=0)
        connection.execute.side_effect = [stale, pending, MagicMock()]
        writable = True
        client = MagicMock(spec=ZoomClient)
        client.can_write.side_effect = lambda: writable

        async def delete(_):
            nonlocal writable
            writable = False

        client.delete_meeting.side_effect = delete
        assert await zoom_service.recover_zoom_meetings(engine, client) == 1
        client.delete_meeting.assert_awaited_once_with("first")
        assert connection.execute.call_args.args[0].compile().params["status"] == "cancelled"
        assert connection.info["_saas_receipt_transaction"] is True

    asyncio.run(check())


def test_readonly_bootstrap_preserves_stored_notifications_without_sync_writes(monkeypatch):
    async def check():
        actor = AuthenticatedUser(
            id=uuid4(), username="synthetic", full_name="Synthetic user", role="employee",
            position_id=None, job_title=None,
        )
        task_id, notice_id = uuid4(), uuid4()
        now = datetime.now(UTC)
        stored = {
            "id": notice_id, "event_key": "synthetic:stored", "kind": "task",
            "priority": "attention", "title": "Already stored", "body": "Historical notice",
            "section": "tasks", "entity_id": task_id, "requires_action": True,
            "is_reminder": False, "occurred_at": now, "read_at": None,
            "resolved_at": None, "desktop_delivered_at": None,
        }
        connection = AsyncMock(spec=AsyncConnection)
        connection.info = {"saas_read_only": True}

        async def execute(statement):
            assert isinstance(statement, Select), "A read-only bootstrap attempted a mutation"
            columns = set(statement.selected_columns.keys())
            rows = []
            if "author_name" in columns:
                rows = [{"id": uuid4(), "body": "New unread message"}]
            elif "event_key" in columns:
                rows = [stored]
            result = MagicMock()
            result.mappings.return_value.all.return_value = rows
            return result

        connection.execute.side_effect = execute
        monkeypatch.setattr(repository, "module_permissions_for_user", AsyncMock(return_value={
            "grants": {"view": False}, "ai_referent": {"view": False, "admin": False},
        }))
        upsert = AsyncMock()
        collapse = AsyncMock()
        monkeypatch.setattr(repository, "_upsert_notification", upsert)
        monkeypatch.setattr(repository, "_upsert_unread_message_notifications", upsert)
        monkeypatch.setattr(hisobot_service, "collapse_hisobot_notification_backlog", collapse)
        notices = await repository._sync_notifications_for_user(
            connection, actor,
            task_rows=[{
                "id": task_id, "author_user_id": actor.id, "status": "awaiting_review",
            }],
            request_rows=[], stages_by_request={}, trip_rows=[],
        )
        assert [notice.id for notice in notices] == [str(notice_id)]
        assert notices[0].title == "Already stored"
        upsert.assert_not_awaited()
        collapse.assert_not_awaited()

    asyncio.run(check())


@pytest.mark.parametrize("persisted", [True, False])
def test_readonly_notification_preferences_read_saved_or_defaults_without_initializing(persisted):
    async def check():
        actor = AuthenticatedUser(
            id=uuid4(), username="synthetic", full_name="Synthetic user", role="employee",
            position_id=None, job_title=None,
        )
        connection = AsyncMock(spec=AsyncConnection)
        connection.info = {"saas_read_only": True}
        expected = NotificationPreferencesResponse(sound_volume=23, sound_enabled=False)
        result = MagicMock()
        result.mappings.return_value.first.return_value = (
            expected.model_dump() if persisted else None
        )
        connection.execute.return_value = result

        value = await repository.get_notification_preferences(connection, actor)

        assert value == (expected if persisted else NotificationPreferencesResponse())
        assert connection.execute.await_count == 1
        assert isinstance(connection.execute.await_args.args[0], Select)

    asyncio.run(check())


def test_zoom_license_denial_does_not_mark_or_rewrite_the_claim():
    engine = MagicMock(spec=AsyncEngine)

    asyncio.run(zoom_service._mark_failed(engine, uuid4(), ZoomError(403, "Synthetic expiry")))

    engine.begin.assert_not_called()


def test_started_zoom_failure_can_persist_only_its_operational_receipt():
    async def check():
        connection = AsyncMock(spec=AsyncConnection)
        connection.info = {}
        manager = AsyncMock()
        manager.__aenter__.return_value = connection
        engine = MagicMock(spec=AsyncEngine)
        engine.begin.return_value = manager

        await zoom_service._mark_failed(
            engine, uuid4(), ZoomError(502, "Synthetic attempted failure", mutation_attempted=True),
        )

        assert connection.info["_saas_receipt_transaction"] is True
        assert connection.execute.await_count == 1
        assert connection.execute.await_args.args[0].compile().params["status"] == "failed"

    asyncio.run(check())


def test_started_zoom_success_is_saved_without_creating_invitations_after_expiry(monkeypatch):
    async def check():
        connection = AsyncMock(spec=AsyncConnection)
        connection.info = {}
        manager = AsyncMock()
        manager.__aenter__.return_value = connection
        engine = MagicMock(spec=AsyncEngine)
        engine.begin.return_value = manager
        writable = True
        monkeypatch.setattr(zoom_service, "tenant_can_write", lambda *_: writable)
        monkeypatch.setattr(zoom_service, "_validate_participants", AsyncMock(return_value=[]))
        monkeypatch.setattr(zoom_service, "_replace_participants", AsyncMock())
        monkeypatch.setattr(zoom_service, "_assert_host_is_free", AsyncMock())
        monkeypatch.setattr(zoom_service, "_read_meeting", AsyncMock(return_value="saved receipt"))
        invitations = AsyncMock()
        monkeypatch.setattr(zoom_service, "deliver_zoom_invitations", invitations)
        client = MagicMock(spec=ZoomClient)

        async def create(**_):
            nonlocal writable
            writable = False
            return ZoomMeeting("synthetic-id", "https://example.invalid/meeting", None)

        client.create_meeting.side_effect = create
        actor = AuthenticatedUser(
            id=uuid4(), username="synthetic", full_name="Synthetic", role="employee",
            position_id=None, job_title=None,
        )
        tomorrow = (datetime.now(UTC) + timedelta(days=1)).replace(
            hour=9, minute=0, second=0, microsecond=0,
        )
        payload = ZoomMeetingWriteRequest(
            topic="Synthetic", starts_at=tomorrow, duration_minutes=30, participant_ids=[],
        )

        value = await zoom_service.create_zoom_meeting(engine, actor, settings(), client, payload)

        assert value == "saved receipt"
        assert connection.info["_saas_receipt_transaction"] is True
        assert connection.execute.await_args.args[0].compile().params["status"] == "scheduled"
        invitations.assert_not_awaited()

    asyncio.run(check())


def test_zoom_pre_http_expiry_restores_its_local_reservation_without_notifications(monkeypatch):
    async def check():
        connection = AsyncMock(spec=AsyncConnection)
        connection.info = {}
        connection.execute.return_value = MagicMock(rowcount=1)
        manager = AsyncMock()
        manager.__aenter__.return_value = connection
        engine = MagicMock(spec=AsyncEngine)
        engine.begin.return_value = manager
        writable = True
        finished = 0

        async def end_transaction(*_):
            nonlocal writable, finished
            finished += 1
            if finished == 2:
                # The local reservation committed; no provider request has begun.
                writable = False

        manager.__aexit__.side_effect = end_transaction
        monkeypatch.setattr(zoom_service, "tenant_can_write", lambda *_: writable)
        monkeypatch.setattr(zoom_client, "tenant_can_write", lambda *_: writable)
        tomorrow = (datetime.now(UTC) + timedelta(days=1)).replace(
            hour=9, minute=0, second=0, microsecond=0,
        )
        previous = {
            "zoom_meeting_id": "synthetic-id", "topic": "Previous booking", "description": None,
            "starts_at": tomorrow, "ends_at": tomorrow + timedelta(minutes=30),
            "duration_minutes": 30,
        }
        monkeypatch.setattr(zoom_service, "_load_manageable", AsyncMock(return_value=previous))
        monkeypatch.setattr(zoom_service, "_validate_participants", AsyncMock(return_value=[]))
        monkeypatch.setattr(zoom_service, "_assert_host_is_free", AsyncMock())
        participants, invitations = AsyncMock(), AsyncMock()
        monkeypatch.setattr(zoom_service, "_replace_participants", participants)
        monkeypatch.setattr(zoom_service, "deliver_zoom_invitations", invitations)
        actor = AuthenticatedUser(
            id=uuid4(), username="synthetic", full_name="Synthetic", role="employee",
            position_id=None, job_title=None,
        )
        payload = ZoomMeetingWriteRequest(
            topic="New reservation", starts_at=tomorrow + timedelta(hours=1),
            duration_minutes=45, participant_ids=[],
        )
        handler = MagicMock(side_effect=AssertionError("No OAuth or PATCH may start after expiry"))
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = ZoomClient(settings(), http)
            with pytest.raises(zoom_service.ZoomServiceError) as failure:
                await zoom_service.update_zoom_meeting(
                    engine, actor, settings(), client, uuid4(), payload,
                )

        assert failure.value.status_code == 403
        handler.assert_not_called()
        assert connection.info["_saas_receipt_transaction"] is True
        restored = connection.execute.await_args.args[0].compile().params
        assert restored["starts_at"] == previous["starts_at"]
        assert restored["topic"] == previous["topic"]
        # The rollback is conditional on this exact call's reservation.
        assert restored["starts_at_1"] == payload.starts_at
        assert restored["topic_1"] == payload.topic
        participants.assert_not_awaited()
        invitations.assert_not_awaited()

    asyncio.run(check())
