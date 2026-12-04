"""Register iPhone installations and record APNs delivery attempts."""

import sqlalchemy as sa
from alembic import op

revision = "0137_mobile_push"
down_revision = "0136_mobile_web_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mobile_push_devices",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "session_id", sa.Uuid(), sa.ForeignKey("auth_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("token", sa.String(256), nullable=False, unique=True),
        sa.Column("registered_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("next_check_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_mobile_push_devices_next", "mobile_push_devices", ["next_check_at"])
    op.create_index("ix_mobile_push_devices_session", "mobile_push_devices", ["session_id"])
    op.create_table(
        "mobile_push_deliveries",
        sa.Column(
            "device_id", sa.Uuid(), sa.ForeignKey("mobile_push_devices.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "notice_id", sa.Uuid(), sa.ForeignKey("workspace_notifications.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.SmallInteger(), nullable=False, server_default="0"),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
    )
    op.create_index(
        "ix_mobile_push_deliveries_due", "mobile_push_deliveries", ["device_id", "due_at"],
        postgresql_where=sa.text("finished_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_table("mobile_push_deliveries")
    op.drop_table("mobile_push_devices")
