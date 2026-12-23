"""Represent imported grants without inventing deadlines or approvals."""

import sqlalchemy as sa
from alembic import op

revision = "0144_grant_history_import"
down_revision = "0143_trip_travel_certificate"
branch_labels = None
depends_on = None

LEGACY_OWNER_CHECK = (
    "(workflow_version = 1 AND author_user_id IS NOT NULL) OR (workflow_version = 2 AND ("
    "(status IN ('launch_review','launch_revision','launch_rejected') "
    "AND author_user_id IS NULL "
    "AND launch_approved_at IS NULL AND launch_approved_by_user_id IS NULL) OR "
    "(status IN ('in_progress','needs_revision','leader_review','chair_review','completed') "
    "AND author_user_id = chair_user_id AND author_user_id IS NOT NULL "
    "AND launch_approved_at IS NOT NULL AND launch_approved_by_user_id IS NOT NULL)))"
)


def upgrade() -> None:
    op.drop_constraint("ck_grant_launch_owner", "grant_requests", type_="check")
    op.drop_constraint("ck_grant_workflow_version", "grant_requests", type_="check")
    for column in ("due_at", "leader_user_id", "chair_user_id"):
        op.alter_column("grant_requests", column, nullable=True)
    op.create_check_constraint(
        "ck_grant_workflow_version", "grant_requests", "workflow_version IN (1,2,3)"
    )
    op.create_check_constraint(
        "ck_grant_launch_owner", "grant_requests",
        f"(({LEGACY_OWNER_CHECK}) AND due_at IS NOT NULL "
        "AND leader_user_id IS NOT NULL AND chair_user_id IS NOT NULL) OR "
        "(workflow_version = 3 AND status = 'completed' AND author_user_id IS NULL "
        "AND due_at IS NULL AND leader_user_id IS NULL AND chair_user_id IS NULL "
        "AND launch_approved_at IS NULL AND launch_approved_by_user_id IS NULL)",
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS(SELECT 1 FROM grant_requests WHERE workflow_version = 3)"
    )):
        raise RuntimeError("Preserve imported grant records before downgrading this migration")
    op.drop_constraint("ck_grant_launch_owner", "grant_requests", type_="check")
    op.drop_constraint("ck_grant_workflow_version", "grant_requests", type_="check")
    for column in ("due_at", "leader_user_id", "chair_user_id"):
        op.alter_column("grant_requests", column, nullable=False)
    op.create_check_constraint(
        "ck_grant_workflow_version", "grant_requests", "workflow_version IN (1,2)"
    )
    op.create_check_constraint("ck_grant_launch_owner", "grant_requests", LEGACY_OWNER_CHECK)
