"""Current-user profile settings that do not require any assistant entitlement."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncConnection

from ..auth import AuthenticatedUser, require_user
from ..birthday_service import get_birthday, set_birthday
from ..database import get_connection
from .assistant import BirthdayRequest

router = APIRouter(prefix="/profile", tags=["profile"])
User = Annotated[AuthenticatedUser, Depends(require_user)]
Connection = Annotated[AsyncConnection, Depends(get_connection)]


@router.get("/birthday")
async def birthday(user: User, connection: Connection) -> dict[str, int | None]:
    return await get_birthday(connection, user.id)


@router.put("/birthday")
async def update_birthday(
    payload: BirthdayRequest,
    user: User,
    connection: Connection,
) -> dict[str, int | None]:
    return await set_birthday(connection, user.id, payload.month, payload.day)
