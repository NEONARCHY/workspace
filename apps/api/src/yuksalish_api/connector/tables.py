import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from ..tables import metadata

requests = sa.Table(
    "connector_authorization_requests",
    metadata,
    sa.Column("id", UUID(as_uuid=True), primary_key=True),
    sa.Column("client_id", sa.String(120), nullable=False),
    sa.Column("params", JSONB, nullable=False),
    sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("consumed_at", sa.DateTime(timezone=True)),
)
grants = sa.Table(
    "connector_grants",
    metadata,
    sa.Column("id", UUID(as_uuid=True), primary_key=True),
    sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("core_users.id"), nullable=False),
    sa.Column("client_id", sa.String(120), nullable=False),
    sa.Column("resource", sa.String(300), nullable=False),
    sa.Column("scopes", JSONB, nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("revoked_at", sa.DateTime(timezone=True)),
)
codes = sa.Table(
    "connector_authorization_codes",
    metadata,
    sa.Column("hash", sa.String(64), primary_key=True),
    sa.Column("grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False),
    sa.Column("params", JSONB, nullable=False),
    sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("consumed_at", sa.DateTime(timezone=True)),
)
tokens = sa.Table(
    "connector_tokens",
    metadata,
    sa.Column("hash", sa.String(64), primary_key=True),
    sa.Column("grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False),
    sa.Column("kind", sa.String(8), nullable=False),
    sa.Column("scopes", JSONB, nullable=False),
    sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("consumed_at", sa.DateTime(timezone=True)),
)

# One durable receipt per user intention, even across reconnections or worker restarts.
action_receipts = sa.Table(
    "connector_action_receipts", metadata,
    sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("core_users.id"), primary_key=True),
    sa.Column("request_id", UUID(as_uuid=True), primary_key=True),
    sa.Column("grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False),
    sa.Column("tool_name", sa.String(100), nullable=False),
    sa.Column("arguments_hash", sa.String(64), nullable=False),
    sa.Column("result", JSONB, nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
)

# Only non-sensitive invalidations: the main API owns the connected WebSockets.
workspace_events = sa.Table(
    "connector_workspace_events", metadata,
    sa.Column("id", UUID(as_uuid=True), primary_key=True),
    sa.Column("grant_id", UUID(as_uuid=True), sa.ForeignKey("connector_grants.id"), nullable=False),
    sa.Column("payload", JSONB, nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    sa.Index("ix_connector_events_created", "created_at", "id"),
)
