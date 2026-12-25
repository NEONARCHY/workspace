"""MCP letter adapters preserve business guards and never perform provider delivery."""

import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from jsonschema import ValidationError as SchemaError
from pydantic import ValidationError

from yuksalish_api.ai_referent_schemas import AIReferentLetterResponse
from yuksalish_api.ai_referent_service import AIReferentServiceError
from yuksalish_api.connector import actions_letters as letters
from yuksalish_api.connector import actions_mail as mail
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.mail_schemas import MailDraft


class Context:
    def __init__(self, **settings):
        self.connection = object()
        self.user = object()
        self.settings = SimpleNamespace(ai_referent_mailing_enabled=False, **settings)
        self.events = []
        self.required = []

    async def require(self, module, action):
        self.required.append((module, action))

    def emit(self, event_type, identifier):
        self.events.append({"type": event_type, "entityId": str(identifier)})


def letter(**changes):
    now = datetime.now(UTC)
    return AIReferentLetterResponse(
        **{
            "id": str(uuid4()), "subject": "Synthetic official letter",
            "recipient_organization": "Synthetic organization",
            "recipient_address": "synthetic@example.invalid", "route": "webmail", "note": "",
            "status": "draft", "source": "workspace", "created_by_user_id": str(uuid4()),
            "created_by_name": "Synthetic author", "revision": 1,
            "created_at": now, "updated_at": now, **changes,
        }
    )


def draft(**changes):
    return MailDraft(
        **{
            "id": str(uuid4()), "status": "draft", "revision": 1, "attachments": [],
            "updated_at": datetime.now(UTC), "to": ["synthetic@example.invalid"],
            "subject": "Synthetic email", "body": "Synthetic body", **changes,
        }
    )


def spec(name):
    return next(item for item in (*letters.TOOLS, *mail.TOOLS) if item.name == name)


def test_closed_tool_schemas_reject_unknown_actions_and_external_files():
    create = {"requestId": str(uuid4()), "route": "webmail"}
    spec("create_referent_letter").prepare(create)
    for key, value in (("fileUrl", "https://example.invalid/file.docx"), ("admin", True)):
        with pytest.raises(SchemaError):
            spec("create_referent_letter").prepare({**create, key: value})
    with pytest.raises(SchemaError):
        spec("act_on_referent_letter").prepare({
            "requestId": str(uuid4()), "letterId": str(uuid4()),
            "expectedRevision": 1, "action": "force_sent",
        })
    for forbidden in ("replyMessageId", "accountId", "attachmentUrl"):
        with pytest.raises(SchemaError):
            spec("send_personal_text_mail").prepare({
                "requestId": str(uuid4()), forbidden: str(uuid4()),
            })
    with pytest.raises(SchemaError):
        spec("send_personal_mail_draft").prepare({
            "requestId": str(uuid4()), "draftId": str(uuid4()), "expectedRevision": 0,
        })
    with pytest.raises(SchemaError):
        spec("search_referent_recipients").prepare({"limit": 31})
    with pytest.raises(SchemaError):
        spec("get_personal_mail_context").prepare({"limit": 31})


@pytest.mark.parametrize("value", ["bad-address", "a@example.invalid\r\nBcc:b@example.invalid"])
def test_plain_mail_rejects_header_and_address_injection(value):
    with pytest.raises(ValidationError):
        mail.SendTextMail.model_validate({
            "requestId": str(uuid4()), "to": [value], "subject": "Synthetic", "body": "Text",
        })


def test_create_letter_uses_authority_fence_and_existing_service(monkeypatch):
    ctx = Context()
    result = letter()
    ordered = []

    @asynccontextmanager
    async def fence(connection):
        assert connection is ctx.connection
        ordered.append("before")
        yield
        ordered.append("after")

    async def create(connection, user, payload):
        assert connection is ctx.connection and user is ctx.user
        assert payload.operation_id == request_id
        assert payload.subject == "Trimmed subject"
        ordered.append("create")
        return result

    monkeypatch.setattr(letters, "_REFERENT_WRITE", fence)
    monkeypatch.setattr(letters, "create_letter", create)
    request_id = uuid4()
    receipt = asyncio.run(spec("create_referent_letter").prepare({
        "requestId": str(request_id), "route": "webmail", "subject": "  Trimmed subject  ",
    }).execute(ctx))
    assert ordered == ["before", "create", "after"]
    assert ctx.required == [("ai_referent", "create")]
    assert ctx.events == [{"type": "ai_referent.created", "entityId": result.id}]
    assert receipt["resourceId"] == result.id
    assert "note" not in receipt and "body" not in receipt


def test_post_action_authority_expiry_propagates_without_success_event(monkeypatch):
    ctx = Context()
    domain = AsyncMock(return_value=letter(status="pending_review", revision=2))

    @asynccontextmanager
    async def fence(connection):
        del connection
        yield
        raise HTTPException(503, "Synthetic expired authority")

    monkeypatch.setattr(letters, "_REFERENT_WRITE", fence)
    monkeypatch.setattr(letters, "act_on_letter", domain)
    params = letters.LetterAction.model_validate({
        "requestId": str(uuid4()), "letterId": str(uuid4()),
        "expectedRevision": 1, "action": "submit",
    })
    with pytest.raises(HTTPException) as error:
        asyncio.run(letters.act(ctx, params))
    assert error.value.status_code == 503
    assert domain.await_count == 1 and not ctx.events


