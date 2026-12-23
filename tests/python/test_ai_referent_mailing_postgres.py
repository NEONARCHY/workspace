"""Exercise the official mailing workflow without opening an external mailbox."""

import asyncio
import os
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import delete, select, update

from ai_referent_test_support import pass_preflight
from test_ai_referent_admin_retry_postgres import retry_engine as retry_engine
from test_zoom_postgres import zoom_settings
from yuksalish_api.auth import issue_access_token
from yuksalish_api.main import create_app
from yuksalish_api.repository import find_active_user_by_username
from yuksalish_api.tables import (
    ai_referent_configuration,
    ai_referent_delivery_commands,
    ai_referent_events,
    ai_referent_letters,
    ai_referent_mailing_recipients,
    attachments,
    users,
)


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
@pytest.mark.postgres
@pytest.mark.parametrize(
    "delivery", ["complete", "reconcile", "stop", "stop_in_flight", "automatic"]
)
async def test_mailing_http_shared_approval_and_independent_delivery(retry_engine, delivery):
    reconcile = delivery == "reconcile"
    stop_in_flight = delivery == "stop_in_flight"
    settings = zoom_settings(os.environ["YUKSALISH_TEST_DATABASE_URL"])
    settings.seed_demo_data = True
    settings.ai_referent_mailing_enabled = True
    settings.ai_referent_agent_token = SecretStr("mailing-test-agent")
    app = create_app(settings)
    agent = {"X-AI-Referent-Agent-Token": "mailing-test-agent"}
    base = "/api/v1/ai-referent"
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client,
    ):
        async with retry_engine.begin() as connection:
            await connection.execute(delete(ai_referent_delivery_commands))
            await connection.execute(delete(ai_referent_letters))
            await connection.execute(update(ai_referent_configuration).values(
                execution_agent_id="mailing-test",
            ))
            people = {name: await find_active_user_by_username(connection, name)
                      for name in ("dilshod", "aziza", "malika")}

        def auth(name):
            return {"Authorization": "Bearer " + issue_access_token(
                people[name]["id"], settings.auth_signing_key,
            )}

        async def call(method, path, headers=None, expected=200, **kwargs):
            response = await client.request(method, base + path, headers=headers or agent, **kwargs)
            assert response.status_code == expected, response.text
            return response.json() if response.content else None

        author, reviewer, operator = (auth(name) for name in people)
        config = await call("GET", "/configuration", operator)
        await call("PUT", "/configuration", operator, json={
            "expectedRevision": config["revision"], "reviewers": [
                {"key": key, "username": name, "enabled": bool(name), "telegramId": None}
                for key, name in [("askar", "aziza"), ("bobur", ""),
                                  ("umid", ""), ("davronbek", "")]
            ],
        })
        entries = [
            {"organization": "First office", "address": "first@exat.uz"},
            {"organization": "Second office", "address": "second@example.test"},
            {"organization": "Third office", "address": "third@exat.uz.example.test"},
        ]
        if stop_in_flight:
            entries.insert(1, {"organization": "Another E-XAT office", "address": "other@exat.uz"})
        create = {
            "subject": "Synthetic mailing", "route": "exat",
            "reviewerUserId": str(people["aziza"]["id"]),
            "mailingRecipients": entries, "operationId": str(uuid4()),
        }
        settings.ai_referent_mailing_enabled = False
        assert not (await call("GET", "/authority", author))["mailingEnabled"]
        await call("POST", "/letters", author, expected=409, json=create)
        settings.ai_referent_mailing_enabled = True
        assert (await call("GET", "/authority", author))["mailingEnabled"]
        await call("POST", "/letters", author, expected=422, json={
            **create, "mailingRecipients": [entries[0], {
                "organization": "Duplicate", "address": "FIRST@EXAT.UZ",
            }],
        })
        await call("POST", "/letters", author, expected=422, json={
            **create, "mailingRecipients": [entries[0], {
                "organization": "Invalid", "address": "broken@address",
            }],
        })
        drafts = await asyncio.gather(*(
            call("POST", "/letters", author, expected=201, json=create) for _ in range(2)
        ))
        letter = drafts[0]
        letter_ids = [UUID(letter["id"])]
        assert drafts[1]["id"] == letter["id"]
        expected_routes = ["exat", "exat", "webmail", "webmail"] if stop_in_flight else [
            "exat", "webmail", "webmail",
        ]
        assert [item["route"] for item in letter["mailingRecipients"]] == expected_routes
        path = f"/letters/{letter['id']}"
        upload = await client.put(
            f"/api/v1/attachments/ai_referent_letter/{letter['id']}", headers=author,
            params={"fileName": "mailing.docx", "documentRole": "primary"}, content=b"PK mailing",
        )
        assert upload.status_code == 201, upload.text
        await pass_preflight(client, retry_engine, letter["id"], author, "mailing-test-agent")

        async def action(name, headers, expected=200, **fields):
            current = await call("GET", path, operator)
            return await call("POST", path + "/actions", headers, expected=expected, json={
                "action": name, "expectedRevision": current["revision"],
                "operationId": str(uuid4()), "mailing": True, **fields,
            })

        async def claim(version=1, grouped=0):
            return (await call(
                "POST", "/agent/jobs/claim", params={
                    "agentId": "mailing-test", "mailingVersion": version,
                    "groupedMailingVersion": grouped,
                },
            ))["job"]

        async def complete(job, outcome, expected=204, **fields):
            return await call("POST", f"/agent/jobs/{job['id']}/result", expected=expected, json={
                "agentId": "mailing-test", "leaseToken": job["leaseToken"],
                "outcome": outcome, "detail": "Synthetic external journal evidence", **fields,
            })

        await action("submit", author)
        await action("approve", reviewer, expected=403, mailing=None)
        approved = await action("approve", reviewer)
        await call("PATCH", path, author, expected=409, json={
            **create, "expectedRevision": approved["revision"], "operationId": str(uuid4()),
        })
        assert await claim(version=0) is None
        settings.ai_referent_mailing_enabled = False
        assert await claim() is None
        settings.ai_referent_mailing_enabled = True
        prep = await claim()
        assert prep["kind"] == "prepare" and prep["mailing"]
        if reconcile:
            await complete(prep, "unknown")
            failed_prep = await call("GET", path, reviewer)
            assert failed_prep["status"] == "failed"
            assert "retry_delivery" in failed_prep["availableActions"]
            failed_prep_states = {item["status"] for item in failed_prep["mailingRecipients"]}
            assert failed_prep_states == {"draft"}
            await action("retry_delivery", reviewer)
            retry_prep = await claim()
            assert retry_prep["kind"] == "prepare" and retry_prep["id"] != prep["id"]
            prep = retry_prep
        await call("PUT", f"/agent/files/outgoing/{letter['id']}", params={
            "agentId": "mailing-test", "leaseToken": prep["leaseToken"], "jobId": prep["id"],
            "name": f"signed/{prep['id']}.pdf",
        }, content=b"%PDF-1.4 synthetic approved mailing")
        await complete(prep, "prepared", autoSend=True)
        assert await claim() is None
        await action("send", operator, expected=409)
        await action("release_delivery", author)
        dispatch = await claim()
        assert dispatch["kind"] == "dispatch" and dispatch["mailing"]
        assert dispatch["signedFile"]["id"] == (await call("GET", path, operator))["finalPdfFileId"]
        await complete(dispatch, "ready", autoSend=delivery == "automatic")
        if delivery == "automatic":
            try:
                routes = {"exat": "send", "webmail": "send_group"}
                for _ in range(len(routes)):
                    job = await claim(grouped=1)
                    assert job is not None and job["letterId"] == letter["id"]
                    assert job["kind"] == routes.pop(job["route"])
                    await call("POST", f"/agent/jobs/{job['id']}/heartbeat", expected=204, json={
                        "agentId": "mailing-test", "leaseToken": job["leaseToken"],
                    })
                    await complete(job, "sent")
                assert await claim(grouped=1) is None
                delivered = await call("GET", path, operator)
                assert delivered["status"] == "sent"
                assert [item["status"] for item in delivered["mailingRecipients"]] == [
                    "sent", "sent", "sent",
                ]
                assert [item["attempts"] for item in delivered["mailingRecipients"]] == [1, 1, 1]
            finally:
                async with retry_engine.begin() as connection:
                    await connection.execute(delete(ai_referent_letters).where(
                        ai_referent_letters.c.id.in_(letter_ids),
                    ))
            return
        if not reconcile and not stop_in_flight:
            single = await call("POST", "/letters", author, expected=201, json={
                "subject": "Synthetic single letter", "route": "exat",
                "recipientOrganization": entries[0]["organization"],
                "recipientAddress": entries[0]["address"],
                "reviewerUserId": create["reviewerUserId"],
            })
            letter_ids.append(UUID(single["id"]))
            single_path = f"/letters/{single['id']}"
            upload = await client.put(
                f"/api/v1/attachments/ai_referent_letter/{single['id']}", headers=author,
                params={"fileName": "single.docx", "documentRole": "primary"}, content=b"PK single",
            )
            assert upload.status_code == 201, upload.text
            await pass_preflight(client, retry_engine, single["id"], author, "mailing-test-agent")
            single = await call("GET", single_path, author)
            submitted = await call("POST", single_path + "/actions", author, json={
                "action": "submit", "expectedRevision": single["revision"],
            })
            await call("POST", single_path + "/actions", reviewer, json={
                "action": "approve", "expectedRevision": submitted["revision"],
            })
            single_prep = await claim(version=0)
            assert single_prep["letterId"] == single["id"]
            assert single_prep["kind"] == "prepare" and "mailing" not in single_prep
            await complete(single_prep, "failed")
        await action("send", author, expected=403)
        before = await call("GET", path, operator)
        request = {"action": "send", "mailing": True,
                   "expectedRevision": before["revision"], "operationId": str(uuid4())}
        first = await call("POST", path + "/actions", operator, json=request)
        replay = await call("POST", path + "/actions", operator, json=request)
        assert first["revision"] == replay["revision"]
        assert await claim(version=0) is None
        job = await claim(grouped=int(stop_in_flight))
        assert job["route"] == "exat"
        assert job["signedFile"]["id"] == before["finalPdfFileId"]
        assert job["outgoingNumber"] == approved["outgoingNumber"]
        if stop_in_flight:
            assert job["kind"] == "send_group"
            assert [item["id"] for item in job["recipients"]] == [
                item["id"] for item in before["mailingRecipients"][:2]
            ]
            sending = await call("GET", path, operator)
            assert [item["status"] for item in sending["mailingRecipients"]] == [
                "sending", "sending", "queued", "queued",
            ]
            stopped = await action("stop_mailing", author)
            assert stopped["status"] == "sending"
            assert [item["status"] for item in stopped["mailingRecipients"]] == [
                "sending", "sending", "stopped", "stopped",
            ]
            await call("POST", f"/agent/jobs/{job['id']}/heartbeat", expected=204, json={
                "agentId": "mailing-test", "leaseToken": job["leaseToken"],
            })
            await complete(job, "sent")
            await complete(job, "sent")
            assert await claim(grouped=1) is None
            result = await call("GET", path, author)
            assert result["status"] == "failed" and result["sentAt"] is None
            assert [item["status"] for item in result["mailingRecipients"]] == [
                "sent", "sent", "stopped", "stopped",
            ]
            assert [item["attempts"] for item in result["mailingRecipients"]] == [1, 1, 0, 0]
            async with retry_engine.begin() as connection:
                await connection.execute(delete(ai_referent_letters).where(
                    ai_referent_letters.c.id == UUID(letter["id"]),
                ))
            return
        await complete(job, "sent")
        await complete(job, "sent")

        assert await claim() is None  # Existing agents must not see a group as a single send.
        if delivery == "stop":
            stopped = await action("stop_mailing", author)
            assert [item["status"] for item in stopped["mailingRecipients"]] == [
                "sent", "stopped", "stopped",
            ]
        else:
            second = await claim(grouped=1)
            assert second["kind"] == "send_group"
            assert second["route"] == "webmail"
            assert second["signedFile"] == job["signedFile"]
            assert not second["recipientAddress"] and "recipientId" not in second
            assert [
                (item["id"], item["address"], item["organization"]) for item in second["recipients"]
            ] == [
                (item["id"], item["address"], item["organization"])
                for item in before["mailingRecipients"][1:]
            ]
            sending = await call("GET", path, operator)
            assert [item["status"] for item in sending["mailingRecipients"]] == [
                "sent", "sending", "sending",
            ]
            await call("PUT", f"/agent/files/outgoing/{letter['id']}", expected=403, params={
                "agentId": "mailing-test", "leaseToken": second["leaseToken"],
                "jobId": second["id"], "name": f"signed/{second['id']}.pdf",
            }, content=b"%PDF-1.4 different packet")
        if reconcile:
            confirmed, retryable = [item["id"] for item in second["recipients"]]
            async with retry_engine.begin() as connection:
                await connection.execute(update(ai_referent_delivery_commands).where(
                    ai_referent_delivery_commands.c.id == UUID(second["id"]),
                ).values(lease_until=datetime.now(UTC) - timedelta(minutes=1)))
            assert await claim(grouped=1) is None
            await complete(second, "sent", expected=409)
            unresolved = await call("GET", path, operator)
            assert unresolved["status"] == "delivery_unknown"
            assert [item["status"] for item in unresolved["mailingRecipients"]] == [
                "sent", "unknown", "unknown",
            ]
            await action(
                "retry_recipient", operator, expected=409, recipientId=retryable,
            )
            await action(
                "confirm_recipient_sent", operator, recipientId=confirmed,
                comment="Checked acceptance in the external sent folder",
            )
            await action(
                "confirm_recipient_not_sent", operator, recipientId=retryable,
                comment="Checked the external sent folder",
            )
            await action("retry_recipient", operator, recipientId=confirmed, expected=409)
            await action("retry_recipient", operator, recipientId=retryable,
                         comment="External sent folder verified")
            retried = await claim()
            assert retried["id"] != second["id"]
            assert retried["recipientId"] == retryable
            async with retry_engine.begin() as connection:
                await connection.execute(update(users).where(
                    users.c.id == people["malika"]["id"],
                ).values(status="blocked"))
            try:
                await call("POST", f"/agent/jobs/{retried['id']}/heartbeat", expected=409, json={
                    "agentId": "mailing-test", "leaseToken": retried["leaseToken"],
                })
            finally:
                async with retry_engine.begin() as connection:
                    await connection.execute(update(users).where(
                        users.c.id == people["malika"]["id"],
                    ).values(status="active"))
            await complete(retried, "sent")
        elif delivery == "complete":
            await complete(second, "sent")
            await complete(second, "sent")
            await complete(second, "failed", expected=409)
        assert await claim(grouped=1) is None
        result = await call("GET", path, author)
        assert result["displayNumber"] == approved["displayNumber"]
        assert result["status"] == ("failed" if delivery == "stop" else "sent")
        assert bool(result["sentAt"]) == (delivery != "stop")
        assert [item["attempts"] for item in result["mailingRecipients"]] == (
            [1, 1, 2] if reconcile else [1, 0, 0] if delivery == "stop" else [1, 1, 1]
        )
        if delivery != "stop":
            group_outcome = "unknown" if reconcile else "sent"
            assert {item["recipientId"] for item in result["events"]
                    if item["eventType"] == f"mailing.recipient_{group_outcome}"} >= {
                item["id"] for item in second["recipients"]
            }
        async with retry_engine.begin() as connection:
            assert len((await connection.execute(
                select(ai_referent_mailing_recipients.c.id).where(
                    ai_referent_mailing_recipients.c.letter_id == UUID(letter["id"]),
                )
            )).all()) == 3
            await connection.execute(delete(ai_referent_letters).where(
                ai_referent_letters.c.id.in_(letter_ids),
            ))


