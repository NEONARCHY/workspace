"""Store explicit read access to historical grant records."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0145_grant_history_viewers"
down_revision = "0144_grant_history_import"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "grant_history_viewers",
        sa.Column("grant_id", uid, sa.ForeignKey("grant_requests.id", ondelete="CASCADE"),
                  primary_key=True),
        sa.Column("user_id", uid, sa.ForeignKey("core_users.id"), primary_key=True),
        sa.Column("granted_by_user_id", uid, sa.ForeignKey("core_users.id"), nullable=False),
        sa.Column("granted_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_grant_history_viewers_user", "grant_history_viewers", ["user_id"])


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS(SELECT 1 FROM grant_history_viewers)")):
        raise RuntimeError("Preserve historical grant viewers before downgrading this migration")
    op.drop_table("grant_history_viewers")
