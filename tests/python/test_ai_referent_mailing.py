from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI, Request

from yuksalish_api import ai_referent_mailing as mailing
from yuksalish_api.ai_referent_schemas import AIReferentMailingRecipient, OfflineAuthorityStatus
from yuksalish_api.routers import ai_referent_shared
from yuksalish_api.settings import Settings


@pytest.fixture
def anyio_backend():
    return "asyncio"


def test_mailing_defaults_to_enabled(monkeypatch):
    monkeypatch.delenv("YUKSALISH_AI_REFERENT_MAILING_ENABLED", raising=False)

    assert Settings(_env_file=None).ai_referent_mailing_enabled is True
    assert OfflineAuthorityStatus(writable=True, mode="legacy").mailing_enabled is True


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("override", "mailing_version", "grouped_version", "supported", "grouped"),
    [
        (None, 0, 1, False, False), (None, 1, 0, True, False),
        (None, 1, 1, True, True), (None, 1, 2, True, False),
        (None, 2, 0, False, False), ("false", 1, 1, False, False),
    ],
)
async def test_only_compatible_workers_receive_mailing_jobs(
    monkeypatch, override, mailing_version, grouped_version, supported, grouped,
):
    if override is None:
        monkeypatch.delenv("YUKSALISH_AI_REFERENT_MAILING_ENABLED", raising=False)
    else:
        monkeypatch.setenv("YUKSALISH_AI_REFERENT_MAILING_ENABLED", override)
    app = FastAPI()
    app.state.settings = Settings(_env_file=None)
    claim_job = AsyncMock(return_value=None)
    monkeypatch.setattr(ai_referent_shared, "claim_job", claim_job)
    request = Request({"type": "http", "app": app})
    connection = object()

    await ai_referent_shared.post_claim(
        request, connection, "mailing-worker", mailing_version, grouped_version,
    )

    claim_job.assert_awaited_once_with(
        connection, "mailing-worker", mailing_supported=supported,
        grouped_mailing_supported=grouped,
    )


@pytest.mark.anyio
async def test_mailing_groups_addresses_by_channel_and_keeps_directory_aliases(monkeypatch):
    inputs = [
        ("one@exat.uz", "exat"), ("two@example.test", "webmail"), ("DIRECTORY", "exat"),
        ("three@EXAT.UZ", "exat"), ("four@example.test", "webmail"),
    ]
    rows = [AIReferentMailingRecipient(
        id=uuid4(), address=address, organization=address, route=route,
        status="draft", detail="", attempts=0,
    ) for address, route in inputs]
    group = AsyncMock()
    single = AsyncMock()
    monkeypatch.setattr(mailing, "_enqueue_group", group)
    monkeypatch.setattr(mailing, "enqueue_recipient", single)
    connection, letter, actor = object(), {"id": uuid4()}, uuid4()

    await mailing.enqueue_mailing(connection, letter, rows, actor)

    assert [call.args for call in group.await_args_list] == [
        (connection, letter, [rows[0], rows[3]], actor),
        (connection, letter, [rows[1], rows[4]], actor),
    ]
    single.assert_awaited_once_with(connection, letter, rows[2], actor)
