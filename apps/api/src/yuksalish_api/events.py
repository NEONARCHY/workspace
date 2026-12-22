from asyncio import gather
from collections import defaultdict
from typing import Any
from uuid import UUID

from fastapi import WebSocket, WebSocketDisconnect


class WorkspaceEventBus:
    def __init__(self) -> None:
        self._connections: dict[UUID, set[WebSocket]] = defaultdict(set)

    async def connect(self, user_id: UUID, websocket: WebSocket) -> None:
        self._connections[user_id].add(websocket)

    def disconnect(self, user_id: UUID, websocket: WebSocket) -> None:
        connections = self._connections.get(user_id)
        if connections is None:
            return
        connections.discard(websocket)
        if not connections:
            self._connections.pop(user_id, None)

    async def _send(self, user_id: UUID, websocket: WebSocket, event: dict[str, Any]) -> None:
        try:
            await websocket.send_json(event)
        except (RuntimeError, WebSocketDisconnect):
            self.disconnect(user_id, websocket)

    async def publish(self, event: dict[str, Any], *, recipient_id: UUID | None = None) -> None:
        # A blocked connection must not delay delivery to another connected client.
        await gather(*(
            self._send(user_id, websocket, event)
            for user_id, connections in self._connections.items()
            if recipient_id is None or user_id == recipient_id
            for websocket in connections
        ))
