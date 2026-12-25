"""Real isolated PostgreSQL checks for MCP letter and personal mail adapters."""

import asyncio
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, func, insert, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from test_mail_transport import mail_settings
from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.connector import actions_letters as letters
from yuksalish_api.connector import actions_mail as mail
from yuksalish_api.connector.action_types import ActionContext
from yuksalish_api.connector.config import ConnectorSettings
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.mail_tables import mail_accounts, mail_drafts
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.tables import (
    ai_referent_document_checks,
    ai_referent_events,
    ai_referent_letters,
    ai_referent_operations,
    attachments,
    audit_events,
    module_access_rules,
    users,
)


@asynccontextmanager
async def scenario():
    url = os.environ.get("YUKSALISH_CONNECTOR_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Dedicated YUKSALISH_CONNECTOR_TEST_DATABASE_URL is not configured")
    parsed = make_url(url)
    assert (parsed.database or "").startswith("yuksalish_test_connector")
    assert parsed.host in {"127.0.0.1", "localhost"}
    engine = create_async_engine(url)
    actors = [
        AuthenticatedUser(
            id=uuid4(), username="connector-letter-" + uuid4().hex, full_name="Synthetic person",
            role=role, position_id=None, job_title=None,
        )
        for role in ("employee", "employee", "superadmin")
    ]
    settings = mail_settings(database_url=url, gmail_sending_enabled=True)
    now = datetime.now(UTC)
    async with engine.connect() as c:
        try:
            for actor in actors:
                await c.execute(insert(users).values(
                    id=actor.id, username=actor.username, full_name=actor.full_name,
                    role=actor.role, status="active", created_at=now, updated_at=now,
                ))
                for module in ("ai_referent", "mail"):
                    await c.execute(insert(module_access_rules).values(
                        id=uuid4(), subject_type="user", subject_key=str(actor.id),
                        module_key=module,
                        permissions={"view": True, "create": True, "edit": True,
                                     "approve": False, "admin": False},
                        created_by_user_id=actor.id, created_at=now, updated_at=now,
                    ))
                await c.execute(insert(mail_accounts).values(
                    id=uuid4(), owner_user_id=actor.id,
                    email=f"{actor.id.hex}@example.invalid", refresh_cipher="test-unusable",
                    access_cipher="test-unusable", access_expires_at=now + timedelta(hours=1),
                    reconnect_required=False, connected_at=now,
                ))
            await c.commit()
            yield c, engine, settings, actors
        finally:
            await c.rollback()
            ids = [actor.id for actor in actors]
            owned = select(ai_referent_letters.c.id).where(
                ai_referent_letters.c.created_by_user_id.in_(ids),
            )
            await c.execute(delete(attachments).where(
                attachments.c.owner_type == "ai_referent_letter", attachments.c.owner_id.in_(owned),
            ))
            await c.execute(delete(ai_referent_operations).where(
                ai_referent_operations.c.user_id.in_(ids),
            ))
            await c.execute(delete(ai_referent_events).where(
                ai_referent_events.c.letter_id.in_(owned),
            ))
            await c.execute(delete(ai_referent_letters).where(
                ai_referent_letters.c.created_by_user_id.in_(ids),
            ))
            await c.execute(delete(ai_referent_document_checks).where(
                ai_referent_document_checks.c.user_id.in_(ids),
            ))
            await c.execute(delete(mail_accounts).where(mail_accounts.c.owner_user_id.in_(ids)))
            await c.execute(delete(audit_events).where(audit_events.c.actor_user_id.in_(ids)))
            await c.execute(delete(module_access_rules).where(
                module_access_rules.c.subject_type == "user",
                module_access_rules.c.subject_key.in_([str(item) for item in ids]),
            ))
            await c.execute(delete(users).where(users.c.id.in_(ids)))
            await c.commit()
    await engine.dispose()


def make_context(connection, settings, actor):
    return ActionContext(connection, actor, settings, InMemoryObjectStorage())


