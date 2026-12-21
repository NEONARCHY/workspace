"""Only a fake MinIO SDK is used; no real bucket or file is accessed."""

import asyncio
from contextlib import asynccontextmanager
from unittest.mock import MagicMock
from uuid import uuid4

import pytest

from yuksalish_api import object_storage
from yuksalish_api.saas_policy import TenantWriteDisabled
from yuksalish_api.settings import Settings


def storage_and_client(monkeypatch, *, saas=True):
    client = MagicMock()
    client.bucket_exists.return_value = False
    monkeypatch.setattr(object_storage, "Minio", MagicMock(return_value=client))
    settings = Settings(_env_file=None, environment="test", saas_enabled=saas)
    return object_storage.MinioObjectStorage(settings), client


async def mutate(storage, operation):
    if operation == "put":
        await storage.put("synthetic-key", b"synthetic-file", "text/plain")
    elif operation == "delete":
        await storage.delete("synthetic-key")
    elif operation == "copy":
        await storage.copy("synthetic-source", "synthetic-target")
    else:
        await storage.ensure_ready()


@pytest.mark.parametrize("operation", ["put", "delete", "copy", "ensure"])
def test_expired_or_invalid_tenant_cannot_mutate_storage(monkeypatch, operation):
    storage, client = storage_and_client(monkeypatch)

    with pytest.raises(TenantWriteDisabled):
        asyncio.run(mutate(storage, operation))

    client.put_object.assert_not_called()
    client.remove_object.assert_not_called()
    client.copy_object.assert_not_called()
    client.make_bucket.assert_not_called()


@pytest.mark.parametrize("operation", ["put", "delete", "copy", "ensure"])
def test_expiry_while_waiting_for_thread_executor_stops_the_actual_storage_write(
    monkeypatch, operation,
):
    storage, client = storage_and_client(monkeypatch)
    writable = True
    monkeypatch.setattr(object_storage, "tenant_can_write", lambda *_: writable)

    async def delayed_executor(callback, *args, **kwargs):
        nonlocal writable
        # Admission/streaming finished before expiry; the write itself starts later.
        writable = False
        return callback(*args, **kwargs)

    monkeypatch.setattr(object_storage.asyncio, "to_thread", delayed_executor)

    with pytest.raises(TenantWriteDisabled):
        asyncio.run(mutate(storage, operation))

    client.put_object.assert_not_called()
    client.remove_object.assert_not_called()
    client.copy_object.assert_not_called()
    client.make_bucket.assert_not_called()


@pytest.mark.parametrize("operation", ["put", "delete", "copy", "ensure"])
def test_standalone_storage_keeps_its_existing_behavior(monkeypatch, operation):
    storage, client = storage_and_client(monkeypatch, saas=False)

    asyncio.run(mutate(storage, operation))

    expected = {
        "put": client.put_object, "delete": client.remove_object,
        "copy": client.copy_object, "ensure": client.make_bucket,
    }
    expected[operation].assert_called_once()


def test_expired_tenant_can_read_existing_files_and_probe_an_existing_bucket(monkeypatch):
    storage, client = storage_and_client(monkeypatch)
    client.bucket_exists.return_value = True
    response = MagicMock()
    response.read.return_value = b"existing-synthetic-file"
    client.get_object.return_value = response

    assert asyncio.run(storage.get("synthetic-key")) == b"existing-synthetic-file"
    asyncio.run(storage.ensure_ready())

    response.close.assert_called_once()
    response.release_conn.assert_called_once()
    client.make_bucket.assert_not_called()


def test_expiry_allows_only_internal_document_rollback_cleanup(monkeypatch):
    storage, client = storage_and_client(monkeypatch)
    staged = f"workspace-documents/{uuid4()}/{uuid4()}"
    with pytest.raises(TenantWriteDisabled):
        asyncio.run(storage.delete(staged))
    with pytest.raises(object_storage.ObjectStorageError, match="Invalid document staging key"):
        asyncio.run(storage.discard_uncommitted_document(f"attachments/{uuid4()}/{uuid4()}"))
    client.remove_object.assert_not_called()

    class Accounting:
        async def remove(self, key, operation):
            assert key == staged
            operation()

    @asynccontextmanager
    async def lock():
        yield Accounting()

    monkeypatch.setattr(storage._quota, "lock", lock)
    asyncio.run(storage.discard_uncommitted_document(staged))
    client.remove_object.assert_called_once_with("workspace-files", staged)
