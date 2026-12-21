"""Reserve local document sources in the existing execution registry."""

from alembic import op

revision = "0146_workspace_document_sources"
down_revision = "0145_grant_register_viewers"
branch_labels = None
depends_on = None

TABLE = "ai_referent_incoming_letters"
CHECK = "ck_ai_incoming_source"
LEGACY_SOURCES = "source IN ('exat', 'webmail', 'import')"
WORKSPACE_AGENT = "workspace:manual-registry"


def upgrade() -> None:
    op.drop_constraint(CHECK, TABLE, type_="check")
    op.create_check_constraint(
        CHECK,
        TABLE,
        f"({LEGACY_SOURCES} AND agent_id <> '{WORKSPACE_AGENT}') "
        "OR (source IN ('workspace_manual', 'workspace_outgoing') "
        f"AND agent_id = '{WORKSPACE_AGENT}')",
    )


def downgrade() -> None:
    # PostgreSQL refuses the downgrade if the tenant has registered documents.
    op.drop_constraint(CHECK, TABLE, type_="check")
    op.create_check_constraint(CHECK, TABLE, LEGACY_SOURCES)
    op.execute(
        "DELETE FROM ai_referent_agents "
        f"WHERE agent_id = '{WORKSPACE_AGENT}' AND NOT EXISTS ("
        f"SELECT 1 FROM {TABLE} WHERE agent_id = '{WORKSPACE_AGENT}')",
    )
