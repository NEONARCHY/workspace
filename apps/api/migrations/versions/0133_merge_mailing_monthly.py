"""Join mailing delivery with the independently merged report exemptions."""

revision = "0133_merge_mailing_monthly"
down_revision = ("0132_merge_referent_mailing", "0132_monthly_report_exemptions")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
