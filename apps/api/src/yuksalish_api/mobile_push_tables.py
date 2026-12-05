import sqlalchemy as sa

from .tables import metadata, uuid_type

push_devices = sa.Table(
    "mobile_push_devices",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("session_id", uuid_type, nullable=False),
    sa.Column("token", sa.String(256), nullable=False),
    sa.Column("registered_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("next_check_at", sa.DateTime(timezone=True), nullable=False),
)

push_deliveries = sa.Table(
    "mobile_push_deliveries",
    metadata,
    sa.Column("device_id", uuid_type, primary_key=True),
    sa.Column("notice_id", uuid_type, primary_key=True),
    sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("attempts", sa.SmallInteger(), nullable=False, server_default="0"),
    sa.Column("finished_at", sa.DateTime(timezone=True)),
)