@pytest.mark.anyio
@pytest.mark.postgres
async def test_author_can_change_recipient_mode_in_unsubmitted_draft(retry_engine):
    settings = zoom_settings(os.environ["YUKSALISH_TEST_DATABASE_URL"])
    settings.seed_demo_data = True
    settings.ai_referent_mailing_enabled = True
    agent_token = "mailing-mode-test-agent"
    settings.ai_referent_agent_token = SecretStr(agent_token)
    app = create_app(settings)
    base = "/api/v1/ai-referent"
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client,
    ):
        async with retry_engine.begin() as connection:
            people = {name: await find_active_user_by_username(connection, name)
                      for name in ("dilshod", "aziza", "malika")}

        def auth(name):
            return {"Authorization": "Bearer " + issue_access_token(
                people[name]["id"], settings.auth_signing_key,
            )}

        async def call(method, path, headers, expected=200, **kwargs):
            response = await client.request(method, base + path, headers=headers, **kwargs)
            assert response.status_code == expected, response.text
            return response.json()

        author, reviewer, operator = (auth(name) for name in people)
        config = await call("GET", "/configuration", operator)
        await call("PUT", "/configuration", operator, json={
            "expectedRevision": config["revision"], "reviewers": [
                {"key": key, "username": name, "enabled": bool(name), "telegramId": None}
                for key, name in [("askar", "aziza"), ("bobur", ""),
                                  ("umid", ""), ("davronbek", "")]
            ],
        })
        single = {
            "subject": "Synthetic draft recipient mode change",
            "recipientOrganization": "First office",
            "recipientAddress": "draft-one@exat.uz",
            "route": "exat",
            "reviewerUserId": str(people["aziza"]["id"]),
        }
        mailing_recipients = [
            {
                "organization": single["recipientOrganization"],
                "address": single["recipientAddress"],
            },
            {"organization": "Second office", "address": "draft-two@example.test"},
        ]
        mailing = {**single, "mailingRecipients": mailing_recipients}
        created = await call("POST", "/letters", author, 201, json=single)
        letter_id = UUID(created["id"])
        path = f"/letters/{letter_id}"

        async def patch(payload, revision, headers=author, expected=200, operation_id=None):
            return await call("PATCH", path, headers, expected, json={
                **payload,
                "expectedRevision": revision,
                "operationId": str(operation_id or uuid4()),
            })

        try:
            upload = await client.put(
                f"/api/v1/attachments/ai_referent_letter/{letter_id}",
                headers=author,
                params={"fileName": "mode-change.docx", "documentRole": "primary"},
                content=b"PK synthetic mode change",
            )
            assert upload.status_code == 201, upload.text
            await pass_preflight(client, retry_engine, created["id"], author, agent_token)
            draft = await call("GET", path, author)
            assert draft["status"] == "draft"
            assert draft["documentCheck"]["status"] == "passed"
            assert draft["attachments"][0]["id"] == upload.json()["id"]
            revision = draft["revision"]

            await patch(mailing, revision, headers=operator, expected=403)
            stale = await patch(mailing, revision - 1, expected=409)
            assert stale["detail"] == "Письмо уже изменилось. Обновите данные."
            await patch(
                {**mailing, "mailingRecipients": mailing_recipients[:1]}, revision, expected=422,
            )
            settings.ai_referent_mailing_enabled = False
            blocked = await patch(mailing, revision, expected=409)
            assert blocked["detail"] == "Рассылки пока отключены на сервере."
            assert (await call("GET", path, author))["revision"] == revision

            settings.ai_referent_mailing_enabled = True
            operation_id = uuid4()
            converted = await patch(mailing, revision, operation_id=operation_id)
            assert converted["id"] == created["id"] and converted["status"] == "draft"
            assert converted["revision"] == revision + 1
            addresses_and_routes = [
                (item["address"], item["route"]) for item in converted["mailingRecipients"]
            ]
            assert addresses_and_routes == [
                (single["recipientAddress"], "exat"), ("draft-two@example.test", "webmail"),
            ]
            assert converted["attachments"] == draft["attachments"]
            assert converted["documentCheck"]["id"] == draft["documentCheck"]["id"]
            assert (await patch(mailing, revision, operation_id=operation_id)) == converted

            settings.ai_referent_mailing_enabled = False
            edited = await patch({**mailing, "note": "Still editable"}, converted["revision"])
            assert len(edited["mailingRecipients"]) == 2
            reverted = await patch(single, edited["revision"])
            assert reverted["id"] == created["id"] and reverted["status"] == "draft"
            assert reverted["mailingRecipients"] is None
            assert reverted["recipientAddress"] == single["recipientAddress"]
            assert reverted["attachments"] == draft["attachments"]
            assert reverted["documentCheck"]["id"] == draft["documentCheck"]["id"]
            async with retry_engine.begin() as connection:
                remaining = await connection.scalar(
                    select(ai_referent_mailing_recipients.c.id).where(
                        ai_referent_mailing_recipients.c.letter_id == letter_id,
                    )
                )
                assert remaining is None
                audit_modes = (await connection.execute(
                    select(ai_referent_events.c.metadata).where(
                        ai_referent_events.c.letter_id == letter_id,
                        ai_referent_events.c.event_type == "letter.updated",
                    ).order_by(ai_referent_events.c.created_at)
                )).scalars().all()
                assert audit_modes == [
                    {"fromIsMailing": False, "isMailing": True}, {},
                    {"fromIsMailing": True, "isMailing": False},
                ]

            settings.ai_referent_mailing_enabled = True
            submitted = await call("POST", path + "/actions", author, json={
                "action": "submit", "expectedRevision": reverted["revision"],
            })
            assert submitted["status"] == "pending_review"
            await patch(mailing, submitted["revision"], expected=409)
            returned = await call("POST", path + "/actions", reviewer, json={
                "action": "return_for_revision", "expectedRevision": submitted["revision"],
                "comment": "Review the recipient address",
            })
            assert returned["status"] == "needs_revision"
            await patch(mailing, returned["revision"], expected=409)
            updated = await patch({**single, "note": "Corrected"}, returned["revision"])
            assert updated["mailingRecipients"] is None
            assert updated["attachments"] == draft["attachments"]
        finally:
            async with retry_engine.begin() as connection:
                await connection.execute(delete(attachments).where(
                    attachments.c.owner_type == "ai_referent_letter",
                    attachments.c.owner_id == letter_id,
                ))
                await connection.execute(delete(ai_referent_letters).where(
                    ai_referent_letters.c.id == letter_id,
                ))
