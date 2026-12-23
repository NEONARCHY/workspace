import sqlalchemy as sa

from .tables import metadata

suggestion_recipients = sa.Table(
    "workspace_suggestion_recipients", metadata,
    sa.Column(
        "user_id", sa.Uuid(), sa.ForeignKey("core_users.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)
leadership_suggestions = sa.Table(
    "workspace_leadership_suggestions", metadata,
    sa.Column("id", sa.Uuid(), primary_key=True),
    sa.Column("body", sa.Text(), nullable=False),
    sa.Column("author_name", sa.String(240)),
    sa.Column("author_position", sa.String(240)),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint(
        "author_name IS NOT NULL OR author_position IS NULL", name="ck_suggestion_author",
    ),
)
suggestion_deliveries = sa.Table(
    "workspace_suggestion_deliveries", metadata,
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
    sa.Index("ix_suggestion_deliveries_inbox", "recipient_id", "created_at", "suggestion_id"),
)
