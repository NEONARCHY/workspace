"""Preview or grant explicit viewing of the register in the API runtime."""

import argparse
import asyncio
import json
import sys
from uuid import UUID

from sqlalchemy import text

from yuksalish_api.auth import load_authenticated_user
from yuksalish_api.database import create_database_engine
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.grant_service import grant_register_access
from yuksalish_api.settings import Settings


async def run(
    actor_id: UUID, database: str, viewer_ids: set[UUID], expected_new: int | None,
) -> None:
    settings = Settings()
    if settings.saas_enabled:
        raise ValueError("Команда доступна только для одного рабочего пространства")
    engine = create_database_engine(settings)
    try:
        async with engine.begin() as connection:
            connection.info["workspace_settings"] = settings
            if expected_new is None:
                await connection.execute(text("SET TRANSACTION READ ONLY"))
            else:
                await connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            actual = await connection.scalar(text("SELECT current_database()"))
            if actual != database:
                raise ValueError(f"Ожидалось подключение к базе {database}, подключена {actual}")
            actor = await load_authenticated_user(connection, actor_id)
            if actor is None:
                raise ValueError("Активная учётная запись администратора не найдена")
            result = await grant_register_access(
                connection, actor, viewer_ids, expected_new=expected_new,
            )
        print(json.dumps({
            "mode": "preview" if expected_new is None else "applied",
            "new": len(result),
            "viewer_ids": [str(viewer_id) for viewer_id in result],
        }))
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actor-id", type=UUID, required=True)
    parser.add_argument("--database", required=True)
    parser.add_argument("--viewer-id", type=UUID, action="append", required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--expected-new", type=int)
    options = parser.parse_args()
    if options.apply != (options.expected_new is not None) or (
        options.expected_new is not None and options.expected_new < 0
    ):
        parser.error("--apply requires a nonnegative --expected-new")
    try:
        asyncio.run(run(
            options.actor_id, options.database, set(options.viewer_id), options.expected_new,
        ))
    except WorkspaceRepositoryError as error:
        print(error.detail, file=sys.stderr)
        return 1
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
