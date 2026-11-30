"""Join the existing mailing migration with the current Workspace schema."""

revision = "0132_merge_referent_mailing"
down_revision = ("0131_trip_order_details", "0124_referent_mailing")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
