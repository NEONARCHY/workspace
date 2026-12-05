import asyncio
import base64
import json
import os
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from fastapi import FastAPI, HTTPException, Request
from pydantic import SecretStr
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api.apns import ApplePushClient, PushResult
from yuksalish_api.auth import load_authenticated_user
from yuksalish_api.messenger_service import create_chat, send_chat_message
from yuksalish_api.mobile_push import deliver_due_notice, queue_due_device
from yuksalish_api.mobile_push_tables import push_deliveries, push_devices
from yuksalish_api.repository import (
    act_on_request,
    create_approval_request,
    create_task,
    find_active_user_by_username,
    mark_notification_read,
    update_notification_preferences,
)
from yuksalish_api.routers.mobile_push import Installation, PushRegistration, register, unregister
from yuksalish_api.seed import seed_demo_data
from yuksalish_api.settings import Settings
from yuksalish_api.tables import (
    approval_requests,
    auth_sessions,
    module_access_rules,
    workspace_notifications,
)
from yuksalish_api.workspace_schemas import (
    ApprovalActionRequest,
    CreateApprovalRequest,
    CreateChatRequest,
    CreateTaskRequest,
    NotificationPreferencesUpdate,
    SendMessageRequest,
)


def _decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def test_apns_signs_generic_alert_and_classifies_responses() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    settings = Settings(
        environment="test",
        mobile_push_environment="sandbox",
        mobile_push_team_id="TESTTEAM",
        mobile_push_key_id="TESTKEY",
        mobile_push_private_key=SecretStr(
            key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            ).decode()
        ),
    )
    assert settings.mobile_push_configured
    assert not Settings(environment="test", mobile_push_environment="off").mobile_push_configured
    notice = uuid4()
    expiry = datetime.now(UTC) + timedelta(minutes=15)
    statuses = iter([200, 410, 429, 403, 400, None])
    seen_jwts = set()

    def endpoint(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.sandbox.push.apple.com"
        assert request.url.path == "/3/device/" + "0f" * 32
        assert request.headers["apns-topic"] == "uz.yuksalish.workspace"
        assert request.headers["apns-push-type"] == "alert"
        assert request.headers["apns-collapse-id"] == str(notice)
        assert int(request.headers["apns-expiration"]) == int(expiry.timestamp())
        token = request.headers["authorization"].split(" ", 1)[1]
        seen_jwts.add(token)
        head, body, signature = token.split(".")
        assert json.loads(_decode(head)) == {"alg": "ES256", "kid": "TESTKEY"}
        assert json.loads(_decode(body))["iss"] == "TESTTEAM"
        binary = _decode(signature)
        assert len(binary) == 64
        key.public_key().verify(
            encode_dss_signature(
                int.from_bytes(binary[:32], "big"),
                int.from_bytes(binary[32:], "big"),
            ),
            f"{head}.{body}".encode(),
            ec.ECDSA(hashes.SHA256()),
        )
        payload = json.loads(request.content)
        assert payload["workspaceNotificationId"] == str(notice)
        assert payload["aps"]["alert"]["title"] == "Yuksalish Workspace"
        assert "sound" not in payload["aps"]
        status = next(statuses)
        if status is None:
            raise httpx.ConnectError("fixture timeout")
        return httpx.Response(status)

    async def exercise() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(endpoint)) as http:
            client = ApplePushClient(settings, http)
            actual = [await client.send("0f" * 32, notice, expiry, sound=False) for _ in range(6)]
            assert actual == [
                PushResult.ACCEPTED,
                PushResult.INVALID_DEVICE,
                PushResult.RETRY,
                PushResult.RETRY,
                PushResult.REJECTED,
                PushResult.RETRY,
            ]
            assert len(seen_jwts) == 1

    asyncio.run(exercise())


