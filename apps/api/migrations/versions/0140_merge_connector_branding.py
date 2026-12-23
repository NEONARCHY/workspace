"""Join the independently released connector and SaaS branding migrations.

Revision ID: 0140_merge_connector_branding
Revises: 0139_workspace_connector, 0139_workspace_branding
"""

from collections.abc import Sequence

revision: str = "0140_merge_connector_branding"
down_revision: tuple[str, str] = ("0139_workspace_connector", "0139_workspace_branding")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