def test_official_letter_replay_revision_visibility_and_document_requirements():
    async def run():
        async with scenario() as (c, engine, settings, actors):
            owner, other, _ = actors
            ctx = make_context(c, settings, owner)
            operation = uuid4()
            fields = {
                "requestId": str(operation), "route": "webmail", "subject": "Synthetic official",
                "recipientOrganization": "Synthetic organization",
                "recipientAddress": "recipient@example.invalid",
            }
            created = await letters.create(ctx, letters.CreateLetter.model_validate(fields))
            identifier = UUID(created["resourceId"])
            repeated = await letters.create(ctx, letters.CreateLetter.model_validate(fields))
            assert repeated["resourceId"] == str(identifier)
            assert await c.scalar(select(func.count()).select_from(ai_referent_letters).where(
                ai_referent_letters.c.created_by_user_id == owner.id,
            )) == 1
            with pytest.raises(HTTPException) as rejected:
                async with c.begin_nested():
                    await letters.create(ctx, letters.CreateLetter.model_validate({
                        **fields, "subject": "Different content",
                    }))
            assert rejected.value.status_code == 409
            changed = await letters.edit(ctx, letters.EditLetter.model_validate({
                **fields, "requestId": str(uuid4()), "letterId": str(identifier),
                "expectedRevision": 1, "subject": "Updated synthetic official",
            }))
            assert changed["revision"] == 2
            with pytest.raises(letters.AIReferentServiceError) as stale:
                async with c.begin_nested():
                    await letters.edit(ctx, letters.EditLetter.model_validate({
                        **fields, "requestId": str(uuid4()), "letterId": str(identifier),
                        "expectedRevision": 1,
                    }))
            assert stale.value.status_code == 409
            foreign = make_context(c, settings, other)
            with pytest.raises(letters.AIReferentServiceError) as hidden:
                async with c.begin_nested():
                    await letters.context(
                        foreign, letters.LetterContextInput.model_validate({
                            "letterId": str(identifier),
                        }),
                    )
            assert hidden.value.status_code == 404
            with pytest.raises(letters.AIReferentServiceError) as missing:
                async with c.begin_nested():
                    await letters.act(ctx, letters.LetterAction.model_validate({
                        "requestId": str(uuid4()), "letterId": str(identifier),
                        "expectedRevision": 2, "action": "submit",
                    }))
            assert missing.value.status_code == 422
            await c.execute(insert(attachments).values(
                id=uuid4(), owner_type="ai_referent_letter", owner_id=identifier,
                file_name="synthetic.docx",
                content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                byte_size=100, sha256=uuid4().hex * 2,
                storage_key="synthetic-unused/" + uuid4().hex,
                uploaded_by_user_id=owner.id, document_role="primary", created_at=datetime.now(UTC),
            ))
            await c.commit()
            async with engine.connect() as readonly:
                await readonly.execute(text("SET TRANSACTION READ ONLY"))
                projection = await letters.context(
                    make_context(readonly, settings, owner),
                    letters.LetterContextInput.model_validate({"letterId": str(identifier)}),
                )
                assert projection["attachmentCount"] == 1
                assert "submit" not in projection["availableActions"]
                assert projection["documentCheckStatus"] is None
                lookup = await letters.options(
                    make_context(readonly, settings, owner), letters.LetterOptionsInput(),
                )
                assert "reviewers" in lookup
                recipient_page = await letters.recipients(
                    make_context(readonly, settings, owner),
                    letters.RecipientSearch.model_validate({"limit": 1}),
                )
                assert len(recipient_page["entries"]) <= 1
                assert "note" not in projection
                assert await readonly.scalar(
                    select(func.count()).select_from(ai_referent_document_checks).where(
                        ai_referent_document_checks.c.user_id == owner.id,
                    ),
                ) == 0
                await readonly.rollback()

    asyncio.run(run())


