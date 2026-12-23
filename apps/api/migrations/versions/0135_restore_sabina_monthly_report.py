"""Restore Sabina's November reporting obligation without changing closed payroll history."""

from datetime import date

import sqlalchemy as sa
from alembic import op

revision = "0135_restore_sabina_reporting"
down_revision = "0134_referent_recipient_groups"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    ids = connection.execute(
        sa.text("SELECT id FROM core_users WHERE full_name = :name"),
        {"name": "Муталиева Сабина Юнусовна"},
    ).scalars().all()
    if len(ids) > 1:
        raise RuntimeError(
            "Resolve duplicate Sabina directory identities before restoring reporting"
        )
    if not ids:
        return
    params = {
        "uid": ids[0],
        "month": date(2026, 11, 1),
        "reason": "Первый отчётный месяц: декабрь 2026",
    }
    connection.execute(sa.text("""
        SELECT month FROM monthly_report_cycles
        WHERE month = :month AND authorized_at IS NULL FOR UPDATE
    """), params)
    connection.execute(sa.text("""
        UPDATE monthly_report_members m SET exemption_reason = NULL
        FROM monthly_report_cycles c
        WHERE m.month = :month AND m.user_id = :uid AND m.exemption_reason = :reason
          AND c.month = m.month AND c.authorized_at IS NULL
    """), params)
    connection.execute(sa.text("""
        DELETE FROM monthly_report_exemptions
        WHERE user_id = :uid AND from_month = :month AND through_month = :month
          AND reason = :reason
    """), params)


def downgrade() -> None:
    raise RuntimeError("Preserve the owner's reporting correction; use a reviewed backup to revert")
