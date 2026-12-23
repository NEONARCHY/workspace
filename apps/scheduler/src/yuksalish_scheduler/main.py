import asyncio

import structlog
from sqlalchemy.ext.asyncio import AsyncEngine

from yuksalish_api.database import create_database_engine
from yuksalish_api.logging import configure_logging
from yuksalish_api.repository import materialize_due_task_cycles
from yuksalish_api.saas_box_license import BoxLicenseClient, box_background_admission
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
    box_license = (
        BoxLicenseClient(settings)
        if settings.saas_enabled and settings.saas_box_token.get_secret_value() else None
    )
    engine = create_database_engine(settings)
    logger.info("scheduler_ready", jobs=["task_cycles"])
    try:
        while True:
            try:
                async with box_background_admission(box_license) as admitted:
                    if admitted and (created := await process_task_cycles(engine, settings)):
                        logger.info("task_cycle_occurrences_created", count=created)
            except Exception:
                logger.exception("task_cycle_materialization_failed")
            await asyncio.sleep(30)
    finally:
        if box_license is not None:
            await box_license.aclose()
        await engine.dispose()


def run() -> None:
    asyncio.run(serve())


if __name__ == "__main__":
    run()
