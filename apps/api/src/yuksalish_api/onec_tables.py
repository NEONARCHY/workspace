"""Mirror tables for receipts read from 1C."""

import sqlalchemy as sa

from .tables import metadata, uuid_type

moment = sa.DateTime(timezone=True)

onec_receipts = sa.Table(
    "onec_receipts", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("source_ref", sa.String(240)), sa.Column("number", sa.String(64)),
    sa.Column("received_on", sa.Date()), sa.Column("amount", sa.Numeric(30, 2)),
    sa.Column("currency", sa.String(3)), sa.Column("counterparty", sa.String(500)),
    sa.Column("contract_ref", sa.String(36)), sa.Column("contract_title", sa.String(500)),
    sa.Column("purpose", sa.Text()), sa.Column("active", sa.Boolean()),
    sa.Column("project_id", uuid_type), sa.Column("assigned_by_contract", sa.Boolean()),
    sa.Column("created_at", moment), sa.Column("updated_at", moment),
)
onec_contract_projects = sa.Table(
    "onec_contract_projects", metadata,
    sa.Column("contract_ref", sa.String(36), primary_key=True),
    sa.Column("project_id", uuid_type), sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", moment),
)
onec_sync_state = sa.Table(
    "onec_sync_state", metadata,
    sa.Column("id", sa.Integer(), primary_key=True), sa.Column("start_date", sa.Date()),
    sa.Column("last_attempt_at", moment), sa.Column("last_success_at", moment),
    sa.Column("last_error_code", sa.String(48)),
)
