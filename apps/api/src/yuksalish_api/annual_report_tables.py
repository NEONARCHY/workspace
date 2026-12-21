"""Annual submissions belong to a separate register."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from .tables import metadata

annual_reports = sa.Table(
    "annual_reports",
    metadata,
    sa.Column("id", UUID(as_uuid=True), primary_key=True),
    sa.Column("year", sa.Integer(), nullable=False),
    sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("core_users.id"), nullable=False),
    sa.Column("comment", sa.Text(), nullable=False),
    sa.Column("digest", sa.String(64), nullable=False),
    sa.Column("files", sa.JSON(), nullable=False),
    sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
    sa.UniqueConstraint("year", "user_id", name="uq_annual_reports_year_user"),
)
