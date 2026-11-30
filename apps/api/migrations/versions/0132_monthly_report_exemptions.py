"""Freeze reporting exemptions and correct the open November 2026 roster."""

import re
from datetime import date

import sqlalchemy as sa
from alembic import op

revision = "0132_monthly_report_exemptions"
down_revision = "0131_trip_order_details"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "monthly_report_members", sa.Column("exemption_reason", sa.String(300), nullable=True)
    )
    op.execute("""
        CREATE TABLE monthly_report_exemptions (
            user_id uuid NOT NULL REFERENCES core_users(id),
            from_month date NOT NULL CHECK (extract(day from from_month) = 1),
            through_month date,
            reason varchar(300) NOT NULL,
            PRIMARY KEY (user_id, from_month),
            CHECK (through_month IS NULL OR
                (extract(day from through_month) = 1 AND through_month >= from_month))
        )
    """)
    connection = op.get_bind()
    november = date(2026, 11, 1)
    # Exact, unambiguous directory identities confirmed for the owner's correction.
    # Other installations without these people get no guessed name/role matches.
    for name, through, reason in [
        ("Примов Элёр Бахтиярович", None, "Постоянное освобождение по решению руководства"),
        ("Эргашов Фаёзбек Баходир угли", None, "Уволен; ежемесячные отчёты не требуются"),
        ("Муталиева Сабина Юнусовна", november, "Первый отчётный месяц: декабрь 2026"),
        ("Қуралова Анора Алишер қизи", november, "Первый отчётный месяц: декабрь 2026"),
        ("Ибрагимов Жасур Уткур угли", november, "Первый отчётный месяц: декабрь 2026"),
    ]:
        ids = connection.execute(
            sa.text("SELECT id FROM core_users WHERE full_name = :name"), {"name": name}
        ).scalars().all()
        if len(ids) > 1:
            raise RuntimeError("Resolve duplicate monthly-report exemption identities first")
        if ids:
            connection.execute(sa.text("""
                INSERT INTO monthly_report_exemptions
                    (user_id, from_month, through_month, reason)
                VALUES (:uid, :start, :through, :reason)
            """), {"uid": ids[0], "start": november, "through": through, "reason": reason})

    # Lock open cycles just like submission/payroll authorization. Closed history is immutable.
    connection.execute(sa.text("""
        SELECT month FROM monthly_report_cycles
        WHERE month >= DATE '2026-11-01' AND authorized_at IS NULL
        ORDER BY month FOR UPDATE
    """))
    connection.execute(sa.text("""
        UPDATE monthly_report_members m SET exemption_reason = e.reason
        FROM monthly_report_exemptions e, monthly_report_cycles c
        WHERE m.user_id = e.user_id AND m.month = c.month AND c.authorized_at IS NULL
          AND m.month >= e.from_month AND (e.through_month IS NULL OR m.month <= e.through_month)
    """))
    leaders = connection.execute(sa.text("""
        SELECT u.id, coalesce(p.name, u.job_title, '') AS title,
               u.id = h.chair_user_id AS chair
        FROM core_users u LEFT JOIN core_positions p ON p.id = u.position_id
        LEFT JOIN hr_settings h ON h.id = 1
    """)).mappings()
    for leader in leaders:
        title = " ".join(re.sub(
            r"[\u2018\u2019\u02bb\u02bc`\u00b4\u02b9]", "'", leader["title"].casefold()
        ).split())
        deputy = re.match(
            r"^(?:rais (?:birinchi )?o'rinbosari|"
            r"(?:первый заместитель|заместитель) председателя|"
            r"раис(?:нинг)? (?:биринчи )?ўринбосари)(?:$|\s*[\u2013\u2014,;-])", title
        )
        if leader["chair"] or deputy:
            connection.execute(sa.text("""
                UPDATE monthly_report_members m
                SET exemption_reason = 'Руководство освобождено от ежемесячных отчётов'
                FROM monthly_report_cycles c
                WHERE m.user_id = :uid AND m.month = c.month
                  AND m.month >= DATE '2026-11-01' AND c.authorized_at IS NULL
            """), {"uid": leader["id"]})
    connection.execute(sa.text("""
        UPDATE workspace_notifications n SET resolved_at = now()
        FROM monthly_report_members m, monthly_report_cycles c
        WHERE n.user_id = m.user_id AND m.month = c.month AND c.authorized_at IS NULL
          AND m.exemption_reason IS NOT NULL AND n.resolved_at IS NULL
          AND n.event_key = 'monthly-report:' || m.month::text
    """))


def downgrade() -> None:
    raise RuntimeError("Preserve monthly reporting exemptions; restore a reviewed backup to revert")