@pytest.mark.postgres
def test_device_queue_retries_and_stops_after_read_or_revoke() -> None:
    database_url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")

    async def exercise() -> None:
        engine = create_async_engine(database_url)
        try:
            await seed_demo_data(engine)
            async with engine.connect() as connection:
                transaction = await connection.begin()
                try:
                    now = datetime.now(UTC)
                    author_row = await find_active_user_by_username(connection, "baxtiyor")
                    member_row = await find_active_user_by_username(connection, "aziza")
                    assert author_row and member_row
                    session_id = uuid4()
                    await connection.execute(
                        insert(auth_sessions).values(
                            id=session_id,
                            user_id=member_row["id"],
                            refresh_token_hash=session_id.hex,
                            client_kind="desktop",
                            device_label="iPhone QA",
                            created_at=now,
                            last_seen_at=now,
                            expires_at=now + timedelta(hours=1),
                        )
                    )
                    author = await load_authenticated_user(connection, author_row["id"])
                    member = await load_authenticated_user(
                        connection,
                        member_row["id"],
                        session_id=session_id,
                    )
                    assert author and member
                    app = FastAPI()
                    app.state.mobile_push_available = True
                    request = Request({"type": "http", "app": app})
                    installation = uuid4()
                    invalid = PushRegistration(
                        installation_id=installation, token=SecretStr("g" * 64)
                    )
                    with pytest.raises(HTTPException, match="Invalid APNs token"):
                        await register(invalid, request, member, connection)
                    registration = PushRegistration(
                        installation_id=installation,
                        token=SecretStr("a7" * 32),
                    )
                    assert (
                        await register(registration, request, member, connection)
                    ).status_code == 204
                    assert await queue_due_device(connection, now + timedelta(seconds=1))
                    task = await create_task(
                        connection,
                        author,
                        CreateTaskRequest(
                            title="QA background delivery without a Workspace refresh",
                            assignee_id=str(member.id),
                        ),
                    )
                    now += timedelta(seconds=50)
                    assert await queue_due_device(connection, now)
                    rows = (
                        (
                            await connection.execute(
                                select(
                                    push_deliveries.c.notice_id,
                                )
                                .join(
                                    workspace_notifications,
                                    workspace_notifications.c.id == push_deliveries.c.notice_id,
                                )
                                .where(
                                    push_deliveries.c.device_id == installation,
                                    workspace_notifications.c.entity_id == task.id,
                                )
                            )
                        )
                        .scalars()
                        .all()
                    )
                    assert len(rows) == 1
                    notice_id = rows[0]
                    sends: list[tuple[str, UUID, datetime, bool]] = []

                    class Provider(ApplePushClient):
                        def __init__(self) -> None:
                            pass

                        async def send(
                            self,
                            token: str,
                            notice_id: UUID,
                            expires: datetime,
                            *,
                            sound: bool,
                        ) -> PushResult:
                            sends.append((token, notice_id, expires, sound))
                            return PushResult.RETRY if len(sends) == 1 else PushResult.ACCEPTED

                    provider = Provider()
                    assert await deliver_due_notice(connection, provider, now)
                    assert not await deliver_due_notice(
                        connection, provider, now + timedelta(seconds=10)
                    )
                    assert await deliver_due_notice(
                        connection, provider, now + timedelta(seconds=31)
                    )
                    assert sends[0][:2] == sends[1][:2] == ("a7" * 32, notice_id)
                    now += timedelta(seconds=100)
                    assert await queue_due_device(connection, now)
                    assert not await deliver_due_notice(connection, provider, now)

                    extra = await create_task(
                        connection,
                        author,
                        CreateTaskRequest(
                            title="QA read before APNs delivery",
                            assignee_id=str(member.id),
                        ),
                    )
                    now += timedelta(seconds=50)
                    assert await queue_due_device(connection, now)
                    extra_notice = await connection.scalar(
                        select(workspace_notifications.c.id).where(
                            workspace_notifications.c.entity_id == extra.id,
                            workspace_notifications.c.user_id == member.id,
                        )
                    )
                    assert extra_notice
                    await mark_notification_read(connection, member, extra_notice)
                    assert not await deliver_due_notice(connection, provider, now)
                    await connection.execute(
                        update(auth_sessions)
                        .where(
                            auth_sessions.c.id == session_id,
                        )
                        .values(revoked_at=now)
                    )
                    assert not await queue_due_device(connection, now + timedelta(minutes=2))
                    assert not await deliver_due_notice(
                        connection, provider, now + timedelta(minutes=2)
                    )
                    await unregister(Installation(installation_id=installation), member, connection)
                    assert (
                        await connection.scalar(
                            select(push_devices.c.id).where(
                                push_devices.c.id == installation,
                            )
                        )
                        is None
                    )
                finally:
                    await transaction.rollback()
        finally:
            await engine.dispose()

    asyncio.run(exercise())


