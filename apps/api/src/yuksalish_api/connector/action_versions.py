"""Lock a previously authorized object before comparing its optimistic revision."""



from datetime import datetime
from uuid import UUID

from sqlalchemy import Table, select
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from ..errors import WorkspaceRepositoryError


async def lock_current(
    connection: AsyncConnection, table: Table, entity_id: UUID, expected: datetime,
) -> RowMapping:
    row = (await connection.execute(
        select(table).where(table.c.id == entity_id).with_for_update(),
    )).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Объект больше недоступен")
    if row["updated_at"] != expected:
        raise WorkspaceRepositoryError(
            409, "Объект уже изменился. Заново получите разрешённые действия и проверьте данные",
        )
    return row
