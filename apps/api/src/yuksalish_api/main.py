import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress

import structlog
import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.middleware.base import RequestResponseEndpoint

from . import __version__
from .absence_service import materialize_sick_document_notifications
from .ai_referent_agent_service import expire_jobs
from .annual_report_service import materialize_annual_report_reminders
from .birthday_service import materialize_birthdays
from .connector.event_relay import relay_events
from .context_service import ContextDataService
from .database import create_database_engine
from .edo_employee_sync import run_employee_sync_cycle
from .efficiency_service import materialize_efficiency_digest_notifications
from .errors import WorkspaceRepositoryError
from .events import WorkspaceEventBus
from .gmail_client import GmailClient
from .hisobot_service import materialize_hisobot_reminders
from .hr_service import materialize_previous_month_register
from .logging import configure_logging
from .mail_delivery import process_one as process_mail_delivery
from .monthly_report_service import materialize_monthly_reports
from .object_storage import InMemoryObjectStorage, MinioObjectStorage, ObjectStorageError
from .onec_receipts_service import run_onec_sync_cycle
from .project_hub_service import materialize_project_reminders
from .repository import materialize_due_notifications
from .routers import (
    administration,
    ai_referent,
    ai_referent_shared,
    assistant,
    authentication,
    chairman_memos,
    context,
    directory,
    dossiers,
    edo_incoming,
    grants,
    health,
    hisobot,
    home,
    hr,
    hr_hiring,
    incoming_documents,
    leadership_suggestions,
    leaves,
    mail,
    members,
    messenger,
    modules,
    monthly_reports,
    personal,
    profile,
    project_hub,
    project_imports,
    recognition,
    reference,
    runtime,
    support,
    surveys,
    talent_pool,
    task_plans,
    task_proposals,
    telegram_access,
    telegram_notifications,
    trip_documents,
    updates,
    workday,
    workspace,
    zoom,
)
from .saas_box_license import BoxLicenseClient, box_background_admission
from .saas_middleware import TenantRuntimeMiddleware
from .saas_policy import (
    TenantPolicyError,
    TenantWriteDisabled,
    current_tenant_policy,
    tenant_can_write,
    tenant_is_saas,
    validate_tenant_deployment,
)
from .saas_storage_quota import StorageQuotaExceeded
from .seed import seed_demo_data
from .settings import Settings, get_settings
from .workday_service import close_overdue_sessions
from .zoom_client import ZoomClient
from .zoom_invitations import deliver_zoom_invitations
from .zoom_service import materialize_zoom_reminders, recover_zoom_meetings


