from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import Field, SecretStr
from sqlalchemy import case, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from ..auth import AuthenticatedUser, require_user
from ..database import get_connection
from ..mobile_push_tables import push_devices
from ..workspace_schemas import ApiModel

router = APIRouter(prefix="/mobile/push", tags=["mobile"])
NativeUser = Annotated[AuthenticatedUser, Depends(require_user)]
Database = Annotated[AsyncConnection, Depends(get_connection)]


class Installation(ApiModel):
    installation_id: UUID


class PushRegistration(Installation):
    token: SecretStr = Field(min_length=32, max_length=256)


def _native_session(user: AuthenticatedUser) -> UUID:
    if user.client_kind != "desktop" or user.session_id is None:
        raise HTTPException(status_code=403, detail="Native session required")
    return user.session_id


@router.get("")
async def status(request: Request, user: NativeUser) -> dict[str, bool]:
    _native_session(user)
    return {"available": bool(getattr(request.app.state, "mobile_push_available", False))}


@router.put("", status_code=204)
async def register(
    body: PushRegistration, request: Request, user: NativeUser, connection: Database,
) -> Response:
    session_id = _native_session(user)
    if not getattr(request.app.state, "mobile_push_available", False):
        raise HTTPException(status_code=503, detail="iPhone push is unavailable")
    token = body.token.get_secret_value().lower()
    if len(token) % 2 or any(char not in "0123456789abcdef" for char in token):
        raise HTTPException(status_code=422, detail="Invalid APNs token")

    now = datetime.now(UTC)
    # One APNs token belongs to one installation. Serialize rebinding the same token.
    await connection.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(token, 0))))
    await connection.execute(delete(push_devices).where(
        push_devices.c.token == token, push_devices.c.id != body.installation_id,
    ))
    same_session = push_devices.c.session_id == session_id
    statement = insert(push_devices).values(
        id=body.installation_id, session_id=session_id, token=token,
        registered_at=now, next_check_at=now,
    )
    await connection.execute(statement.on_conflict_do_update(
        index_elements=[push_devices.c.id],
        set_={
            "session_id": session_id,
            "token": token,
            "registered_at": case((same_session, push_devices.c.registered_at), else_=now),
            "next_check_at": case((same_session, push_devices.c.next_check_at), else_=now),
        },
    ))
    return Response(status_code=204)


@router.delete("", status_code=204)
async def unregister(body: Installation, user: NativeUser, connection: Database) -> Response:
    _native_session(user)
    # The device keeps this random UUID in its own Keychain. Possession lets it
    # turn off a previous login on the same phone without that account's credentials.
    await connection.execute(delete(push_devices).where(push_devices.c.id == body.installation_id))
    return Response(status_code=204)
