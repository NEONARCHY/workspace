"""Store annual reports and their attachment manifests."""

import sqlalchemy as sa
from alembic import op

revision = "0148_annual_reports"
down_revision = "0147_saas_storage_quota"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "annual_reports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("core_users.id"), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        sa.Column("digest", sa.String(64), nullable=False),
        sa.Column("files", sa.JSON(), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("year", "user_id", name="uq_annual_reports_year_user"),
    )


def downgrade() -> None:
    # Preserve annual reports if an API rollback requires reverting the schema.
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM annual_reports) THEN
                RAISE EXCEPTION 'Annual reports exist. Keep this migration applied.';
            END IF;
        END $$;
    """)
    op.drop_table("annual_reports")
