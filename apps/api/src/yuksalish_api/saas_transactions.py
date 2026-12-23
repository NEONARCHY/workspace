"""Fence SQL writes and commits, including explicit commits and background jobs."""

import re
from typing import Any

from sqlalchemy import event
from sqlalchemy.engine import Connection, ExecutionContext
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import ConnectionPoolEntry

from .saas_policy import TenantWriteDisabled, tenant_can_write
from .settings import Settings

_SQL_COMMENTS_AND_QUOTES = re.compile(
    r"'(?:''|[^'])*'|\"(?:\"\"|[^\"])*\"|/\*.*?\*/|--[^\r\n]*", re.S,
)
_SQL_MUTATION = re.compile(
    r"\b(?:INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|CALL|DO)\b",
    re.I,
)


def install_tenant_transaction_fence(engine: AsyncEngine, settings: Settings) -> None:
    if not settings.saas_enabled:
        return

    def exempt(connection: Connection) -> bool:
        return connection.info.get("_saas_security_write") is True or (
            connection.info.get("_saas_receipt_transaction") is True
        )

    @event.listens_for(engine.sync_engine, "before_cursor_execute")
    def before_statement(
        connection: Connection, cursor: Any, statement: str, parameters: Any,
        context: ExecutionContext, executemany: bool,
    ) -> None:
        del cursor, parameters, executemany
        normalized = _SQL_COMMENTS_AND_QUOTES.sub(" ", statement).lstrip()
        statement_kind = normalized.split(None, 1)[0].upper() if normalized else ""
        mutates = any(getattr(context, name, False) for name in (
            "isinsert", "isupdate", "isdelete",
        )) or statement_kind in {
            "INSERT", "UPDATE", "DELETE", "MERGE", "CREATE", "ALTER", "DROP", "TRUNCATE",
            "GRANT", "REVOKE", "CALL", "DO",
        } or (statement_kind == "WITH" and _SQL_MUTATION.search(normalized) is not None)
        if not mutates:
            return
        if not exempt(connection) and not tenant_can_write(settings):
            raise TenantWriteDisabled("Organization subscription does not allow writes")
        connection.info["_saas_transaction_dirty"] = True

    @event.listens_for(engine.sync_engine, "commit")
    def before_commit(connection: Connection) -> None:
        if (connection.info.get("_saas_transaction_dirty") is True and not exempt(connection)
                and not tenant_can_write(settings)):
            raise TenantWriteDisabled("Organization subscription expired before commit")
        connection.info.pop("_saas_transaction_dirty", None)
        connection.info.pop("_saas_receipt_transaction", None)

    @event.listens_for(engine.sync_engine, "rollback")
    def after_rollback(connection: Connection) -> None:
        connection.info.pop("_saas_transaction_dirty", None)
        connection.info.pop("_saas_receipt_transaction", None)

    @event.listens_for(engine.sync_engine.pool, "checkin")
    def cleanup_request_flags(dbapi_connection: Any, entry: ConnectionPoolEntry) -> None:
        del dbapi_connection
        for name in ("_saas_transaction_dirty", "_saas_receipt_transaction",
                     "_saas_security_write", "saas_read_only", "workspace_settings"):
            entry.info.pop(name, None)
