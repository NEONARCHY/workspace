import asyncio
from datetime import date
from uuid import uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from test_personnel_dossiers import scenario
from yuksalish_api import talent_pool
from yuksalish_api.auth import require_user
from yuksalish_api.database import get_connection
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.routers.talent_pool import router
from yuksalish_api.tables import audit_events


def test_resume_format_and_size() -> None:
    with pytest.raises(WorkspaceRepositoryError) as wrong:
        talent_pool.validate_resume("candidate.docx", b"not a zip")
    assert wrong.value.status_code == 422
    with pytest.raises(WorkspaceRepositoryError) as too_large:
        talent_pool.validate_resume("test.pdf", b"a" * (talent_pool.MAX_RESUME_BYTES + 1))
    assert too_large.value.status_code == 413
    assert talent_pool.validate_resume("../candidate.pdf", b"%PDF-1.7").name == "candidate.pdf"


def test_hr_reserve_http_is_private_and_updates_are_atomic() -> None:
    async def run() -> None:
        async with scenario() as (connection, actors):
            app = FastAPI()
            app.include_router(router, prefix="/api/v1")
            actor = actors["employee"]

            async def test_connection():
                yield connection

            app.dependency_overrides[get_connection] = test_connection
            app.dependency_overrides[require_user] = lambda: actor
            id = uuid4()
            root = "/api/v1/hr/talent-pool"
            route = f"{root}/{id}"
            candidate = talent_pool.CandidateWrite(
                full_name="QA Candidate", direction="Project delivery", contact="qa@example.test",
                received_on=date(2026, 12, 17), revision=0,
            )
            metadata = candidate.model_dump_json(by_alias=True)
            pdf = b"%PDF-1.7\nsynthetic test only"
            multipart = {
                "candidate": (None, metadata),
                "resume": ("QA resume.pdf", pdf, "application/pdf"),
            }
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as cli:
                assert (await cli.put(route, files=multipart)).status_code == 403
                assert (await cli.post(f"{root}/search", json={})).status_code == 403
                actor = actors["hr"]
                missing = await cli.put(route, files={"candidate": (None, metadata)})
                assert missing.status_code == 422
                assert (await cli.get(route)).status_code == 404
                created = await cli.put(route, files=multipart)
                assert created.status_code == 200, created.text
                assert created.headers["cache-control"] == "private, no-store"
                assert created.json()["revision"] == 1
                assert created.json()["resumeName"] == "QA resume.pdf"
                stale = await cli.put(route, files=multipart)
                assert stale.status_code == 409
                listing = await cli.post(
                    f"{root}/search", json={"query": "proJECT", "status": "reserve"},
                )
                [item] = listing.json()["items"]
                assert item["fullName"] == candidate.full_name
                assert "contact" not in item and "resumeName" not in item
                assert listing.json()["directions"] == ["Project delivery"]
                saved = await cli.put(route, files={"candidate": (None, candidate.model_copy(
                    update={"revision": 1, "status": "archived"},
                ).model_dump_json(by_alias=True))})
                assert saved.json()["status"] == "archived"
                assert saved.json()["revision"] == 2
                assert (await cli.get(f"{route}/resume?revision=1")).status_code == 409
                resumed = await cli.get(f"{route}/resume?revision=2")
                assert resumed.content == pdf
                assert resumed.headers["x-content-type-options"] == "nosniff"
                assert "attachment" in resumed.headers["content-disposition"]
                actor = actors["deputy"]
                assert (await cli.get(route)).status_code == 403
                assert (await cli.get(f"{route}/resume?revision=2")).status_code == 403
                actor = actors["admin"]
                assert (await cli.get(route)).status_code == 200
                events = (await connection.scalars(select(audit_events.c.details).where(
                    audit_events.c.target_id == id,
                ))).all()
                assert events == [{"revision": 1}, {"revision": 2}, {"revision": 2}]

    asyncio.run(run())
