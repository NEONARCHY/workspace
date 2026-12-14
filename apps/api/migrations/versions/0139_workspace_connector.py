"""OAuth security state for the opt-in external Workspace connector."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0139_workspace_connector"
down_revision = "0138_hisobot_reporting_days"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "connector_authorization_requests",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("client_id", sa.String(120), nullable=False),
        sa.Column("params", JSONB, nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "connector_grants",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("core_users.id"), nullable=False),
        sa.Column("client_id", sa.String(120), nullable=False),
        sa.Column("resource", sa.String(300), nullable=False),
        sa.Column("scopes", JSONB, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "connector_authorization_codes",
        sa.Column("hash", sa.String(64), primary_key=True),
        sa.Column(
            "grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False
        ),
        sa.Column("params", JSONB, nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "connector_tokens",
        sa.Column("hash", sa.String(64), primary_key=True),
        sa.Column(
            "grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False
        ),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("scopes", JSONB, nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_connector_tokens_grant", "connector_tokens", ["grant_id"])


def downgrade() -> None:
    raise RuntimeError("Preserve connector revocation/security history on application rollback")
