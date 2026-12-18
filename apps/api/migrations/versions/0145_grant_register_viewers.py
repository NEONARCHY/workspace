"""Store explicit viewers of the grants register."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0145_grant_register_viewers"
down_revision = "0144_grant_history_import"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "grant_register_viewers",
        sa.Column("user_id", uid, sa.ForeignKey("core_users.id"), primary_key=True),
        sa.Column("granted_by_user_id", uid, sa.ForeignKey("core_users.id"), nullable=False),
        sa.Column("granted_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS(SELECT 1 FROM grant_register_viewers)")):
        raise RuntimeError("Preserve grants register viewers before downgrading this migration")
    op.drop_table("grant_register_viewers")
