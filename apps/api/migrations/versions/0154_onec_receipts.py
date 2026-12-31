"""Mirror read-only 1C receipts and their Workspace project assignments."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0154_onec_receipts"
down_revision = "0153_project_portfolio_viewers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uid = postgresql.UUID(as_uuid=True)
    moment = sa.DateTime(timezone=True)
    op.create_table(
        "onec_receipts",
        sa.Column("id", uid, primary_key=True),
        sa.Column("source_ref", sa.String(240), nullable=False, unique=True),
        sa.Column("number", sa.String(64), nullable=False),
        sa.Column("received_on", sa.Date(), nullable=False),
        sa.Column("amount", sa.Numeric(30, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("counterparty", sa.String(500), nullable=False),
        sa.Column("contract_ref", sa.String(36)),
        sa.Column("contract_title", sa.String(500), nullable=False),
        sa.Column("purpose", sa.Text(), nullable=False),
        # False after a document is unposted, marked for deletion or removed in 1C.
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("project_id", uid, sa.ForeignKey("project_hub_projects.id")),
        sa.Column("assigned_by_contract", sa.Boolean(), nullable=False,
                  server_default=sa.false()),
        sa.Column("created_at", moment, nullable=False),
        sa.Column("updated_at", moment, nullable=False),
    )
    op.create_index("ix_onec_receipts_project", "onec_receipts", ["project_id"])
    op.create_index("ix_onec_receipts_contract", "onec_receipts", ["contract_ref"])
    op.create_table(
        "onec_contract_projects",
        sa.Column("contract_ref", sa.String(36), primary_key=True),
        sa.Column("project_id", uid, sa.ForeignKey("project_hub_projects.id"), nullable=False),
        sa.Column("created_by_user_id", uid, sa.ForeignKey("core_users.id"), nullable=False),
        sa.Column("created_at", moment, nullable=False),
    )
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
        "SELECT EXISTS(SELECT 1 FROM onec_receipts WHERE project_id IS NOT NULL)"
    )):
        raise RuntimeError("Preserve 1C receipt assignments before downgrading this migration")
    op.drop_table("onec_sync_state")
    op.drop_table("onec_contract_projects")
    op.drop_table("onec_receipts")
