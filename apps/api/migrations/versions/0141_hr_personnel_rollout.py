"""Keep confirmed photocard fields and add the private candidate register."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0141_hr_personnel_rollout"
down_revision = "0140_merge_connector_branding"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("hr_personnel_dossiers", sa.Column("confirmed_photo", JSONB()))
    op.execute(sa.text("""
        UPDATE hr_personnel_dossiers
        SET confirmed_photo = jsonb_build_object(
            'birthYear', substring(data ->> 'birthDate' from '^[0-9]{4}')::integer,
            'universities', jsonb_path_query_array(data, '$.education[*].institution')
        )
        WHERE status = 'saved'
    """))
    op.create_table(
        "hr_talent_candidates",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("full_name", sa.String(200), nullable=False),
        sa.Column("direction", sa.String(160), nullable=False),
        sa.Column("contact", sa.String(250), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("received_on", sa.Date(), nullable=False),
        sa.Column("resume_name", sa.String(200), nullable=False),
        sa.Column("resume_type", sa.String(100), nullable=False),
        sa.Column("resume_content", sa.LargeBinary(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("status IN ('reserve', 'contacted', 'archived')",
                           name="ck_hr_talent_candidate_status"),
        sa.CheckConstraint("octet_length(resume_content) BETWEEN 1 AND 10485760",
                           name="ck_hr_talent_resume_size"),
    )
    op.create_index("ix_hr_talent_status_received", "hr_talent_candidates",
                    ["status", "received_on", "id"])


def downgrade() -> None:
    raise RuntimeError("Restore from a verified backup to discard personnel records.")
