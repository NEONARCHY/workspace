"""Allow administrators to require reports on selected calendar days."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0138_hisobot_reporting_days"
down_revision = "0137_grant_registry"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "hisobot_reporting_days",
        sa.Column("report_date", sa.Date(), primary_key=True),
        sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    connection = op.get_bind()
    if connection.scalar(sa.text("SELECT EXISTS (SELECT 1 FROM hisobot_reporting_days)")):
        raise RuntimeError("Cannot remove configured Hisobot reporting days")
    op.drop_table("hisobot_reporting_days")
