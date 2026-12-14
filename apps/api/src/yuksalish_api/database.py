from collections.abc import AsyncIterator

from fastapi import Request
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, create_async_engine

from .saas_access import raise_read_only, security_write
from .saas_policy import validate_tenant_deployment
from .saas_transactions import install_tenant_transaction_fence
from .settings import Settings


def create_database_engine(settings: Settings) -> AsyncEngine:
    validate_tenant_deployment(settings)
    engine = create_async_engine(
        settings.database_url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=5,
    )
    engine.update_execution_options(workspace_settings=settings)
    install_tenant_transaction_fence(engine, settings)
    return engine


async def get_connection(request: Request) -> AsyncIterator[AsyncConnection]:
    engine: AsyncEngine = request.app.state.database_engine
    async with engine.begin() as connection:
        connection.info["workspace_settings"] = request.app.state.settings
        if request.app.state.settings.saas_enabled:
            connection.info["_saas_security_write"] = security_write(
                request.method,
                request.url.path.removeprefix(request.app.state.settings.api_prefix),
            )
            request.state.saas_connection = connection
        read_only = bool(getattr(request.state, "saas_read_only", False))
        connection.info["saas_read_only"] = read_only
        try:
            if read_only:
                await connection.execute(text("SET TRANSACTION READ ONLY"))
            yield connection
        except DBAPIError as error:
            if read_only and getattr(error.orig, "sqlstate", None) == "25006":
                raise_read_only()
            raise
        finally:
            connection.info.pop("workspace_settings", None)
            connection.info.pop("saas_read_only", None)
