"""Track donor outcomes independently of internal preparation approval."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0137_grant_registry"
down_revision = "0136_mobile_web_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing records remain unclassified: acceptance is not proof of donor submission.
    op.add_column("grant_requests", sa.Column("registry", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    connection = op.get_bind()
    if connection.scalar(sa.text(
        "SELECT EXISTS (SELECT 1 FROM grant_requests WHERE registry IS NOT NULL)"
    )):
        raise RuntimeError("Cannot remove a populated grant registry")
    op.drop_column("grant_requests", "registry")
