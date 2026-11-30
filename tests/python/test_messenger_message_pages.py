import asyncio
import os
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI, Request
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, insert, update
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from yuksalish_api import messenger_service as service
from yuksalish_api.auth import AuthenticatedUser, load_authenticated_user, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.repository import create_attachment, create_task, find_active_user_by_username
from yuksalish_api.routers.messenger import router as messenger_router
from yuksalish_api.routers.workspace import router as workspace_router
from yuksalish_api.seed import seed_demo_data
from yuksalish_api.tables import message_receipts, messages
from yuksalish_api.workspace_schemas import (
    AddChatMembersRequest,
    CreateChatRequest,
    CreateTaskRequest,
    DeleteMessageRequest,
    PinMessageRequest,
    SendMessageRequest,
)


def _app() -> FastAPI:
    app = FastAPI()
    app.include_router(messenger_router)
    app.include_router(workspace_router)
    return app


def test_message_page_query_validation() -> None:
    async def exercise() -> None:
        app = _app()
        app.dependency_overrides[require_user] = lambda: None
        app.dependency_overrides[get_connection] = lambda: None
        path = f"/chats/{uuid4()}/messages"
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            for params in (
                {"limit": "0"}, {"limit": "16"}, {"limit": "invalid"}, {"around": "invalid"},
                {"before": str(uuid4()), "after": str(uuid4())}, {"query": "x" * 241},
            ):
                response = await client.get(path, params=params)
                assert response.status_code == 422, response.text
            for value in ("", "x" * 241):
                response = await client.get("/chats/message-search", params={"query": value})
                assert response.status_code == 422, response.text

    asyncio.run(exercise())


async def _actor(connection: AsyncConnection, username: str) -> AuthenticatedUser:
    record = await find_active_user_by_username(connection, username)
    assert record is not None
    actor = await load_authenticated_user(connection, record["id"])
    assert actor is not None
    return actor


@pytest.mark.postgres
def test_message_history_pages_http_access_and_bootstrap() -> None:
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")

    async def exercise() -> None:
        engine = create_async_engine(url)
        try:
            await seed_demo_data(engine)
            async with engine.connect() as connection, connection.begin() as transaction:
                await _exercise_pages(connection)
                await transaction.rollback()
        finally:
            await engine.dispose()

    asyncio.run(exercise())


