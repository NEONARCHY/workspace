"""Allow ordinary project attachments in the shared file store."""

import sqlalchemy as sa
from alembic import op

revision = "0151_project_attachments"
down_revision = "0150_default_interface_locale"
branch_labels = None
depends_on = None

TABLE = "workspace_attachments"
CONSTRAINT = "ck_workspace_attachments_owner_type"
PREVIOUS = "'message','task','approval_request','absence','ai_referent_letter',"
PREVIOUS += "'project_funding_request','grant'"


def upgrade() -> None:
    op.drop_constraint(CONSTRAINT, TABLE, type_="check")
    op.create_check_constraint(CONSTRAINT, TABLE, f"owner_type IN ({PREVIOUS},'project')")


def downgrade() -> None:
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS (SELECT 1 FROM workspace_attachments WHERE owner_type = 'project')"
    )):
        raise RuntimeError("Preserve project attachments before downgrading")
    op.drop_constraint(CONSTRAINT, TABLE, type_="check")
    op.create_check_constraint(CONSTRAINT, TABLE, f"owner_type IN ({PREVIOUS})")
