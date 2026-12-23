"""Submit a payment and its initial documents in a single database transaction."""

import asyncio
import hashlib
import json
import logging
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncConnection

from .access_control import ensure_module_action
from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError
from .image_metadata import image_dimensions
from .object_storage import ObjectStorage, ObjectStorageError
from .repository import create_approval_request, create_attachment, read_approval_request
from .tables import approval_request_versions, approval_requests
from .workspace_schemas import ApprovalRequestDetail, SubmitApprovalRequest

MAX_FILES = 20
MAX_FILE_BYTES = 25 * 1024 * 1024
# Leave room for multipart overhead under the public gateway's 90,000,000-byte cap.
MAX_TOTAL_MIB = 80
MAX_TOTAL_BYTES = MAX_TOTAL_MIB * 1024 * 1024
MAX_PAYLOAD_BYTES = 512 * 1024
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class PaymentSourceFile:
    role: Literal["primary", "additional"]
    name: str
    content_type: str
    content: bytes


async def submit_payment(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    payload: SubmitApprovalRequest,
    storage: ObjectStorage,
    files: Sequence[PaymentSourceFile],
) -> tuple[ApprovalRequestDetail, bool]:
    await ensure_module_action(connection, user, "payment_requests", "create")
    request_id = payload.request_id
    digests = [hashlib.sha256(file.content).hexdigest() for file in files]
    fingerprint = hashlib.sha256(json.dumps({
        "payload": payload.model_dump(mode="json"),
        "files": [[file.role, file.name, file.content_type, digest]
                  for file, digest in zip(files, digests, strict=True)],
    }, sort_keys=True).encode()).hexdigest()
    keys: list[str] = []
    try:
        async with connection.begin_nested():
            await connection.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(
                "payment-submission:" + str(request_id), 0,
            ))))
            existing = (await connection.execute(select(
                approval_requests.c.requester_user_id, approval_request_versions.c.payload,
            ).select_from(approval_requests.outerjoin(
                approval_request_versions,
                (approval_request_versions.c.request_id == approval_requests.c.id)
                & (approval_request_versions.c.version == 1),
            )).where(approval_requests.c.id == request_id))).mappings().first()
            if existing is not None:
                initial = existing["payload"] or {}
                if (existing["requester_user_id"] != user.id
                        or initial.get("_submission_hash") != fingerprint):
                    raise WorkspaceRepositoryError(409, "Этот номер отправки уже использован")
                return await read_approval_request(connection, user, request_id), False

            await create_approval_request(
                connection, user, payload, request_id=request_id, submission_hash=fingerprint,
            )
            for file, digest in zip(files, digests, strict=True):
                key = f"approval_request/{request_id}/{uuid4()}"
                keys.append(key)
                await storage.put(key, file.content, file.content_type)
                width, height = await asyncio.to_thread(
                    image_dimensions, file.content, file.content_type,
                )
                await create_attachment(
                    connection, user, "approval_request", request_id, file_name=file.name,
                    content_type=file.content_type, byte_size=len(file.content), sha256=digest,
                    storage_key=key, document_role=file.role,
                    image_width=width, image_height=height,
                )
            result = await read_approval_request(connection, user, request_id)
    except BaseException:
        for key in keys:
            try:
                await storage.delete(key)
            except ObjectStorageError:
                logger.warning("Could not clean an uncommitted payment attachment")
        raise
    return result, True
