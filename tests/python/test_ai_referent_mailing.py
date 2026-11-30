from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI, Request

from yuksalish_api.ai_referent_schemas import OfflineAuthorityStatus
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
    ("override", "mailing_version", "supported"),
    [(None, 0, False), (None, 1, True), (None, 2, False), ("false", 1, False)],
)
async def test_only_compatible_workers_receive_mailing_jobs(
    monkeypatch, override, mailing_version, supported,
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

    await ai_referent_shared.post_claim(request, connection, "mailing-worker", mailing_version)

    claim_job.assert_awaited_once_with(connection, "mailing-worker", mailing_supported=supported)
