"""Remember people added by hand to the chat of a task, project, trip or grant."""

import sqlalchemy as sa
from alembic import op

revision = "0152_manual_chat_members"
down_revision = "0151_project_attachments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("messenger_chat_members", sa.Column(
        "added_manually", sa.Boolean(), nullable=False, server_default=sa.false(),
    ))


def downgrade() -> None:
    op.drop_column("messenger_chat_members", "added_manually")
