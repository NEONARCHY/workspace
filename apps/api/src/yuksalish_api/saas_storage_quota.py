"""Durable quota accounting for one organization's dedicated object bucket."""

import asyncio
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from itertools import islice

from sqlalchemy import delete, insert, select, text, update
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine
from sqlalchemy.pool import NullPool

from .saas_policy import TenantWriteDisabled
from .tables import saas_storage_charges, saas_storage_usage

# Advisory locks are scoped to the database. Every tenant has a distinct database.
_STORAGE_LOCK = 781964012
_INVENTORY_BATCH = 1000


class StorageQuotaExceeded(RuntimeError):
    """The tenant's latest storage limit cannot admit the additional bytes."""


@dataclass(frozen=True)
class Charge:
    size: int = 0
    unsettled: bool = False


async def _finish_storage_io(operation: Callable[[], None]) -> None:
    work = asyncio.create_task(asyncio.to_thread(operation))
    try:
        await asyncio.shield(work)
    except asyncio.CancelledError:
        # A cancelled HTTP request must not release its lock while the SDK is writing.
        # The committed reservation also survives shutdown or a lost DB connection.
        await asyncio.gather(work, return_exceptions=True)
        raise


class StorageQuota:
    def __init__(
        self,
        database_url: str,
        inventory: Callable[[], Iterator[tuple[str, int]]],
        current_limit: Callable[[], int],
    ) -> None:
        self._engine = create_async_engine(
            database_url,
            poolclass=NullPool,
            connect_args={
                "timeout": 5,
            },
        )
        self._local_lock = asyncio.Lock()
        self._inventory = inventory
        self._current_limit = current_limit

    @asynccontextmanager
    async def lock(self) -> AsyncIterator["BucketAccounting"]:
        # Use a dedicated non-pooled session. Closing releases the advisory lock even
        # after cancellation, and waiting uploads never exhaust the application's pool.
        async with self._local_lock, self._engine.connect() as connection:
            await connection.execute(text("SET LOCAL lock_timeout = '10s'"))
            await connection.execute(text("SELECT pg_advisory_lock(:key)"), {"key": _STORAGE_LOCK})
            usage = await connection.scalar(select(saas_storage_usage.c.charged_bytes))
            if usage is None:
                usage = await self._initialize(connection)
            await connection.commit()
            yield BucketAccounting(connection, self._current_limit, usage)

    async def _initialize(self, connection: AsyncConnection) -> int:
        total = 0
        # Inventory is only required the first time the installed quota sees a bucket.
        # Existing files count immediately. Import batches to bound memory use.
        inventory = self._inventory()
        while batch := await asyncio.to_thread(lambda: list(islice(inventory, _INVENTORY_BATCH))):
            await connection.execute(
                insert(saas_storage_charges),
                [
                    {"storage_key": key, "charged_bytes": size, "unsettled": False}
                    for key, size in batch
                ],
            )
            total += sum(size for _, size in batch)
        await connection.execute(insert(saas_storage_usage).values(id=1, charged_bytes=total))
        return total


class BucketAccounting:
    def __init__(
        self,
        connection: AsyncConnection,
        current_limit: Callable[[], int],
        used: int,
    ) -> None:
        self._connection = connection
        self._current_limit = current_limit
        self._used = used

    async def _charge(self, key: str) -> Charge:
        row = (
            await self._connection.execute(
                select(
                    saas_storage_charges.c.charged_bytes, saas_storage_charges.c.unsettled
                ).where(saas_storage_charges.c.storage_key == key)
            )
        ).one_or_none()
        return Charge(*row) if row is not None else Charge()

    async def _save(self, key: str, previous: Charge, charge: Charge) -> None:
        if charge.size == 0 and not charge.unsettled:
            await self._connection.execute(
                delete(saas_storage_charges).where(
                    saas_storage_charges.c.storage_key == key,
                )
            )
        else:
            values = {"charged_bytes": charge.size, "unsettled": charge.unsettled}
            await self._connection.execute(
                postgresql_insert(saas_storage_charges)
                .values(storage_key=key, **values)
                .on_conflict_do_update(
                    index_elements=[saas_storage_charges.c.storage_key], set_=values
                )
            )
        new_total = self._used - previous.size + charge.size
        await self._connection.execute(update(saas_storage_usage).values(charged_bytes=new_total))
        await self._connection.commit()
        self._used = new_total

    async def write(self, key: str, size: int, operation: Callable[[], None]) -> None:
        previous = await self._charge(key)
        reservation = Charge(max(previous.size, size), unsettled=True)
        proposed_total = self._used - previous.size + reservation.size

        def check_limit() -> None:
            # Deletions and size-neutral replacements remain possible when an owner
            # lowers the limit below current usage.
            limit = self._current_limit()
            if reservation.size > previous.size and proposed_total > limit:
                raise StorageQuotaExceeded()

        check_limit()
        await self._save(key, previous, reservation)

        def write_with_current_policy() -> None:
            check_limit()
            operation()

        try:
            await _finish_storage_io(write_with_current_policy)
        except (TenantWriteDisabled, StorageQuotaExceeded):
            # These are application checks, raised before invoking MinIO.
            await self._save(key, reservation, previous)
            raise
        if not previous.unsettled:
            await self._save(key, reservation, Charge(size))
        # An ambiguous earlier PUT may still arrive. Keep its upper bound until an
        # offline ledger rebuild can inventory the bucket with all writers stopped.

    async def remove(self, key: str, operation: Callable[[], None]) -> None:
        previous = await self._charge(key)
        await _finish_storage_io(operation)
        if not previous.unsettled:
            await self._save(key, previous, Charge())
