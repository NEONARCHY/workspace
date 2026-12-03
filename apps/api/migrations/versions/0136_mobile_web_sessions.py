"""Tie an embedded Workspace session to its native session."""

import sqlalchemy as sa
from alembic import op

revision = "0136_mobile_web_sessions"
down_revision = "0135_restore_sabina_reporting"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("auth_sessions", sa.Column("parent_session_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_auth_sessions_parent", "auth_sessions", "auth_sessions",
        ["parent_session_id"], ["id"], ondelete="CASCADE",
    )
    op.create_index("ix_auth_sessions_parent", "auth_sessions", ["parent_session_id"])


def downgrade() -> None:
    op.execute("DELETE FROM auth_sessions WHERE parent_session_id IS NOT NULL")
    op.drop_index("ix_auth_sessions_parent", table_name="auth_sessions")
    op.drop_constraint("fk_auth_sessions_parent", "auth_sessions", type_="foreignkey")
    op.drop_column("auth_sessions", "parent_session_id")
