"""Mirror grant contracts read from 1C and their Workspace projects."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0154_onec_contracts"
down_revision = "0153_project_portfolio_viewers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uid = postgresql.UUID(as_uuid=True)
    moment = sa.DateTime(timezone=True)
    op.create_table(
        "onec_contracts",
        sa.Column("id", uid, primary_key=True),
        sa.Column("account", sa.String(16), nullable=False),
        sa.Column("donor", sa.String(500), nullable=False),
        sa.Column("contract", sa.String(500), nullable=False),
        sa.Column("opening", sa.Numeric(24, 2), nullable=False),
        sa.Column("received", sa.Numeric(24, 2), nullable=False),
        sa.Column("spent", sa.Numeric(24, 2), nullable=False),
        # False when the last complete report no longer contains the contract.
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("project_id", uid, sa.ForeignKey("project_hub_projects.id")),
        sa.Column("created_at", moment, nullable=False),
        sa.Column("updated_at", moment, nullable=False),
        sa.UniqueConstraint("account", "donor", "contract", name="onec_contracts_source"),
    )
    op.create_index("ix_onec_contracts_project", "onec_contracts", ["project_id"])
    op.create_table(
        "onec_sync_state",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("last_attempt_at", moment, nullable=False),
        sa.Column("last_success_at", moment),
        sa.Column("last_error_code", sa.String(48)),
        sa.CheckConstraint("id = 1", name="onec_sync_state_single"),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS(SELECT 1 FROM onec_contracts WHERE project_id IS NOT NULL)"
    )):
        raise RuntimeError("Preserve 1C contract assignments before downgrading this migration")
    op.drop_table("onec_sync_state")
    op.drop_table("onec_contracts")
