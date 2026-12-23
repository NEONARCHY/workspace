"""Relay committed connector invalidations to the main API's live clients."""

import asyncio

import structlog
from sqlalchemy import delete, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from ..events import WorkspaceEventBus
from .contracts import obj
from .tables import workspace_events


async def relay_once(engine: AsyncEngine, bus: WorkspaceEventBus) -> int:
    async with engine.begin() as c:
        rows = (await c.execute(
            select(workspace_events).order_by(workspace_events.c.created_at, workspace_events.c.id)
            .limit(100).with_for_update(skip_locked=True),
        )).mappings().all()
        for row in rows:
            # These events contain no message bodies, names, amounts or file metadata.
            # Publishing before deleting permits a harmless repeat after a crash.
            async with asyncio.timeout(3):
                await bus.publish(obj(row["payload"]))
        if rows:
            await c.execute(delete(workspace_events).where(
                workspace_events.c.id.in_([row["id"] for row in rows]),
            ))
        return len(rows)


async def relay_events(engine: AsyncEngine, bus: WorkspaceEventBus) -> None:
    logger = structlog.get_logger("connector_events")
    while True:
        try:
            await relay_once(engine, bus)
        except (SQLAlchemyError, TimeoutError, OSError) as error:
            logger.warning("connector_event_relay_failed", error_type=type(error).__name__)
        await asyncio.sleep(1)
