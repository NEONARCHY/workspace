import asyncio
import re
from io import BytesIO
from typing import Protocol

from minio import Minio
from minio.commonconfig import CopySource

from .saas_policy import TenantWriteDisabled, tenant_can_write
from .settings import Settings


class ObjectStorageError(RuntimeError):
    pass


_UUID_SEGMENT = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
_DOCUMENT_STAGING_KEY = re.compile(
    rf"(?:workspace-documents|incoming-execution)/{_UUID_SEGMENT}/{_UUID_SEGMENT}",
)


def _ensure_document_staging_key(key: str) -> None:
    if _DOCUMENT_STAGING_KEY.fullmatch(key) is None:
        raise ObjectStorageError("Invalid document staging key")


class ObjectStorage(Protocol):
    async def ensure_ready(self) -> None: ...

    async def put(self, key: str, content: bytes, content_type: str) -> None: ...

    async def get(self, key: str) -> bytes: ...

    async def delete(self, key: str) -> None: ...

    async def discard_uncommitted_document(self, key: str) -> None: ...

    async def copy(self, source_key: str, target_key: str) -> None: ...


class MinioObjectStorage:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._bucket = settings.s3_bucket
        self._client = Minio(
            settings.s3_endpoint,
            access_key=settings.s3_access_key,
            secret_key=settings.s3_secret_key.get_secret_value(),
            secure=settings.s3_secure,
        )

    def _require_writable(self) -> None:
        if not tenant_can_write(self._settings):
            raise TenantWriteDisabled("Organization subscription does not allow file changes")

    async def ensure_ready(self) -> None:
        def ensure() -> None:
            if not self._client.bucket_exists(self._bucket):
                self._require_writable()
                self._client.make_bucket(self._bucket)

        try:
            await asyncio.to_thread(ensure)
        except TenantWriteDisabled:
            raise
        except Exception as error:
            raise ObjectStorageError("Object storage is unavailable") from error

    async def put(self, key: str, content: bytes, content_type: str) -> None:
        def write() -> None:
            # The thread can start after the request has crossed its deadline.
            self._require_writable()
            self._client.put_object(
                self._bucket, key, BytesIO(content), len(content), content_type=content_type,
            )

        try:
            await asyncio.to_thread(write)
        except TenantWriteDisabled:
            raise
        except Exception as error:
            raise ObjectStorageError("File could not be stored") from error

    async def get(self, key: str) -> bytes:
        def read() -> bytes:
            response = self._client.get_object(self._bucket, key)
            try:
                return response.read()
            finally:
                response.close()
                response.release_conn()

        try:
            return await asyncio.to_thread(read)
        except Exception as error:
            raise ObjectStorageError("File could not be read") from error

    async def delete(self, key: str) -> None:
        await self._remove(key, require_writable=True)

    async def discard_uncommitted_document(self, key: str) -> None:
        # Callers pass only random keys stored by a transaction that did not commit.
        _ensure_document_staging_key(key)
        await self._remove(key, require_writable=False)

    async def _remove(self, key: str, *, require_writable: bool) -> None:
        def remove() -> None:
            if require_writable:
                self._require_writable()
            self._client.remove_object(self._bucket, key)

        try:
            await asyncio.to_thread(remove)
        except TenantWriteDisabled:
            raise
        except Exception as error:
            raise ObjectStorageError("File could not be deleted") from error

    async def copy(self, source_key: str, target_key: str) -> None:
        def copy() -> None:
            self._require_writable()
            self._client.copy_object(self._bucket, target_key, CopySource(self._bucket, source_key))

        try:
            await asyncio.to_thread(copy)
        except TenantWriteDisabled:
            raise
        except Exception as error:
            raise ObjectStorageError("File could not be forwarded") from error


class InMemoryObjectStorage:
    def __init__(self) -> None:
        self._objects: dict[str, bytes] = {}

    async def ensure_ready(self) -> None:
        return None

    async def put(self, key: str, content: bytes, content_type: str) -> None:
        del content_type
        self._objects[key] = content

    async def get(self, key: str) -> bytes:
        try:
            return self._objects[key]
        except KeyError as error:
            raise ObjectStorageError("File was not found in object storage") from error

    async def delete(self, key: str) -> None:
        self._objects.pop(key, None)

    async def discard_uncommitted_document(self, key: str) -> None:
        _ensure_document_staging_key(key)
        await self.delete(key)

    async def copy(self, source_key: str, target_key: str) -> None:
        self._objects[target_key] = await self.get(source_key)
