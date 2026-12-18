"""Preview or apply a reviewed batch inside the single-workspace API runtime."""

import argparse
import asyncio
import json
import sys
from dataclasses import asdict
from pathlib import Path
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import select, text

from yuksalish_api.auth import AuthenticatedUser
from yuksalish_api.database import create_database_engine
from yuksalish_api.errors import WorkspaceRepositoryError
from yuksalish_api.grant_history_import import HistoricalBatch, import_historical_grants
from yuksalish_api.settings import Settings
from yuksalish_api.tables import users


async def run(
    batch: HistoricalBatch,
    actor_id: UUID,
    database: str,
    expected_new: int | None,
) -> None:
    settings = Settings()
    if settings.saas_enabled:
        raise ValueError("Импорт доступен только для одного рабочего пространства")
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
            row = (await connection.execute(select(
                users.c.id, users.c.username, users.c.full_name, users.c.role, users.c.position_id,
                users.c.job_title, users.c.department_id,
            ).where(users.c.id == actor_id, users.c.status == "active"))).mappings().one_or_none()
            if row is None:
                raise ValueError("Активная учётная запись администратора не найдена")
            result = await import_historical_grants(
                connection, AuthenticatedUser(**row), batch, expected_new=expected_new,
            )
        print(json.dumps({
            "mode": "preview" if expected_new is None else "applied",
            "new": sum(not match.existing for match in result),
            "viewer_grants": sum(match.viewers_to_add for match in result),
            "records": [asdict(match) for match in result],
        }, ensure_ascii=False, default=str))
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help="Path to a private, reviewed JSON batch, or - for stdin")
    parser.add_argument("--actor-id", type=UUID, required=True)
    parser.add_argument("--database", required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--expected-new", type=int)
    options = parser.parse_args()
    if options.apply != (options.expected_new is not None) or (
        options.expected_new is not None and options.expected_new < 0
    ):
        parser.error("--apply requires a nonnegative --expected-new")
    try:
        content = (
            sys.stdin.buffer.read(2_000_001)
            if options.input == "-"
            else Path(options.input).read_bytes()
        )
        if len(content) > 2_000_000:
            raise ValueError("Файл импорта превышает 2 МБ")
        batch = HistoricalBatch.model_validate_json(content.decode("utf-8-sig"))
        asyncio.run(run(batch, options.actor_id, options.database, options.expected_new))
    except WorkspaceRepositoryError as error:
        print(error.detail, file=sys.stderr)
        return 1
    except ValidationError as error:
        print(error.errors(include_input=False), file=sys.stderr)
        return 1
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
