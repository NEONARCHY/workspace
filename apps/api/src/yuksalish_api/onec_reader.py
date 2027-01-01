"""Periodic 1C reader, run in its own container: python -m yuksalish_api.onec_reader"""

import asyncio
import os
from datetime import datetime

import structlog
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from .database import create_database_engine
from .logging import configure_logging
from .onec_service import TASHKENT, apply_contracts, record_attempt
from .onec_statement import OnecError
from .onec_web import read_contracts
from .settings import Settings, get_settings

logger = structlog.get_logger("yuksalish_onec")
CYCLE_TIMEOUT_SECONDS = 300


async def run_cycle(engine: AsyncEngine, settings: Settings) -> bool:
    start = settings.onec_start_date
    if start is None:
        logger.error("onec_read_failed", code="configuration")
        return False
    try:
        # The browser works before any database transaction is opened.
        async with asyncio.timeout(CYCLE_TIMEOUT_SECONDS):
            snapshot = await read_contracts(
                settings, datetime.now(TASHKENT).date(),
                os.environ.get("ONEC_BROWSER_PATH"), os.environ.get("ONEC_BROWSER_PROXY"),
            )
        async with engine.begin() as connection:
            changed = await apply_contracts(connection, snapshot, start)
    except (OnecError, TimeoutError) as error:
        code = error.code if isinstance(error, OnecError) else "timeout"
        logger.error("onec_read_failed", code=code)
        async with engine.begin() as connection:
            await record_attempt(connection, start, code)
        return False
    logger.info("onec_read", contracts=len(snapshot), changed=changed)
    return True


async def serve() -> None:
    configure_logging()
    settings = get_settings()
    if not settings.onec_enabled:
        logger.info("onec_reader_disabled")
        return
    engine = create_database_engine(settings)
    try:
        while True:
            try:
                await run_cycle(engine, settings)
            except SQLAlchemyError as error:
                logger.error("onec_store_failed", error_type=type(error).__name__)
            await asyncio.sleep(settings.onec_sync_minutes * 60)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(serve())
