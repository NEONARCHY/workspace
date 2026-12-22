import asyncio
from datetime import UTC, datetime
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import BackgroundTasks, FastAPI, Request, WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncConnection

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.events import WorkspaceEventBus
from yuksalish_api.routers import workspace
from yuksalish_api.workspace_schemas import ChatMessageResponse, SendMessageRequest


def test_message_is_committed_and_acknowledged_before_websocket_broadcast(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def exercise() -> None:
        chat_id, user_id, message_id = uuid4(), uuid4(), uuid4()
        message = ChatMessageResponse(
            id=str(message_id),
            chat_id=str(chat_id),
            author_id=str(user_id),
            body="Confirmed message",
            time="10:00",
            created_at=datetime.now(UTC),
            own=True,
        )
        create = AsyncMock(return_value=message)
        monkeypatch.setattr(workspace, "send_message", create)
        app = FastAPI()
        app.state.event_bus = Mock(spec=WorkspaceEventBus)
        connection = Mock(spec=AsyncConnection)
        current_user = Mock(spec=AuthenticatedUser)
        background_tasks = BackgroundTasks()
        request = Request({"type": "http", "app": app})
        payload = SendMessageRequest(body=message.body)

        result = await workspace.post_message(
            chat_id, payload, request, background_tasks, current_user, connection
        )

        assert result is message
        create.assert_awaited_once_with(connection, current_user, chat_id, payload)
        connection.commit.assert_awaited_once()
        app.state.event_bus.publish.assert_not_awaited()
        await background_tasks()
        app.state.event_bus.publish.assert_awaited_once_with(
            {"type": "message.created", "entityId": message.id}
        )

    asyncio.run(exercise())


def test_slow_or_disconnected_socket_does_not_delay_other_clients() -> None:
    async def exercise() -> None:
        bus = WorkspaceEventBus()
        unblock = asyncio.Event()
        delivered = asyncio.Event()
        slow, disconnected, fast = (Mock(spec=WebSocket) for _ in range(3))

        async def wait_for_client(_event: object) -> None:
            await unblock.wait()

        async def confirm_delivery(_event: object) -> None:
            delivered.set()

        slow.send_json.side_effect = wait_for_client
        disconnected.send_json.side_effect = WebSocketDisconnect()
        fast.send_json.side_effect = confirm_delivery
        slow_id, disconnected_id, fast_id = uuid4(), uuid4(), uuid4()
        await bus.connect(slow_id, slow)
        await bus.connect(disconnected_id, disconnected)
        await bus.connect(fast_id, fast)
        event = {"type": "message.created", "entityId": str(uuid4())}

        broadcast = asyncio.create_task(bus.publish(event))
        try:
            await asyncio.wait_for(delivered.wait(), timeout=1)
            fast.send_json.assert_awaited_once_with(event)
        finally:
            unblock.set()
            await broadcast

        await bus.publish(event, recipient_id=disconnected_id)
        disconnected.send_json.assert_awaited_once_with(event)
        fast.send_json.assert_awaited_once_with(event)

    asyncio.run(exercise())
