"""Default new interface preferences to Uzbek Latin."""

from alembic import op

revision = "0150_default_interface_locale"
down_revision = "0149_leadership_suggestions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("workspace_personal_preferences", "locale", server_default="uz_latn")


def downgrade() -> None:
    op.alter_column("workspace_personal_preferences", "locale", server_default="ru")
