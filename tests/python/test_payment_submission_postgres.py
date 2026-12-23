import os
from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import create_async_engine

from yuksalish_api.auth import load_authenticated_user
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.object_storage import InMemoryObjectStorage, ObjectStorageError
from yuksalish_api.payment_submission import PaymentSourceFile, submit_payment
from yuksalish_api.repository import find_active_user_by_username
from yuksalish_api.seed import seed_demo_data
from yuksalish_api.tables import approval_requests, attachments
from yuksalish_api.workspace_schemas import SubmitApprovalRequest


class FailedSecondUpload(InMemoryObjectStorage):
    def __init__(self) -> None:
        super().__init__()
        self.first_key: str | None = None

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        if self.first_key is not None:
            raise ObjectStorageError("Fixture storage failure")
        self.first_key = key
        await super().put(key, data, content_type)


@pytest.mark.anyio
@pytest.mark.postgres
async def test_submit_payment_rolls_back_then_reuses_the_same_submission() -> None:
    url = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
    if not url:
        pytest.skip("YUKSALISH_TEST_DATABASE_URL is not configured")
    engine = create_async_engine(url)
    try:
        await seed_demo_data(engine)
        async with engine.connect() as connection:
            transaction = await connection.begin()
            try:
                row = await find_active_user_by_username(connection, "aziza")
                assert row is not None
                actor = await load_authenticated_user(connection, row["id"])
                assert actor is not None
                payload = SubmitApprovalRequest(
                    request_id=uuid4(), title="Payment submission fixture", amount=1000,
                )
                files = [
                    PaymentSourceFile("primary", "invoice.txt", "text/plain", b"Fixture invoice"),
                    PaymentSourceFile("additional", "note.txt", "text/plain", b"Fixture note"),
                ]
                failed_storage = FailedSecondUpload()
                with pytest.raises(ObjectStorageError):
                    await submit_payment(connection, actor, payload, failed_storage, files)
                assert failed_storage.first_key is not None
                with pytest.raises(ObjectStorageError):
                    await failed_storage.get(failed_storage.first_key)
                assert await connection.scalar(select(approval_requests.c.id).where(
                    approval_requests.c.id == payload.request_id,
                )) is None

                storage = InMemoryObjectStorage()
                detail, created = await submit_payment(connection, actor, payload, storage, files)
                assert created and detail.request.status == "running"
                assert detail.request.id == str(payload.request_id)
                assert [(item.file_name, item.document_role) for item in detail.attachments] == [
                    ("invoice.txt", "primary"), ("note.txt", "additional"),
                ]
                repeated, created = await submit_payment(connection, actor, payload, storage, files)
                assert not created and repeated == detail
                assert await connection.scalar(select(func.count()).select_from(attachments).where(
                    attachments.c.owner_id == payload.request_id,
                )) == 2
                changed = [files[0], PaymentSourceFile(
                    "additional", "note.txt", "text/plain", b"Different bytes",
                )]
                with pytest.raises(WorkspaceRepositoryError) as conflict:
                    await submit_payment(connection, actor, payload, storage, changed)
                assert conflict.value.status_code == 409
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()