def test_mailing_flag_blocks_creation_before_domain_mutation(monkeypatch):
    ctx = Context()
    domain = AsyncMock()
    monkeypatch.setattr(letters, "create_letter", domain)
    params = letters.CreateLetter.model_validate({
        "requestId": str(uuid4()), "route": "webmail",
        "mailingRecipients": [
            {"organization": "Synthetic A", "address": "a@example.invalid"},
            {"organization": "Synthetic B", "address": "b@example.invalid"},
        ],
    })
    with pytest.raises(AIReferentServiceError) as error:
        asyncio.run(letters.create(ctx, params))
    assert error.value.status_code == 409 and domain.await_count == 0


def test_edit_keeps_expected_revision_and_mailing_configuration(monkeypatch):
    ctx = Context()
    calls = []

    @asynccontextmanager
    async def fence(connection):
        del connection
        yield

    async def update(connection, user, identifier, payload, *, mailing_enabled):
        calls.append((identifier, payload.expected_revision, payload.operation_id, mailing_enabled))
        raise AIReferentServiceError(409, "Synthetic stale revision")

    monkeypatch.setattr(letters, "_REFERENT_WRITE", fence)
    monkeypatch.setattr(letters, "update_letter", update)
    params = letters.EditLetter.model_validate({
        "requestId": str(uuid4()), "letterId": str(uuid4()),
        "expectedRevision": 3, "route": "webmail",
    })
    with pytest.raises(AIReferentServiceError):
        asyncio.run(letters.edit(ctx, params))
    assert calls == [(params.letter_id, 3, params.request_id, False)]
    assert not ctx.events


def test_existing_domain_approval_denial_is_not_bypassed(monkeypatch):
    ctx = Context()

    @asynccontextmanager
    async def fence(connection):
        del connection
        yield

    domain = AsyncMock(side_effect=AIReferentServiceError(403, "Not assigned reviewer"))
    monkeypatch.setattr(letters, "_REFERENT_WRITE", fence)
    monkeypatch.setattr(letters, "act_on_letter", domain)
    params = letters.LetterAction.model_validate({
        "requestId": str(uuid4()), "letterId": str(uuid4()),
        "expectedRevision": 8, "action": "approve", "comment": "Synthetic decision",
    })
    with pytest.raises(AIReferentServiceError) as error:
        asyncio.run(letters.act(ctx, params))
    assert error.value.status_code == 403
    assert domain.await_args.args[3].expected_revision == 8
    assert domain.await_args.kwargs["allow_signature_approval"] is False
    assert not ctx.events


def test_personal_send_queues_without_network_or_account_selection(monkeypatch):
    ctx = Context()
    result = draft(status="queued", revision=5)
    queue = AsyncMock(return_value=result)
    monkeypatch.setattr(mail, "queue_send", queue)
    params = mail.SendMailDraft.model_validate({
        "requestId": str(uuid4()), "draftId": result.id, "expectedRevision": 4,
    })
    receipt = asyncio.run(mail.send(ctx, params))
    assert ctx.required == [("mail", "create"), ("mail", "edit")]
    assert queue.await_args.args[1] is ctx.user
    assert queue.await_args.args[3] == params.draft_id
    assert queue.await_args.args[4].expected_revision == 4
    assert queue.await_args.args[4].operation_id == params.request_id
    assert receipt["status"] == "queued"
    assert set(receipt) == {"resourceId", "status", "revision", "message"}


def test_new_text_mail_has_atomic_save_then_queue_and_closes_unused_client(monkeypatch):
    ctx = Context()
    first = draft()
    first.id = str(uuid4())
    ordered = []

    class Client:
        def __init__(self, settings):
            assert settings is ctx.settings

        async def aclose(self):
            ordered.append("close")

    async def save(connection, user, settings, client, payload):
        del connection, user, settings, client
        assert payload.reply_message_id is None
        assert str(payload.request_id) == first.id
        ordered.append("save")
        return first

    async def queue(connection, user, settings, identifier, payload):
        del connection, user, settings
        assert str(identifier) == first.id and payload.expected_revision == first.revision
        ordered.append("queue")
        return first.model_copy(update={"status": "queued", "revision": 2})

    monkeypatch.setattr(mail, "GmailClient", Client)
    monkeypatch.setattr(mail, "save_draft", save)
    monkeypatch.setattr(mail, "queue_send", queue)
    receipt = asyncio.run(spec("send_personal_text_mail").prepare({
        "requestId": first.id, "to": ["synthetic@example.invalid"],
        "subject": "Synthetic", "body": "Synthetic text",
    }).execute(ctx))
    assert ordered == ["save", "close", "queue"]
    assert receipt["status"] == "queued"
    assert "to" not in receipt and "body" not in receipt


def test_mail_failure_does_not_emit_success_and_closes_client(monkeypatch):
    ctx = Context()
    closed = []

    class Client:
        def __init__(self, settings):
            del settings

        async def aclose(self):
            closed.append(True)

    monkeypatch.setattr(mail, "GmailClient", Client)
    monkeypatch.setattr(mail, "mail_configured", lambda settings: True)
    monkeypatch.setattr(mail, "save_draft", AsyncMock(
        side_effect=WorkspaceRepositoryError(404, "Synthetic private account"),
    ))
    params = mail.SaveMailDraft.model_validate({"requestId": str(uuid4())})
    with pytest.raises(WorkspaceRepositoryError):
        asyncio.run(mail.save(ctx, params))
    assert closed == [True] and not ctx.events


def test_read_only_helpers_and_sensitive_mail_annotation():
    for name in (
        "get_referent_write_options", "search_referent_recipients",
        "get_referent_action_context", "get_personal_mail_context",
    ):
        assert spec(name).read_only
        assert spec(name).prepare(
            {"letterId": str(uuid4())} if name == "get_referent_action_context" else {},
        ).request_id is None
    assert spec("send_personal_text_mail").open_world
    assert spec("act_on_referent_letter").open_world
    assert spec("send_personal_mail_draft").scope == "workspace.mail.send"
