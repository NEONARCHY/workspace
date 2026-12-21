"""Add the private employee suggestions inbox and recipient configuration."""

import sqlalchemy as sa
from alembic import op

revision = "0149_leadership_suggestions"
down_revision = "0148_annual_reports"
branch_labels = None
depends_on = None

_NOTIFICATION_KINDS = (
    "'message','task','approval','trip','calendar','absence','zoom',"
    "'hisobot','support','birthday','feed'"
)


def _notification_kinds(kinds: str) -> None:
    op.drop_constraint("ck_workspace_notifications_kind", "workspace_notifications", type_="check")
    op.create_check_constraint(
        "ck_workspace_notifications_kind", "workspace_notifications", f"kind IN ({kinds})",
    )


def upgrade() -> None:
    op.create_table(
        "workspace_suggestion_recipients",
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("core_users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )
    op.create_table(
        "workspace_leadership_suggestions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("author_name", sa.String(240)),
        sa.Column("author_position", sa.String(240)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "author_name IS NOT NULL OR author_position IS NULL", name="ck_suggestion_author",
        ),
    )
    op.create_table(
        "workspace_suggestion_deliveries",
        sa.Column(
            "recipient_id", sa.Uuid(), sa.ForeignKey("core_users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "suggestion_id", sa.Uuid(),
            sa.ForeignKey("workspace_leadership_suggestions.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_suggestion_deliveries_inbox", "workspace_suggestion_deliveries",
        ["recipient_id", "created_at", "suggestion_id"],
    )
    _notification_kinds(f"{_NOTIFICATION_KINDS},'leadership_suggestion'")


def downgrade() -> None:
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM workspace_leadership_suggestions)
                OR EXISTS (SELECT 1 FROM workspace_suggestion_recipients) THEN
                RAISE EXCEPTION 'Suggestions or recipients exist. Keep this migration applied.';
            END IF;
        END $$;
    """)
    _notification_kinds(_NOTIFICATION_KINDS)
    op.drop_table("workspace_suggestion_deliveries")
    op.drop_table("workspace_leadership_suggestions")
    op.drop_table("workspace_suggestion_recipients")