@pytest.mark.postgres
def test_queued_messages_and_approvals_respect_later_changes() -> None:
    database_url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")

    async def exercise() -> None:
        engine = create_async_engine(database_url)
        try:
            await seed_demo_data(engine)
            async with engine.connect() as connection:
                transaction = await connection.begin()
                try:
                    now = datetime.now(UTC)
                    author_row = await find_active_user_by_username(connection, "baxtiyor")
                    member_row = await find_active_user_by_username(connection, "aziza")
                    assert author_row and member_row
                    session_id, installation = uuid4(), uuid4()
                    await connection.execute(
                        insert(auth_sessions).values(
                            id=session_id,
                            user_id=member_row["id"],
                            refresh_token_hash=session_id.hex,
                            client_kind="desktop",
                            device_label="iPhone QA",
                            created_at=now,
                            last_seen_at=now,
                            expires_at=now + timedelta(hours=1),
                        )
                    )
                    author = await load_authenticated_user(connection, author_row["id"])
                    member = await load_authenticated_user(
                        connection,
                        member_row["id"],
                        session_id=session_id,
                    )
                    assert author and member
                    app = FastAPI()
                    app.state.mobile_push_available = True
                    request = Request({"type": "http", "app": app})
                    await register(
                        PushRegistration(
                            installation_id=installation,
                            token=SecretStr("b3" * 32),
                        ),
                        request,
                        member,
                        connection,
                    )

                    chat = await create_chat(
                        connection,
                        author,
                        CreateChatRequest(
                            kind="group",
                            title="Push check",
                            member_ids=[member.id],
                        ),
                    )
                    chat_id = UUID(chat.id)
                    send = AsyncMock(return_value=PushResult.ACCEPTED)
                    provider = AsyncMock(spec=ApplePushClient, send=send)

                    first = await send_chat_message(
                        connection,
                        author,
                        chat_id,
                        SendMessageRequest(body="First live message"),
                    )
                    now += timedelta(seconds=45)
                    assert await queue_due_device(connection, now)
                    assert await deliver_due_notice(connection, provider, now)
                    first_notice = await connection.scalar(
                        select(workspace_notifications.c.id).where(
                            workspace_notifications.c.event_key == f"message:{first.id}",
                            workspace_notifications.c.user_id == member.id,
                        )
                    )
                    assert send.await_args.args[1] == first_notice
                    assert send.await_count == 1

                    await send_chat_message(
                        connection,
                        author,
                        chat_id,
                        SendMessageRequest(body="Muted message"),
                    )
                    now += timedelta(seconds=45)
                    assert await queue_due_device(connection, now)
                    await update_notification_preferences(
                        connection,
                        member,
                        NotificationPreferencesUpdate(
                            desktop_enabled=False,
                            messages_enabled=False,
                            tasks_enabled=True,
                            approvals_enabled=True,
                            trips_enabled=True,
                            calendar_enabled=True,
                            reminders_enabled=True,
                        ),
                    )
                    assert await deliver_due_notice(connection, provider, now)
                    assert send.await_count == 1
                    assert not await deliver_due_notice(connection, provider, now)

                    await update_notification_preferences(
                        connection,
                        member,
                        NotificationPreferencesUpdate(
                            desktop_enabled=False,
                            messages_enabled=True,
                            tasks_enabled=True,
                            approvals_enabled=True,
                            trips_enabled=True,
                            calendar_enabled=True,
                            reminders_enabled=True,
                        ),
                    )
                    await send_chat_message(
                        connection,
                        author,
                        chat_id,
                        SendMessageRequest(body="Revoked chat access"),
                    )
                    now += timedelta(seconds=45)
                    assert await queue_due_device(connection, now)
                    await connection.execute(
                        insert(module_access_rules).values(
                            id=uuid4(),
                            subject_type="user",
                            subject_key=str(member.id),
                            module_key="messenger",
                            permissions={"view": False},
                            created_by_user_id=author.id,
                            created_at=now,
                            updated_at=now,
                        )
                    )
                    assert await deliver_due_notice(connection, provider, now)
                    assert send.await_count == 1

                    approval = await create_approval_request(
                        connection,
                        author,
                        CreateApprovalRequest(
                            title="Payment push check",
                            amount=100_000,
                        ),
                    )
                    approval_id = UUID(approval.id)
                    stage_key = approval.active_node_keys[0]
                    await connection.execute(
                        update(approval_requests)
                        .where(
                            approval_requests.c.id == approval_id,
                        )
                        .values(actor_overrides={stage_key: str(member.id)})
                    )
                    now += timedelta(seconds=45)
                    assert await queue_due_device(connection, now)
                    assert await deliver_due_notice(connection, provider, now)
                    assert send.await_count == 2
                    approval_notice = send.await_args.args[1]
                    assert (
                        await connection.scalar(
                            select(workspace_notifications.c.entity_id).where(
                                workspace_notifications.c.id == approval_notice,
                            )
                        )
                        == approval_id
                    )

                    # Return the second approval after an alert for the previous step is queued.
                    stopped = await create_approval_request(
                        connection,
                        author,
                        CreateApprovalRequest(
                            title="Returned payment stage",
                            amount=240_000,
                        ),
                    )
                    stopped_id = UUID(stopped.id)
                    key = stopped.active_node_keys[0]
                    await connection.execute(
                        update(approval_requests)
                        .where(
                            approval_requests.c.id == stopped_id,
                        )
                        .values(actor_overrides={key: str(member.id)})
                    )
                    now += timedelta(seconds=45)
                    assert await queue_due_device(connection, now)
                    returned = await act_on_request(
                        connection,
                        member,
                        stopped_id,
                        ApprovalActionRequest(action="return", node_key=key, comment="QA"),
                    )
                    assert returned.status == "needs_revision"
                    assert await deliver_due_notice(connection, provider, now)
                    assert send.await_count == 2
                    assert not await deliver_due_notice(connection, provider, now)

                    now += timedelta(seconds=45)
                    assert await queue_due_device(connection, now)
                    assert await deliver_due_notice(connection, provider, now)
                    corrected_notice = send.await_args.args[1]
                    event_key = await connection.scalar(
                        select(workspace_notifications.c.event_key).where(
                            workspace_notifications.c.id == corrected_notice,
                        )
                    )
                    assert event_key.startswith(f"approval:{stopped_id}:correction:")
                    assert send.await_count == 3
                finally:
                    await transaction.rollback()
        finally:
            await engine.dispose()

    asyncio.run(exercise())
