"""Mirror tables for grant contracts read from 1C."""

import sqlalchemy as sa

from .tables import metadata, uuid_type

moment = sa.DateTime(timezone=True)

onec_contracts = sa.Table(
    "onec_contracts", metadata,
    sa.Column("id", uuid_type, primary_key=True), sa.Column("account", sa.String(16)),
    sa.Column("donor", sa.String(500)), sa.Column("contract", sa.String(500)),
    sa.Column("opening", sa.Numeric(24, 2)), sa.Column("received", sa.Numeric(24, 2)),
    sa.Column("spent", sa.Numeric(24, 2)), sa.Column("active", sa.Boolean()),
    sa.Column("project_id", uuid_type),
    sa.Column("created_at", moment), sa.Column("updated_at", moment),
)
onec_sync_state = sa.Table(
    "onec_sync_state", metadata,
    sa.Column("id", sa.Integer(), primary_key=True), sa.Column("start_date", sa.Date()),
    sa.Column("last_attempt_at", moment), sa.Column("last_success_at", moment),
    sa.Column("last_error_code", sa.String(48)),
)
