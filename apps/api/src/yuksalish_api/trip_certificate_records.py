"""The single editable certificate associated with a trip request."""

from collections.abc import Sequence
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from .tables import metadata, uuid_type

trip_certificates = sa.Table(
    "trip_travel_certificates", metadata,
    sa.Column("request_id", uuid_type, primary_key=True),
    sa.Column("people", JSONB, nullable=False),
    sa.Column("chair", sa.String(300), nullable=False),
    sa.Column("marks", JSONB, nullable=False),
    sa.Column("revision", sa.Integer, nullable=False),
)


async def save_issued_people(
    connection: AsyncConnection, request_id: UUID, people: Sequence[tuple[str, str]],
    chair: str,
) -> None:
    values = {"people": [name for name, _ in people], "chair": chair}
    insert = pg_insert(trip_certificates).values(
        request_id=request_id, marks=[], revision=0, **values,
    )
    await connection.execute(insert.on_conflict_do_update(
        index_elements=[trip_certificates.c.request_id], set_=values,
    ))
