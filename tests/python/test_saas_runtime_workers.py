"""Suspension boundaries use fake transactions/providers, never a configured database."""

import asyncio
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from yuksalish_api import mail_delivery, project_import_service
from yuksalish_api.gmail_client import GmailClient, GmailError
from yuksalish_api.object_storage import InMemoryObjectStorage
from yuksalish_api.saas_policy import TenantPolicyError
from yuksalish_api.settings import Settings
from yuksalish_scheduler import main as scheduler
from yuksalish_worker import main as worker


def fake_database():
    connection = AsyncMock(spec=AsyncConnection)
    connection.info = {}
    manager = AsyncMock()
    manager.__aenter__.return_value = connection
    engine = MagicMock(spec=AsyncEngine)
    engine.connect.return_value = manager
    engine.begin.return_value = manager
    return engine, connection


def result_with_row(row):
    result = MagicMock()
    result.mappings.return_value.first.return_value = row
    return result


@pytest.mark.parametrize("saas", [True, False])
def test_project_analysis_never_claims_a_saas_job(monkeypatch, saas):
    settings = Settings(_env_file=None, environment="test", saas_enabled=saas)
    engine, connection = fake_database()
    analyzer = AsyncMock()
    monkeypatch.setattr(project_import_service, "analyze_documents", analyzer)
    if not saas:
        connection.execute.return_value = result_with_row(None)

    assert not asyncio.run(project_import_service.process_next_import(
        engine, InMemoryObjectStorage(), "synthetic-key", settings=settings,
    ))
    analyzer.assert_not_awaited()
    assert engine.begin.call_count == (0 if saas else 1)


@pytest.mark.parametrize("saas", [True, False])
def test_worker_saas_does_not_provision_storage_or_call_private_import(monkeypatch, saas):
    settings = Settings(_env_file=None, environment="test", saas_enabled=saas)
    engine, _ = fake_database()
    storage = AsyncMock()
    process = AsyncMock(return_value=False)
    validate = MagicMock()

    def create_engine(_):
        validate.assert_called_once_with(settings)
        return engine

    monkeypatch.setattr(worker, "get_settings", lambda: settings)
    monkeypatch.setattr(worker, "validate_tenant_deployment", validate)
    monkeypatch.setattr(worker, "create_database_engine", create_engine)
    monkeypatch.setattr(worker, "MinioObjectStorage", lambda _: storage)
    monkeypatch.setattr(worker, "process_next_import", process)
    monkeypatch.setattr(worker.asyncio, "sleep", AsyncMock(side_effect=asyncio.CancelledError))

    with pytest.raises(asyncio.CancelledError):
        asyncio.run(worker.serve())

    assert storage.ensure_ready.await_count == (0 if saas else 1)
    assert process.await_count == (0 if saas else 1)
    engine.dispose.assert_awaited_once()


@pytest.mark.parametrize("entrypoint", [worker, scheduler])
def test_invalid_tenant_deployment_stops_before_opening_a_database(monkeypatch, entrypoint):
    settings = Settings(_env_file=None, environment="test", saas_enabled=True)
    create_engine = MagicMock()
    monkeypatch.setattr(entrypoint, "get_settings", lambda: settings)
    monkeypatch.setattr(entrypoint, "create_database_engine", create_engine)

    with pytest.raises(TenantPolicyError):
        asyncio.run(entrypoint.serve())

    create_engine.assert_not_called()


def test_expired_or_invalid_saas_scheduler_never_opens_a_transaction(monkeypatch):
    engine, _ = fake_database()
    materialize = AsyncMock()
    monkeypatch.setattr(scheduler, "materialize_due_task_cycles", materialize)
    settings = Settings(_env_file=None, environment="test", saas_enabled=True)

    assert asyncio.run(scheduler.process_task_cycles(engine, settings)) == 0
    engine.begin.assert_not_called()
    materialize.assert_not_awaited()


@pytest.mark.parametrize("expires_during_cycle", [True, False])
def test_scheduler_rolls_back_a_cycle_crossing_expiry(monkeypatch, expires_during_cycle):
    engine, connection = fake_database()
    settings = Settings(_env_file=None, environment="test")
    writable = True

    async def materialize(_):
        nonlocal writable
        writable = not expires_during_cycle
        return 3

    monkeypatch.setattr(scheduler, "tenant_can_write", lambda *_: writable)
    monkeypatch.setattr(scheduler, "materialize_due_task_cycles", materialize)

    assert asyncio.run(scheduler.process_task_cycles(engine, settings)) == (
        0 if expires_during_cycle else 3
    )
    assert connection.rollback.await_count == int(expires_during_cycle)


def test_suspended_mail_never_recovers_claims_or_contacts_google():
    engine, connection = fake_database()
    client = AsyncMock(spec=GmailClient)
    settings = Settings(
        _env_file=None, environment="test", saas_enabled=True, gmail_sending_enabled=True,
    )

    assert not asyncio.run(mail_delivery.process_one(engine, settings, client))
    engine.connect.assert_not_called()
    connection.execute.assert_not_awaited()
    client.send.assert_not_awaited()