def test_signature_inbox_only_shares_the_current_reviewers_source_links():
    async def run():
        async with scenario() as (c, engine, settings, actors):
            owner, reviewer, admin = actors
            settings = ConnectorSettings(
                database_url=settings.database_url, connector_issuer="https://workspace.example.test",
            )
            letter_id, file_id = uuid4(), uuid4()
            now = datetime.now(UTC)
            await c.execute(update(module_access_rules).where(
                module_access_rules.c.module_key == "ai_referent",
                module_access_rules.c.subject_key.in_([str(reviewer.id), str(admin.id)]),
            ).values(permissions={"view": True, "approve": True}))
            await c.execute(insert(ai_referent_letters).values(
                id=letter_id, subject="Synthetic signature request", route="exat",
                recipient_organization="", recipient_address="", note="",
                status="pending_review", workflow_kind="sign_only", source="workspace",
                created_by_user_id=owner.id, reviewer_user_id=reviewer.id,
                revision=2, created_at=now, updated_at=now,
            ))
            await c.execute(insert(attachments).values(
                id=file_id, owner_type="ai_referent_letter", owner_id=letter_id,
                file_name="original.docx", content_type="application/octet-stream",
                byte_size=100, sha256="a" * 64, storage_key="synthetic-private-object",
                uploaded_by_user_id=owner.id, document_role="primary", created_at=now,
            ))
            await c.commit()
            arguments = {"query": "Synthetic signature", "limit": 1}
            tool_name = "list_my_referent_signatures"
            spec = next(tool for tool in letters.TOOLS if tool.name == tool_name)
            assert spec.read_only and spec.scope == "workspace.referent.signatures.read"
            async with engine.connect() as readonly:
                await readonly.execute(text("SET TRANSACTION READ ONLY"))
                page = await spec.prepare(arguments).execute(
                    make_context(readonly, settings, reviewer),
                )
                assert page["total"] == 1
                [item] = page["items"]
                assert item["letterId"] == str(letter_id)
                assert item["revision"] == 2
                assert item["status"] == "pending_review"
                assert "approve" in item["availableActions"]
                document = item["primaryDocument"]
                assert document["fileName"] == "original.docx"
                review_url = urlsplit(item["reviewUrl"])
                open_url = urlsplit(document["openUrl"])
                assert (open_url.scheme, open_url.netloc, open_url.path) == (
                    "https", "workspace.example.test", "/",
                )
                assert parse_qs(review_url.query) == {
                    "mobileEmbedded": ["1"], "mobileModule": ["ai_referent"],
                    "mobileEntity": [str(letter_id)],
                }
                assert parse_qs(open_url.query) == {
                    **parse_qs(review_url.query), "mobileAttachment": [str(file_id)],
                }
                for actor in (owner, admin):
                    invisible = await spec.prepare(arguments).execute(
                        make_context(readonly, settings, actor),
                    )
                    assert invisible["total"] == 0 and invisible["items"] == []
            assert await c.scalar(select(ai_referent_letters.c.status).where(
                ai_referent_letters.c.id == letter_id,
            )) == "pending_review"

    asyncio.run(run())


def test_personal_mail_queue_is_owner_only_and_never_sends_inline(monkeypatch):
    async def run():
        async with scenario() as (c, engine, settings, actors):
            owner, other, administrator = actors
            ctx = make_context(c, settings, owner)

            class NoNetwork:
                def __init__(self, settings):
                    del settings

                async def aclose(self):
                    pass

                async def message(self, *args):
                    raise AssertionError("Plain MCP draft must not call Gmail")

                async def send(self, *args):
                    raise AssertionError("MCP must only queue Gmail delivery")

            monkeypatch.setattr(mail, "GmailClient", NoNetwork)
            result = await mail.send_text(ctx, mail.SendTextMail.model_validate({
                "requestId": str(uuid4()), "to": ["synthetic@example.invalid"],
                "subject": "Synthetic queued email", "body": "Synthetic content",
            }))
            identifier = UUID(result["resourceId"])
            assert result["status"] == "queued"
            stored = (await c.execute(select(mail_drafts).where(
                mail_drafts.c.id == identifier,
            ))).mappings().one()
            assert stored["status"] == "queued" and stored["provider_message_id"] is None
            assert "Synthetic content" not in stored["payload_cipher"]
            for actor in (other, administrator):
                with pytest.raises(WorkspaceRepositoryError) as hidden:
                    async with c.begin_nested():
                        await mail.send(
                            make_context(c, settings, actor),
                            mail.SendMailDraft.model_validate({
                                "requestId": str(uuid4()), "draftId": str(identifier),
                                "expectedRevision": result["revision"],
                            }),
                        )
                assert hidden.value.status_code == 404
            with pytest.raises(WorkspaceRepositoryError) as already_queued:
                async with c.begin_nested():
                    await mail.send(ctx, mail.SendMailDraft.model_validate({
                        "requestId": str(uuid4()), "draftId": str(identifier),
                        "expectedRevision": result["revision"],
                    }))
            assert already_queued.value.status_code == 409
            await c.commit()
            async with engine.connect() as readonly:
                await readonly.execute(text("SET TRANSACTION READ ONLY"))
                projection = await mail.context(
                    make_context(readonly, settings, owner),
                    mail.MailContextInput.model_validate({"draftId": str(identifier)}),
                )
                assert projection["draft"]["status"] == "queued"
                assert projection["draft"]["bodyLength"] == len("Synthetic content")
                assert "body" not in projection["draft"]
                assert "refresh" not in str(projection).lower()
                await readonly.rollback()

    asyncio.run(run())
