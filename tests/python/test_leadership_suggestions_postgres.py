import os
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import select

from yuksalish_api.leadership_suggestion_tables import leadership_suggestions
from yuksalish_api.main import create_app
from yuksalish_api.settings import Settings


@pytest.mark.anyio
@pytest.mark.postgres
async def test_suggestions_are_private_paginated_and_notify_selected_employees() -> None:
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    password = "Yuksalish-Local-2026!"
    app = create_app(Settings(
        environment="test", database_url=url,
        demo_password=SecretStr(password), seed_demo_data=True,
    ))
    base = "/api/v1/leadership-suggestions"
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client,
    ):
        async def login(username: str) -> tuple[dict[str, str], dict[str, str]]:
            response = await client.post("/api/v1/auth/login", json={
                "username": username, "password": password, "deviceLabel": "Suggestions test",
            })
            assert response.status_code == 200, response.text
            result = response.json()
            return {"Authorization": f"Bearer {result['accessToken']}"}, result["user"]

        admin, admin_user = await login("malika")
        sender, author = await login("dilshod")
        recipient, recipient_user = await login("aziza")
        other, _ = await login("baxtiyor")

        assert (await client.get(base)).status_code == 401
        before_setup = await client.post(base, headers=sender, json={"body": "Before setup"})
        assert before_setup.status_code == 409
        selected = {"recipientIds": [recipient_user["id"], admin_user["id"], recipient_user["id"]]}
        forbidden = await client.put(f"{base}/recipients", headers=sender, json=selected)
        assert forbidden.status_code == 403
        invalid = await client.put(
            f"{base}/recipients", headers=admin, json={"recipientIds": [str(uuid4())]},
        )
        assert invalid.status_code == 422, invalid.text
        assigned = await client.put(f"{base}/recipients", headers=admin, json=selected)
        assert assigned.status_code == 200, assigned.text
        assert set(assigned.json()) == {recipient_user["id"], admin_user["id"]}
        assert (await client.get(base, headers=sender)).json() == {
            "canSend": True, "canReadInbox": False, "recipientIds": None,
        }

        publish = AsyncMock()
        app.state.event_bus.publish = publish
        anonymous = await client.post(base, headers=sender, json={"body": "  Confidential idea  "})
        assert anonymous.status_code == 204, anonymous.text
        assert len(publish.await_args_list) == 2
        assert {str(call.kwargs["recipient_id"]) for call in publish.await_args_list} == {
            recipient_user["id"], admin_user["id"],
        }
        assert all(
            call.args == ({"type": "leadership-suggestion.received"},)
            for call in publish.await_args_list
        )
        named = await client.post(
            base, headers=sender, json={"body": "Named idea", "anonymous": False},
        )
        assert named.status_code == 204, named.text
        assert (await client.post(base, headers=sender, json={"body": "   "})).status_code == 422
        page = await client.get(f"{base}/inbox", headers=recipient)
        assert page.status_code == 200, page.text
        public, private = page.json()["items"]
        assert public["authorName"] == author["name"]
        assert public["authorPosition"] == author.get("jobTitle")
        assert private["body"] == "Confidential idea"
        assert private["authorName"] is None and private["authorPosition"] is None
        assert set(private) == {"id", "body", "authorName", "authorPosition", "createdAt"}
        async with app.state.database_engine.connect() as connection:
            stored = (await connection.execute(select(leadership_suggestions).where(
                leadership_suggestions.c.body == "Confidential idea",
            ))).mappings().one()
            assert not any(author["id"] == str(value) for value in stored.values())
            assert stored["author_name"] is None and stored["author_position"] is None

        detail_path = f"{base}/inbox/{private['id']}"
        assert (await client.get(detail_path, headers=admin)).json() == private
        assert (await client.get(detail_path, headers=sender)).status_code == 404
        assert (await client.get(detail_path, headers=other)).status_code == 404
        notifications = (await client.get("/api/v1/workspace/bootstrap", headers=recipient)).json()
        actual_notice = next(
            item for item in notifications["notifications"]
            if item["entityId"] == private["id"] and item["kind"] == "leadership_suggestion"
        )
        assert actual_notice["readAt"] is None
        assert private["body"] not in actual_notice["body"]
        other_bootstrap = (await client.get("/api/v1/workspace/bootstrap", headers=other)).json()
        assert not any(item["kind"] == "leadership_suggestion"
                       for item in other_bootstrap["notifications"])

        assert (await client.put(
            f"{base}/recipients", headers=admin, json={"recipientIds": [recipient_user["id"]]},
        )).status_code == 200
        for index in range(19):
            response = await client.post(base, headers=sender, json={"body": f"Idea {index}"})
            assert response.status_code == 204, response.text
        first = (await client.get(f"{base}/inbox", headers=recipient)).json()
        last = (await client.get(f"{base}/inbox", headers=recipient, params={
            "before": first["nextBefore"],
        })).json()
        assert len(first["items"]) == 20
        assert last == {"items": [private], "nextBefore": None}
        former_inbox = (await client.get(f"{base}/inbox", headers=admin)).json()
        assert former_inbox["items"] == [public, private]
        assert (await client.get(f"{base}/inbox", headers=other)).json()["items"] == []