def create_app(settings: Settings | None = None) -> FastAPI:
    runtime_settings = settings or get_settings()
    validate_tenant_deployment(runtime_settings)
    box_license = (
        BoxLicenseClient(runtime_settings)
        if runtime_settings.saas_enabled and runtime_settings.saas_box_token.get_secret_value()
        else None
    )
    configure_logging()

    @asynccontextmanager
    async def lifespan(lifespan_app: FastAPI) -> AsyncIterator[None]:
        logger = structlog.get_logger("yuksalish_api")
        engine = create_database_engine(runtime_settings)
        lifespan_app.state.database_engine = engine
        lifespan_app.state.event_bus = WorkspaceEventBus()
        context_service = ContextDataService()
        lifespan_app.state.context_service = context_service
        storage = (
            InMemoryObjectStorage()
            if runtime_settings.environment == "test"
            else MinioObjectStorage(runtime_settings)
        )
        async with box_background_admission(box_license):
            await storage.ensure_ready()
        lifespan_app.state.object_storage = storage
        # One client keeps the OAuth token and the connection pool shared.
        zoom_client = ZoomClient(runtime_settings)
        lifespan_app.state.zoom_client = zoom_client
        gmail_client = GmailClient(runtime_settings)
        lifespan_app.state.gmail_client = gmail_client
        # Demo fixtures are allowed only in the isolated test environment. A stale
        # production/development flag must never recreate sample employees.
        if runtime_settings.environment == "test" and runtime_settings.seed_demo_data:
            await seed_demo_data(engine, runtime_settings.demo_password)

        async def notification_cycle() -> None:
            if not tenant_can_write(runtime_settings):
                return
            async with engine.begin() as connection:
                created = zoom_invitations = 0
                if tenant_can_write(runtime_settings, "tasks"):
                    created += await materialize_due_notifications(connection)
                    created += await materialize_efficiency_digest_notifications(connection)
                if tenant_can_write(runtime_settings, "hr"):
                    created += await materialize_sick_document_notifications(connection)
                    created += await materialize_previous_month_register(connection)
                if tenant_can_write(runtime_settings, "zoom_meetings"):
                    created += await materialize_zoom_reminders(
                        connection, runtime_settings,
                    )
                    zoom_invitations = await deliver_zoom_invitations(connection)
                    created += zoom_invitations
                if tenant_can_write(runtime_settings, "project_hub"):
                    created += await materialize_project_reminders(connection)
                if not tenant_is_saas(runtime_settings):
                    created += await materialize_hisobot_reminders(connection)
                    created += await materialize_monthly_reports(connection)
                    created += await materialize_annual_report_reminders(connection)
                if tenant_can_write(runtime_settings, "employees"):
                    created += await materialize_birthdays(connection)
                if tenant_can_write(runtime_settings, "absences"):
                    await close_overdue_sessions(connection)
                if not tenant_can_write(runtime_settings):
                    await connection.rollback()
                    created = zoom_invitations = 0
            if not tenant_is_saas(runtime_settings):
                async with engine.begin() as connection:
                    created += await expire_jobs(connection)
            if runtime_settings.zoom_configured and tenant_can_write(
                runtime_settings, "zoom_meetings",
            ):
                # Bookings a crash or a Zoom outage left half-finished.
                await recover_zoom_meetings(engine, zoom_client)
            if created:
                await lifespan_app.state.event_bus.publish(
                    {"type": "notifications.created", "count": created}
                )
            if zoom_invitations:
                await lifespan_app.state.event_bus.publish({"type": "messenger.changed"})

        async def notification_scheduler() -> None:
            while True:
                try:
                    async with box_background_admission(box_license) as admitted:
                        if admitted:
                            await notification_cycle()
                except Exception:
                    logger.exception("notification_scheduler_failed")
                await asyncio.sleep(20)

        scheduler_task = asyncio.create_task(
            notification_scheduler(), name="workspace-notification-scheduler"
        )

        async def employee_sync_scheduler() -> None:
            while True:
                try:
                    if not tenant_is_saas(runtime_settings):
                        await run_employee_sync_cycle(engine, runtime_settings)
                except (SQLAlchemyError, ValidationError) as error:
                    logger.error("edo_employee_sync_failed", error_type=type(error).__name__)
                await asyncio.sleep(20)

        employee_sync_task = asyncio.create_task(
            employee_sync_scheduler(), name="workspace-edo-employee-sync"
        )
        async def onec_scheduler() -> None:
            while True:
                try:
                    if not tenant_is_saas(runtime_settings):
                        await run_onec_sync_cycle(engine, runtime_settings)
                except SQLAlchemyError as error:
                    logger.error("onec_sync_failed", error_type=type(error).__name__)
                await asyncio.sleep(runtime_settings.onec_sync_seconds)

        onec_task = asyncio.create_task(onec_scheduler(), name="workspace-onec-receipts")

        async def mail_scheduler() -> None:
            while True:
                try:
                    async with box_background_admission(box_license) as admitted:
                        if admitted:
                            await process_mail_delivery(engine, runtime_settings, gmail_client)
                except (
                    SQLAlchemyError, ValidationError, WorkspaceRepositoryError,
                    HTTPException, ObjectStorageError,
                ) as error:
                    logger.error("mail_delivery_failed", error_type=type(error).__name__)
                await asyncio.sleep(3)

        mail_task = asyncio.create_task(mail_scheduler(), name="workspace-mail-delivery")
        connector_events_task = (
            None if tenant_is_saas(runtime_settings) else asyncio.create_task(
                relay_events(engine, lifespan_app.state.event_bus), name="connector-ui-events",
            )
        )
        logger.info("api_started", environment=runtime_settings.environment, version=__version__)
        try:
            yield
        finally:
            if connector_events_task is not None:
                connector_events_task.cancel()
                with suppress(asyncio.CancelledError):
                    await connector_events_task
            mail_task.cancel()
            with suppress(asyncio.CancelledError):
                await mail_task
            await gmail_client.aclose()
            onec_task.cancel()
            with suppress(asyncio.CancelledError):
                await onec_task
            employee_sync_task.cancel()
            with suppress(asyncio.CancelledError):
                await employee_sync_task
            scheduler_task.cancel()
            with suppress(asyncio.CancelledError):
                await scheduler_task
            await zoom_client.aclose()
            await context_service.aclose()
            if box_license is not None:
                await box_license.aclose()
            await engine.dispose()
            logger.info("api_stopped")

    application = FastAPI(
        title="Yuksalish Workspace API",
        version=__version__,
        docs_url="/docs" if runtime_settings.environment != "production" else None,
        redoc_url=None,
        lifespan=lifespan,
    )
    application.state.settings = runtime_settings
    application.add_middleware(TenantRuntimeMiddleware, settings=runtime_settings,
                               box_license=box_license)
    @application.exception_handler(TenantWriteDisabled)
    async def tenant_write_disabled(_request: Request, _error: TenantWriteDisabled) -> JSONResponse:
        return JSONResponse({"detail": {"code": "subscription_read_only",
            "message": "Подписка закончилась. Изменения не сохранены."}}, status_code=403)

    @application.exception_handler(StorageQuotaExceeded)
    async def storage_quota_exceeded(
        _request: Request, _error: StorageQuotaExceeded,
    ) -> JSONResponse:
        return JSONResponse({"detail": {
            "code": "storage_quota_exceeded",
            "message": "Лимит хранилища организации исчерпан. Удалите лишние файлы "
                       "или попросите увеличить лимит.",
        }}, status_code=413)

    @application.exception_handler(TenantPolicyError)
    async def tenant_policy_unavailable(
        _request: Request, _error: TenantPolicyError,
    ) -> JSONResponse:
        return JSONResponse({"detail": {"code": "tenant_policy_unavailable",
            "message": "Настройки организации временно недоступны."}}, status_code=503)

    cors_origins = list(runtime_settings.cors_origins)
    tenant_policy = current_tenant_policy(runtime_settings)
    if tenant_policy is not None and tenant_policy.origin not in cors_origins:
        cors_origins.append(tenant_policy.origin)
    if runtime_settings.environment == "development" and "null" not in cors_origins:
        cors_origins.append("null")
    application.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-Request-ID",
            "X-Desktop-Version",
            "X-Release-Version",
            "X-CSRF-Token",
            "Idempotency-Key",
        ],
    )

    @application.middleware("http")
    async def security_headers(request: Request, call_next: RequestResponseEndpoint) -> Response:
        if request.url.path == f"{runtime_settings.api_prefix}/mail/oauth/callback":
            request.state.mail_oauth_query = request.query_params
            # Uvicorn formats its access log from scope on response. Never log OAuth codes/state.
            request.scope["query_string"] = b""
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        return response

    application.include_router(health.router, prefix=runtime_settings.api_prefix)
    application.include_router(runtime.router, prefix=runtime_settings.api_prefix)
    application.include_router(profile.router, prefix=runtime_settings.api_prefix)
    application.include_router(context.router, prefix=runtime_settings.api_prefix)
    application.include_router(home.router, prefix=runtime_settings.api_prefix)
    application.include_router(members.router, prefix=runtime_settings.api_prefix)
    application.include_router(hr.router, prefix=runtime_settings.api_prefix)
    application.include_router(dossiers.router, prefix=runtime_settings.api_prefix)
    application.include_router(hr_hiring.router, prefix=runtime_settings.api_prefix)
    application.include_router(talent_pool.router, prefix=runtime_settings.api_prefix)
    application.include_router(leaves.router, prefix=runtime_settings.api_prefix)
    application.include_router(modules.router, prefix=runtime_settings.api_prefix)
    application.include_router(authentication.router, prefix=runtime_settings.api_prefix)
    application.include_router(assistant.router, prefix=runtime_settings.api_prefix)
    application.include_router(directory.router, prefix=runtime_settings.api_prefix)
    application.include_router(workspace.router, prefix=runtime_settings.api_prefix)
    application.include_router(trip_documents.router, prefix=runtime_settings.api_prefix)
    application.include_router(task_plans.router, prefix=runtime_settings.api_prefix)
    application.include_router(task_proposals.router, prefix=runtime_settings.api_prefix)
    application.include_router(grants.router, prefix=runtime_settings.api_prefix)
    application.include_router(mail.router, prefix=runtime_settings.api_prefix)
    application.include_router(project_hub.router, prefix=runtime_settings.api_prefix)
    application.include_router(project_imports.router, prefix=runtime_settings.api_prefix)
    application.include_router(reference.router, prefix=runtime_settings.api_prefix)
    application.include_router(surveys.router, prefix=runtime_settings.api_prefix)
    application.include_router(workday.router, prefix=runtime_settings.api_prefix)
    application.include_router(messenger.router, prefix=runtime_settings.api_prefix)
    application.include_router(administration.router, prefix=runtime_settings.api_prefix)
    application.include_router(ai_referent.router, prefix=runtime_settings.api_prefix)
    application.include_router(ai_referent_shared.router, prefix=runtime_settings.api_prefix)
    application.include_router(edo_incoming.router, prefix=runtime_settings.api_prefix)
    application.include_router(incoming_documents.router, prefix=runtime_settings.api_prefix)
    application.include_router(telegram_access.router, prefix=runtime_settings.api_prefix)
    application.include_router(telegram_notifications.router, prefix=runtime_settings.api_prefix)
    application.include_router(hisobot.router, prefix=runtime_settings.api_prefix)
    application.include_router(monthly_reports.router, prefix=runtime_settings.api_prefix)
    application.include_router(personal.router, prefix=runtime_settings.api_prefix)
    application.include_router(chairman_memos.router, prefix=runtime_settings.api_prefix)
    application.include_router(recognition.router, prefix=runtime_settings.api_prefix)
    application.include_router(support.router, prefix=runtime_settings.api_prefix)
    application.include_router(leadership_suggestions.router, prefix=runtime_settings.api_prefix)
    application.include_router(updates.router, prefix=runtime_settings.api_prefix)
    application.include_router(zoom.router, prefix=runtime_settings.api_prefix)
    return application


app = create_app()


def run() -> None:
    settings = get_settings()
    uvicorn.run(
        "yuksalish_api.main:app",
        host=settings.api_host,
        port=settings.api_port,
        reload=False,
    )


if __name__ == "__main__":
    run()
