"""Track tenant bucket usage and reserve bytes before storage writes."""

import sqlalchemy as sa
from alembic import op

revision = "0147_saas_storage_quota"
down_revision = "0146_workspace_document_sources"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "saas_storage_usage",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("charged_bytes", sa.BigInteger(), nullable=False),
        sa.CheckConstraint("id = 1 AND charged_bytes >= 0", name="ck_saas_storage_usage_singleton"),
    )
    op.create_table(
        "saas_storage_charges",
        sa.Column("storage_key", sa.Text(), primary_key=True),
        sa.Column("charged_bytes", sa.BigInteger(), nullable=False),
        sa.Column("unsettled", sa.Boolean(), nullable=False),
        sa.CheckConstraint("charged_bytes >= 0", name="ck_saas_storage_charge_nonnegative"),
    )


def downgrade() -> None:
    op.drop_table("saas_storage_charges")
    op.drop_table("saas_storage_usage")