async def _exercise_pages(connection: AsyncConnection) -> None:
    actors = {
        login: await _actor(connection, login)
        for login in ("dilshod", "baxtiyor", "aziza", "malika")
    }
    owner, peer, late, admin = (
        actors[login] for login in ("dilshod", "baxtiyor", "aziza", "malika")
    )
    chat = await service.create_chat(connection, owner, CreateChatRequest(
        kind="group", title="Message page test", member_ids=[peer.id],
    ))
    chat_id = UUID(chat.id)
    path = f"/chats/{chat_id}/messages"
    marker = uuid4().hex
    bodies = [f"{marker} historical parent " + "long text " * 45]
    bodies.extend(f"{marker} archived {i}" for i in range(1, 34))
    tied_time = datetime.now(UTC)
    base_id = uuid4().int & ~255
    ids = [str(UUID(int=base_id + index)) for index in range(len(bodies))]
    for index, (message_id, body) in enumerate(zip(ids, bodies, strict=True)):
        await service.send_chat_message(
            connection, owner if index % 2 == 0 else peer, chat_id,
            SendMessageRequest(body=body), message_id=UUID(message_id),
        )
    await connection.execute(update(messages).where(
        messages.c.chat_id == chat_id,
    ).values(created_at=tied_time))

    app = _app()

    def current_user(request: Request) -> AuthenticatedUser:
        return actors[request.headers["X-Test-Actor"]]

    app.dependency_overrides[require_user] = current_user
    app.dependency_overrides[get_connection] = lambda: connection

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        async def get(path: str, actor: AuthenticatedUser = peer, **params: str) -> dict[str, Any]:
            response = await client.get(
                path, headers={"X-Test-Actor": actor.username}, params=params,
            )
            assert response.status_code == 200, response.text
            data: dict[str, Any] = response.json()
            return data

        async def missing(path: str, actor: AuthenticatedUser = peer, **params: str) -> None:
            response = await client.get(
                path, headers={"X-Test-Actor": actor.username}, params=params,
            )
            assert response.status_code == 404, response.text

        def page_ids(page: dict[str, Any]) -> list[str]:
            return [str(item["id"]) for item in page["messages"]]

        latest = await get(path)
        assert page_ids(latest) == ids[-15:]
        assert latest["hasOlder"] and not latest["hasNewer"]
        previous = await get(path, before=ids[-15])
        assert page_ids(previous) == ids[-30:-15]
        assert previous["hasOlder"] and previous["hasNewer"]
        earliest = await get(path, before=ids[-30])
        assert page_ids(earliest) == ids[:4]
        assert not earliest["hasOlder"] and earliest["hasNewer"]
        assert page_ids(await get(path, after=ids[3])) == ids[4:19]
        assert page_ids(await get(path, around=ids[17])) == ids[10:25]
        assert page_ids(await get(path, around=ids[0])) == ids[:15]
        assert page_ids(await get(path, around=ids[-1])) == ids[-15:]
        assert page_ids(await get(path, around=ids[0], limit="1")) == [ids[0]]
        assert page_ids(await get(path, own="true")) == ids[1::2][-15:]
        assert page_ids(await get(path, query="ARCHIVED 2")) == [ids[2], *ids[20:30]]
        assert page_ids(await get(path, query="%")) == []
        assert page_ids(await get(path, after=ids[-1])) == []

        for id_ in (ids[0], ids[16]):
            await service.set_message_pin(
                connection, owner, UUID(id_), PinMessageRequest(pinned=True),
            )
        await service.set_message_pin(
            connection, peer, UUID(ids[16]), PinMessageRequest(pinned=False, scope="self"),
        )
        historical_file = await create_attachment(
            connection, owner, "message", UUID(ids[0]), file_name="older.txt",
            byte_size=10, sha256="a" * 64, content_type="text/plain",
            storage_key=f"test/{marker}/a",
        )

        await service.add_chat_members(
            connection, owner, chat_id, AddChatMembersRequest(member_ids=[late.id]),
        )
        await connection.execute(insert(message_receipts).values(
            message_id=UUID(ids[0]), user_id=late.id, delivered_at=tied_time, read_at=None,
        ))
        target = await service.send_chat_message(
            connection, owner, chat_id, SendMessageRequest(body=f"{marker} secret target"),
        )
        await connection.execute(update(messages).where(messages.c.id == UUID(target.id)).values(
            system_kind="task_deadline_request", system_target_user_id=owner.id,
        ))
        reply = await service.send_chat_message(connection, owner, chat_id, SendMessageRequest(
            body=f"{marker} visible reply", reply_to_message_id=UUID(ids[0]),
        ))
        reply_file = await create_attachment(
            connection, owner, "message", UUID(reply.id), file_name="reply.txt",
            byte_size=10, sha256="b" * 64, content_type="text/plain",
            storage_key=f"test/{marker}/b",
        )
        gone = await service.send_chat_message(
            connection, owner, chat_id, SendMessageRequest(body=f"{marker} deleted"),
        )
        await service.change_message(
            connection, owner, UUID(gone.id), DeleteMessageRequest(expected_revision=gone.revision),
        )
        forwarded = await service.send_chat_message(
            connection, owner, chat_id, SendMessageRequest(body=f"{marker} inaccessible excerpt"),
            forwarded={"kind": "feed", "author_name": "Former author", "author_id": None,
                       "post_id": str(uuid4())},
        )
        await service.set_message_pin(
            connection, owner, UUID(forwarded.id), PinMessageRequest(pinned=True),
        )
        other = await service.create_chat(connection, owner, CreateChatRequest(
            kind="group", title="Outside message window", member_ids=[peer.id],
        ))
        cross_body = (f"{marker} other chat " + "long text " * 45).strip()
        cross = await service.send_chat_message(
            connection, owner, UUID(other.id), SendMessageRequest(body=cross_body),
        )
        await missing(path, admin)
        for invisible in (target.id, gone.id, cross.id, str(uuid4())):
            await missing(path, around=invisible)
        await missing(path, late, before=ids[0])
        await missing(path, around=ids[0], query="unmatched")

        newest = await get(path, around=reply.id, limit="1")
        assert page_ids(newest) == [reply.id]
        assert [item["id"] for item in newest["attachments"]] == [reply_file.id]
        assert [item["id"] for item in newest["pins"]] == [forwarded.id, ids[16], ids[0]]
        assert newest["pins"][0]["body"] == "Объявление недоступно"
        assert newest["pins"][1]["pinHiddenForMe"]
        old_parent = newest["replyPreviews"][0]
        assert old_parent["body"] == bodies[0][:240]
        assert old_parent["id"] == ids[0] and old_parent["attachmentName"] == "older.txt"
        assert set(old_parent) == {
            "id", "chatId", "authorId", "body", "time", "createdAt", "pinnedAt",
            "isPinned", "pinHiddenForMe", "attachmentName",
        }
        assert page_ids(await get(path, pinned="true")) == [ids[0], forwarded.id]
        assert page_ids(await get(path, owner, pinned="true")) == [ids[0], ids[16], forwarded.id]
        assert page_ids(await get(path, late)) == [reply.id, forwarded.id]
        assert not (await get(path, late))["replyPreviews"]
        assert [item["id"] for item in (await get(path, late))["pins"]] == [forwarded.id]
        assert (await get(path, query="inaccessible excerpt"))["messages"] == []

        search_path = "/chats/message-search"
        assert await get(search_path, query=f"{marker} historical") == {"chatIds": [chat.id]}
        assert await get(search_path, query=f"{marker} other") == {"chatIds": [other.id]}
        assert await get(search_path, late, query=f"{marker} visible") == {"chatIds": [chat.id]}
        for term in ("secret target", "deleted", "inaccessible excerpt"):
            assert await get(search_path, query=f"{marker} {term}") == {"chatIds": []}
        assert await get(search_path, late, query=f"{marker} historical") == {"chatIds": []}
        assert await get(search_path, admin, query=marker) == {"chatIds": []}

        task = await create_task(connection, owner, CreateTaskRequest(
            title="Message page observer task", assignee_id=str(peer.id),
        ))
        assert task.chat_id is not None
        task_file = await create_attachment(
            connection, owner, "task", UUID(task.id), file_name="task.txt",
            byte_size=10, sha256="c" * 64, content_type="text/plain",
            storage_key=f"test/{marker}/c",
        )
        task_message = await service.send_chat_message(connection, peer, UUID(task.chat_id),
            SendMessageRequest(body=f"{marker} observer message"))
        observed = await get(f"/chats/{task.chat_id}/messages", admin)
        assert task_message.id in page_ids(observed)
        assert await get(search_path, admin, query=f"{marker} observer") == {
            "chatIds": [task.chat_id],
        }

        statements: list[str] = []

        def log_query(_conn: Any, _cursor: Any, sql: str, *_args: Any) -> None:
            statements.append(sql)

        event.listen(connection.sync_connection, "before_cursor_execute", log_query)
        try:
            compact = await get("/workspace/bootstrap", includeMessageHistory="false")
            history_prefix = (
                "SELECT messenger_messages.id, messenger_messages.chat_id, "
                "messenger_messages.author_user_id"
            )
            assert not any(sql.startswith(history_prefix) for sql in statements)
            assert compact["messageHistoryPaged"] and compact["messages"] == []
            assert all(item["ownerType"] != "message" for item in compact["attachments"])
            assert task_file.id in {item["id"] for item in compact["attachments"]}
            statements.clear()
            legacy = await get("/workspace/bootstrap")
            assert any(sql.startswith(history_prefix) for sql in statements)
            assert not legacy["messageHistoryPaged"]
            assert reply.id in {item["id"] for item in legacy["messages"]}
            assert {historical_file.id, reply_file.id} <= {
                item["id"] for item in legacy["attachments"]
            }
        finally:
            event.remove(connection.sync_connection, "before_cursor_execute", log_query)
        archive_only = await get("/workspace/bootstrap", approvalArchive="windowed")
        assert not archive_only["messageHistoryPaged"]
        assert reply.id in {item["id"] for item in archive_only["messages"]}
        combined = await get(
            "/workspace/bootstrap", includeMessageHistory="false", approvalArchive="windowed",
        )
        assert combined["messageHistoryPaged"] and combined["messages"] == []
        assert task_file.id in {item["id"] for item in combined["attachments"]}
        assert set(combined["approvalArchiveCounts"]) == {"payments", "trips"}
        assert combined["approvalArchiveCounts"] == archive_only["approvalArchiveCounts"]
        compact_chat = next(item for item in compact["chats"] if item["id"] == chat.id)
        full_chat = next(item for item in legacy["chats"] if item["id"] == chat.id)
        assert compact_chat == full_chat
        assert compact_chat["unread"] > 15
        assert compact_chat["firstUnreadMessageId"] == ids[0]
        assert datetime.fromisoformat(compact_chat["lastMessageAt"]) == forwarded.created_at
        other_summary = next(item for item in compact["chats"] if item["id"] == other.id)
        assert other_summary["preview"] == cross_body[:240]
        full_cross = next(item for item in legacy["messages"] if item["id"] == cross.id)
        assert full_cross["body"] == cross_body

        late_workspace = await get("/workspace/bootstrap", late, includeMessageHistory="false")
        late_chat = next(item for item in late_workspace["chats"] if item["id"] == chat.id)
        assert late_chat["unread"] == 2
        assert late_chat["firstUnreadMessageId"] == reply.id
        observer_workspace = await get("/workspace/bootstrap", admin, includeMessageHistory="false")
        observer_chat = next(item for item in observer_workspace["chats"]
                             if item["id"] == task.chat_id)
        assert observer_chat["unread"] == 0
        assert observer_chat["firstUnreadMessageId"] is None
