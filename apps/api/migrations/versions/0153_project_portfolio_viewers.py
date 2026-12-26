"""Store explicit project portfolio viewers."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0153_project_portfolio_viewers"
down_revision = "0152_manual_chat_members"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "project_hub_portfolio_viewers",
        sa.Column("user_id", uid, sa.ForeignKey("core_users.id"), primary_key=True),
        sa.Column("granted_by_user_id", uid, sa.ForeignKey("core_users.id"), nullable=False),
        sa.Column("granted_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS(SELECT 1 FROM project_hub_portfolio_viewers)")):
        raise RuntimeError("Preserve project portfolio viewers before downgrading this migration")
    op.drop_table("project_hub_portfolio_viewers")