def mail_worker(monkeypatch):
    engine, connection = fake_database()
    identifier, owner, operation = uuid4(), uuid4(), uuid4()
    row = {
        "id": identifier, "account_id": uuid4(), "owner_user_id": owner,
        "operation_id": operation, "revision": 4,
    }
    actor = {
        "id": owner, "username": "synthetic", "full_name": "Synthetic user",
        "role": "employee", "position_id": None, "department_id": None, "job_title": None,
    }
    connection.execute.side_effect = [
        MagicMock(), result_with_row(row), result_with_row(row), MagicMock(),
        result_with_row(actor), MagicMock(),
    ]
    connection.scalar.return_value = row["account_id"]
    monkeypatch.setattr(mail_delivery, "mail_configured", lambda _: True)
    monkeypatch.setattr(mail_delivery, "ensure_module_action", AsyncMock())
    monkeypatch.setattr(mail_delivery, "validate_signed_sources", AsyncMock())
    token = AsyncMock(return_value=({"email": "synthetic@example.invalid"}, "test-token"))
    monkeypatch.setattr(mail_delivery, "access_token", token)
    monkeypatch.setattr(mail_delivery, "mime_message", AsyncMock(return_value=(b"mime", "")))
    audit = AsyncMock()
    monkeypatch.setattr(mail_delivery, "audit_send", audit)
    client = AsyncMock(spec=GmailClient)
    client.send.return_value = "sent-synthetic"
    settings = Settings(_env_file=None, environment="test", gmail_sending_enabled=True)
    return engine, connection, client, settings, token, audit


@pytest.mark.parametrize("boundary", ["recovery", "claim", "oauth", "provider"])
def test_mail_expiry_stops_before_the_next_external_action(monkeypatch, boundary):
    engine, connection, client, settings, token, audit = mail_worker(monkeypatch)
    writable = True

    # Simulate expiration during real awaited work, without relying on how many
    # policy checks the implementation performs.
    if boundary == "recovery":
        responses = connection.execute.side_effect

        async def execute(*_):
            nonlocal writable
            writable = False
            return next(responses)

        connection.execute.side_effect = execute
    elif boundary == "claim":
        async def account_lock(*_):
            nonlocal writable
            writable = False
            return uuid4()

        connection.scalar.side_effect = account_lock
    elif boundary == "oauth":
        async def permissions(*_):
            nonlocal writable
            writable = False

        monkeypatch.setattr(mail_delivery, "ensure_module_action", permissions)
    else:
        async def render(*_):
            nonlocal writable
            writable = False
            return b"mime", ""

        monkeypatch.setattr(mail_delivery, "mime_message", render)
    monkeypatch.setattr(mail_delivery, "tenant_can_write", lambda *_: writable)

    assert not asyncio.run(mail_delivery.process_one(engine, settings, client))
    client.send.assert_not_awaited()
    audit.assert_not_awaited()
    assert token.await_count == int(boundary == "provider")
    if boundary in {"recovery", "claim"}:
        connection.rollback.assert_awaited_once()
        assert not connection.info.get("_saas_receipt_transaction")
    else:
        paused = connection.execute.call_args.args[0].compile().params
        assert paused["status"] == "queued"
        assert connection.info["_saas_receipt_transaction"] is True


@pytest.mark.parametrize("unknown", [True, False])
def test_inflight_mail_receipt_survives_expiry_without_being_requeued(monkeypatch, unknown):
    engine, connection, client, settings, _, audit = mail_worker(monkeypatch)
    writable = True

    async def send(*_):
        nonlocal writable
        writable = False
        if unknown:
            raise GmailError(502, "Synthetic uncertain delivery")
        return "sent-synthetic"

    client.send.side_effect = send
    monkeypatch.setattr(mail_delivery, "tenant_can_write", lambda *_: writable)

    assert asyncio.run(mail_delivery.process_one(engine, settings, client))
    client.send.assert_awaited_once()
    receipt = connection.execute.call_args.args[0].compile().params
    expected = "unknown" if unknown else "sent"
    assert receipt["status"] == expected
    assert audit.await_args.args[2] == expected
    assert connection.info["_saas_receipt_transaction"] is True

    # A following cycle cannot recover or resend anything while the tenant is suspended.
    calls = connection.execute.await_count
    assert not asyncio.run(mail_delivery.process_one(engine, settings, client))
    assert connection.execute.await_count == calls
    client.send.assert_awaited_once()


def test_standalone_mail_still_sends_and_persists_a_receipt(monkeypatch):
    engine, connection, client, settings, _, audit = mail_worker(monkeypatch)

    assert asyncio.run(mail_delivery.process_one(engine, settings, client))
    client.send.assert_awaited_once()
    assert connection.execute.call_args.args[0].compile().params["status"] == "sent"
    assert audit.await_args.args[2] == "sent"
