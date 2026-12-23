"""Store one travel certificate and its editable back per trip."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0143_trip_travel_certificate"
down_revision = "0142_connector_actions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trip_travel_certificates",
        sa.Column("request_id", UUID(as_uuid=True),
                  sa.ForeignKey("trip_requests.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("people", JSONB, nullable=False),
        sa.Column("chair", sa.String(300), nullable=False),
        sa.Column("marks", JSONB, nullable=False),
        sa.Column("revision", sa.Integer, nullable=False),
    )


def downgrade() -> None:
    raise RuntimeError("Restore a verified backup to remove saved travel certificate marks.")
