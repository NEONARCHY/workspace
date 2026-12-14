"""Per-deployment customer branding; existing installations keep bundled artwork."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0139_workspace_branding"
down_revision = "0138_hisobot_reporting_days"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "workspace_branding",
        sa.Column("id", sa.SmallInteger(), primary_key=True),
        sa.Column("company_name", sa.String(160), nullable=True),
        sa.Column("logo_storage_key", sa.String(240), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("id = 1", name="workspace_branding_singleton"),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM workspace_branding)")):
        raise RuntimeError("Cannot discard configured customer branding")
    op.drop_table("workspace_branding")
