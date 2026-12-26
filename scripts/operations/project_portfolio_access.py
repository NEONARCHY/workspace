"""Preview or grant project portfolio viewing in the Workspace API runtime."""

import argparse
import asyncio
import json
import sys
from uuid import UUID

from sqlalchemy import text

from yuksalish_api.auth import load_authenticated_user
from yuksalish_api.database import create_database_engine
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.project_hub_service import grant_project_portfolio_access
from yuksalish_api.settings import Settings


async def run(
    actor_id: UUID, database: str, user_ids: set[UUID], expected_new: int | None,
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
            if await connection.scalar(text("SELECT current_database()")) != database:
                raise ValueError("Указана другая база данных")
            actor = await load_authenticated_user(connection, actor_id)
            if actor is None:
                raise ValueError("Активная учётная запись администратора не найдена")
            missing = await grant_project_portfolio_access(
                connection, actor, user_ids, expected_new=expected_new,
            )
        print(json.dumps({
            "mode": "preview" if expected_new is None else "applied",
            "new": len(missing),
        }))
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actor-id", required=True, type=UUID)
    parser.add_argument("--database", required=True)
    parser.add_argument("--viewer-id", action="append", required=True, type=UUID)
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
