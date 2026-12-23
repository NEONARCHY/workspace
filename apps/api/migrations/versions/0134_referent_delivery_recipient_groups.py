"""Persist the recipients of each grouped delivery command."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0134_referent_recipient_groups"
down_revision = "0133_merge_mailing_monthly"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ai_referent_delivery_command_recipients",
        sa.Column(
            "command_id", UUID(),
            sa.ForeignKey("ai_referent_delivery_commands.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "recipient_id", UUID(),
            sa.ForeignKey(
                "ai_referent_mailing_recipients.id", deferrable=True, initially="DEFERRED",
            ),
            primary_key=True,
        ),
    )
    op.create_index(
        "ix_referent_command_recipients_recipient",
        "ai_referent_delivery_command_recipients", ["recipient_id"],
    )


def downgrade() -> None:
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM ai_referent_delivery_commands WHERE kind = 'send_group') THEN
                RAISE EXCEPTION 'Archive grouped delivery commands before downgrading';
            END IF;
        END $$;
    """)
    op.drop_table("ai_referent_delivery_command_recipients")
