"""Transaction and consent boundary shared by every finite MCP action."""

import hashlib
import json
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import insert, select, text
from sqlalchemy.ext.asyncio import AsyncConnection

from ..access_control import ensure_module_action
from ..object_storage import ObjectStorage
from ..saas_policy import tenant_can_write
from ..tables import audit_events
from .action_types import ActionContext, ActionSpec, PreparedTool
from .contracts import JsonDict, obj
from .oauth import Provider, ReadToken, digest
from .read_model import ConnectorError
from .tables import action_receipts, grants, tokens, workspace_events


async def execute_tool(
    provider: Provider,
    token: ReadToken,
    spec: ActionSpec,
    prepared: PreparedTool,
    storage: ObjectStorage,
) -> JsonDict:
    if spec.scope not in token.scopes:
        raise ConnectorError(
            403, "insufficient_scope", "Reconnect and explicitly allow this action.",
        )
    if spec.read_only:
        async with provider.engine.connect() as c:
            c = await c.execution_options(isolation_level="REPEATABLE READ")
            await c.execute(text("SET TRANSACTION READ ONLY"))
            await c.execute(text("SET LOCAL statement_timeout = '5s'"))
            context = await authorize(c, provider, token, spec, storage)
            return await prepared.execute(context)
    if prepared.request_id is None:
        raise ConnectorError(422, "validation_error", "A stable requestId UUID is required.")
    if not tenant_can_write(provider.settings, spec.module):
        raise ConnectorError(403, "subscription_read_only", "Organization changes are disabled.")
    async with provider.engine.begin() as c:
        await c.execute(text("SET LOCAL lock_timeout = '5s'"))
        await c.execute(text("SET LOCAL statement_timeout = '30s'"))
        context = await authorize(c, provider, token, spec, storage, lock=True)
        await c.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"connector:{token.subject}:{prepared.request_id}"},
        )
        fingerprint = hashlib.sha256(
            json.dumps(prepared.arguments, sort_keys=True, separators=(",", ":")).encode(),
        ).hexdigest()
        existing = (await c.execute(select(action_receipts).where(
            action_receipts.c.user_id == context.user.id,
            action_receipts.c.request_id == prepared.request_id,
        ))).mappings().first()
        if existing is not None:
            if existing["tool_name"] != spec.name or existing["arguments_hash"] != fingerprint:
                raise ConnectorError(
                    409, "request_id_conflict", "Use a new requestId for a new command.",
                )
            return obj(existing["result"])
        result = await prepared.execute(context)
        # The domain operation, queues, receipt, audit and UI events commit together.
        now = datetime.now(UTC)
        await c.execute(insert(action_receipts).values(
            user_id=context.user.id, request_id=prepared.request_id, grant_id=token.grant_id,
            tool_name=spec.name, arguments_hash=fingerprint, result=result, created_at=now,
        ))
        await c.execute(insert(audit_events).values(
            id=uuid4(), actor_user_id=context.user.id, action="connector.action",
            target_type="connector_grant", target_id=token.grant_id,
            details={"source": "external_connector", "tool": spec.name,
                     "requestId": str(prepared.request_id)}, created_at=now,
        ))
        for event in context.events:
            await c.execute(insert(workspace_events).values(
                id=uuid4(), grant_id=token.grant_id, payload=event, created_at=now,
            ))
        if not tenant_can_write(provider.settings, spec.module):
            raise ConnectorError(
                403, "subscription_read_only", "Organization changes are disabled.",
            )
        return result


async def authorize(
    c: AsyncConnection,
    provider: Provider,
    token: ReadToken,
    spec: ActionSpec,
    storage: ObjectStorage,
    *,
    lock: bool = False,
) -> ActionContext:
    query = select(grants).where(grants.c.id == token.grant_id)
    if lock:
        query = query.with_for_update()
    grant = (await c.execute(query)).mappings().first()
    current = (await c.execute(select(tokens.c.scopes).where(
        tokens.c.hash == digest(token.token), tokens.c.kind == "access",
        tokens.c.grant_id == token.grant_id, tokens.c.expires_at > datetime.now(UTC),
    ))).first()
    if grant is None or current is None or not await provider.valid_grant(c, grant):
        raise ConnectorError(401, "invalid_token", "Connection expired or was revoked.")
    if (
        grant["resource"] != provider.settings.resource("mcp")
        or str(grant["user_id"]) != str(token.subject)
        or spec.scope not in grant["scopes"] or spec.scope not in current.scopes
    ):
        raise ConnectorError(
            403, "insufficient_scope", "This connection does not allow the action.",
        )
    user = await provider.actor(c, UUID(str(token.subject)))
    if user is None:
        raise ConnectorError(401, "invalid_token", "Workspace user is unavailable.")
    await ensure_module_action(c, user, spec.module, "view")
    return ActionContext(c, user, provider.settings, storage)
