import asyncio

import structlog
from sqlalchemy.ext.asyncio import AsyncEngine

from yuksalish_api.database import create_database_engine
from yuksalish_api.logging import configure_logging
from yuksalish_api.repository import materialize_due_task_cycles
from yuksalish_api.saas_policy import tenant_can_write, validate_tenant_deployment
from yuksalish_api.settings import Settings, get_settings


async def process_task_cycles(engine: AsyncEngine, settings: Settings) -> int:
    if not tenant_can_write(settings, "tasks"):
        return 0
    async with engine.begin() as connection:
        created = await materialize_due_task_cycles(connection)
        # A cycle that crossed the deadline may not create tasks or notices.
        if not tenant_can_write(settings, "tasks"):
            await connection.rollback()
            return 0
        return created


async def serve() -> None:
    configure_logging()
    logger = structlog.get_logger("yuksalish_scheduler")
    settings = get_settings()
    validate_tenant_deployment(settings)
    engine = create_database_engine(settings)
    logger.info("scheduler_ready", jobs=["task_cycles"])
    try:
        while True:
            try:
                created = await process_task_cycles(engine, settings)
                if created:
                    logger.info("task_cycle_occurrences_created", count=created)
            except Exception:
                logger.exception("task_cycle_materialization_failed")
            await asyncio.sleep(30)
    finally:
        await engine.dispose()


def run() -> None:
    asyncio.run(serve())


if __name__ == "__main__":
    run()
