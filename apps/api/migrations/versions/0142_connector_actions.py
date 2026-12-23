"""Durable, atomic receipts and committed UI invalidations for Claude actions."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0142_connector_actions"
down_revision = "0141_hr_personnel_rollout"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "connector_action_receipts",
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("core_users.id"), primary_key=True),
        sa.Column("request_id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False,
        ),
        sa.Column("tool_name", sa.String(100), nullable=False),
        sa.Column("arguments_hash", sa.String(64), nullable=False),
        sa.Column("result", JSONB, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "connector_workspace_events",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False,
        ),
        sa.Column("payload", JSONB, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_connector_events_created", "connector_workspace_events", ["created_at", "id"],
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup to discard action receipts.")
