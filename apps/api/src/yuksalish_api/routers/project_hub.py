"""Standalone project and project-funding endpoints."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncConnection

from yuksalish_api.access_control import ensure_module_action, module_permissions_for_user
from yuksalish_api.auth import AuthenticatedUser, require_user
from yuksalish_api.database import get_connection
from yuksalish_api.onec_receipts_service import assign_receipt, unassigned_receipts
from yuksalish_api.onec_schemas import (
    OnecReceiptAssign,
    OnecReceiptPage,
    OnecReceiptResponse,
)
from yuksalish_api.project_budget_schemas import (
    BudgetArticleWrite,
    ProjectBudgetPlanWrite,
    ProjectBudgetResponse,
)
from yuksalish_api.project_budget_service import add_article, load_budget, update_budget_plan
from yuksalish_api.project_hub_paging import load_project_page
from yuksalish_api.project_hub_paging_schemas import ProjectHubPageQuery, ProjectHubPageResponse
from yuksalish_api.project_hub_schemas import (
    BudgetArticleResponse,
    PaymentProjectTargets,
    ProjectFundingAction,
    ProjectFundingResponse,
    ProjectFundingWrite,
    ProjectHubOverview,
    ProjectHubResponse,
    ProjectHubWrite,
    ProjectWorkCommentWrite,
    ProjectWorkItemResponse,
    ProjectWorkItemWrite,
    ProjectWorkStatusWrite,
    ProjectWorkstreamResponse,
    ProjectWorkstreamWrite,
)
from yuksalish_api.project_hub_service import (
    add_item_comment,
    create_funding_request,
    decide_funding_request,
    load_funding_requests,
    load_hub,
    load_payment_project_targets,
    load_request_targets,
    publish_event,
    save_item,
    save_project,
    save_workstream,
    set_item_status,
    submit_funding_request,
)
from yuksalish_api.repository import WorkspaceRepositoryError
from yuksalish_api.routers.messenger import changed
from yuksalish_api.saas_policy import tenant_can_write

router = APIRouter(prefix="/project-hub", tags=["project-hub"])
User = Annotated[AuthenticatedUser, Depends(require_user)]
Connection = Annotated[AsyncConnection, Depends(get_connection)]


def _error(error: WorkspaceRepositoryError) -> HTTPException:
    return HTTPException(error.status_code, error.detail)


@router.get("/page", response_model=ProjectHubPageResponse)
async def get_page(
    query: Annotated[ProjectHubPageQuery, Query()],
    user: User, connection: Connection, request: Request,
) -> ProjectHubPageResponse:
    await ensure_module_action(connection, user, "project_hub", "view")
    try:
        page = await load_project_page(connection, user, query)
        permissions = (await module_permissions_for_user(connection, user))["project_hub"]
        page.can_write = tenant_can_write(request.app.state.settings, "project_hub")
        page.can_create = permissions["create"] and page.can_write
        page.can_admin = permissions["admin"] and page.can_write
        for project in page.projects:
            project.can_edit = project.can_edit and permissions["edit"] and page.can_write
        page.can_import_documents = not bool(
            getattr(request.app.state.settings, "saas_enabled", False),
        )
        return page
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.get("/projects/{project_id}/budget", response_model=ProjectBudgetResponse)
async def get_budget(project_id: UUID, user: User, connection: Connection) -> ProjectBudgetResponse:
    try:
        return await load_budget(connection, user, project_id)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.patch("/projects/{project_id}/budget", response_model=ProjectBudgetResponse)
async def patch_budget(
    project_id: UUID, payload: ProjectBudgetPlanWrite, user: User, connection: Connection,
) -> ProjectBudgetResponse:
    try:
        return await update_budget_plan(connection, user, project_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.post("/projects/{project_id}/budget/articles", response_model=BudgetArticleResponse,
             status_code=201)
async def post_article(
    project_id: UUID, payload: BudgetArticleWrite, user: User, connection: Connection,
) -> BudgetArticleResponse:
    try:
        return await add_article(connection, user, project_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.get("/onec/receipts", response_model=OnecReceiptPage)
async def get_unassigned_receipts(
    user: User, connection: Connection,
    search: Annotated[str, Query(max_length=200)] = "",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> OnecReceiptPage:
    try:
        return await unassigned_receipts(connection, user, search, limit, offset)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.put("/onec/receipts/{receipt_id}/project", response_model=OnecReceiptResponse)
async def put_receipt_project(
    receipt_id: UUID, payload: OnecReceiptAssign, user: User, connection: Connection,
) -> OnecReceiptResponse:
    try:
        return await assign_receipt(connection, user, receipt_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.get("", response_model=ProjectHubOverview)
async def get_hub(user: User, connection: Connection) -> ProjectHubOverview:
    await ensure_module_action(connection, user, "project_hub", "view")
    return await load_hub(connection, user)


@router.get("/payment-targets", response_model=PaymentProjectTargets)
async def get_payment_targets(user: User, connection: Connection) -> PaymentProjectTargets:
    await ensure_module_action(connection, user, "payment_requests", "create")
    return await load_payment_project_targets(connection, user)


@router.get("/calendar-targets", response_model=PaymentProjectTargets)
async def get_calendar_targets(user: User, connection: Connection) -> PaymentProjectTargets:
    await ensure_module_action(connection, user, "calendar", "view")
    await ensure_module_action(connection, user, "project_hub", "view")
    return await load_payment_project_targets(connection, user, include_completed=False)


@router.get("/requests", response_model=list[ProjectFundingResponse])
async def get_requests(user: User, connection: Connection) -> list[ProjectFundingResponse]:
    await ensure_module_action(connection, user, "project_funding", "view")
    return await load_funding_requests(connection, user)


@router.get("/request-targets", response_model=ProjectHubOverview)
async def get_request_targets(user: User, connection: Connection) -> ProjectHubOverview:
    await ensure_module_action(connection, user, "project_funding", "create")
    return await load_request_targets(connection, user)


@router.post("/projects", response_model=ProjectHubResponse, status_code=201)
async def post_project(
    payload: ProjectHubWrite, user: User, connection: Connection, request: Request
) -> ProjectHubResponse:
    await ensure_module_action(connection, user, "project_hub", "create")
    try:
        result = await save_project(connection, user, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error
    await changed(connection, request)
    return result


@router.put("/projects/{project_id}", response_model=ProjectHubResponse)
async def put_project(
    project_id: UUID,
    payload: ProjectHubWrite,
    user: User,
    connection: Connection,
    request: Request,
) -> ProjectHubResponse:
    await ensure_module_action(connection, user, "project_hub", "edit")
    try:
        result = await save_project(connection, user, payload, project_id)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error
    await changed(connection, request)
    return result


@router.post(
    "/projects/{project_id}/items", response_model=ProjectWorkItemResponse, status_code=201
)
async def post_item(
    project_id: UUID,
    payload: ProjectWorkItemWrite,
    user: User,
    connection: Connection,
    request: Request,
) -> ProjectWorkItemResponse:
    await ensure_module_action(connection, user, "project_hub", "create")
    try:
        result = await save_item(connection, user, project_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error
    await changed(connection, request)
    return result


@router.post(
    "/projects/{project_id}/workstreams",
    response_model=ProjectWorkstreamResponse,
    status_code=201,
)
async def post_workstream(
    project_id: UUID, payload: ProjectWorkstreamWrite, user: User, connection: Connection
) -> ProjectWorkstreamResponse:
    await ensure_module_action(connection, user, "project_hub", "create")
    try:
        return await save_workstream(connection, user, project_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.put(
    "/projects/{project_id}/workstreams/{workstream_id}",
    response_model=ProjectWorkstreamResponse,
)
async def put_workstream(
    project_id: UUID,
    workstream_id: UUID,
    payload: ProjectWorkstreamWrite,
    user: User,
    connection: Connection,
) -> ProjectWorkstreamResponse:
    await ensure_module_action(connection, user, "project_hub", "edit")
    try:
        return await save_workstream(connection, user, project_id, payload, workstream_id)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.put("/projects/{project_id}/items/{item_id}", response_model=ProjectWorkItemResponse)
async def put_item(
    project_id: UUID,
    item_id: UUID,
    payload: ProjectWorkItemWrite,
    user: User,
    connection: Connection,
    request: Request,
) -> ProjectWorkItemResponse:
    await ensure_module_action(connection, user, "project_hub", "edit")
    try:
        result = await save_item(connection, user, project_id, payload, item_id)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error
    await changed(connection, request)
    return result


@router.patch(
    "/projects/{project_id}/items/{item_id}/status", response_model=ProjectWorkItemResponse
)
async def patch_item_status(
    project_id: UUID,
    item_id: UUID,
    payload: ProjectWorkStatusWrite,
    user: User,
    connection: Connection,
) -> ProjectWorkItemResponse:
    await ensure_module_action(connection, user, "project_hub", "edit")
    try:
        return await set_item_status(connection, user, project_id, item_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.post(
    "/projects/{project_id}/items/{item_id}/comments",
    response_model=ProjectWorkItemResponse,
)
async def post_item_comment(
    project_id: UUID,
    item_id: UUID,
    payload: ProjectWorkCommentWrite,
    user: User,
    connection: Connection,
) -> ProjectWorkItemResponse:
    await ensure_module_action(connection, user, "project_hub", "view")
    try:
        return await add_item_comment(connection, user, project_id, item_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.post(
    "/projects/{project_id}/items/{item_id}/publish", response_model=ProjectWorkItemResponse
)
async def post_publish_event(
    project_id: UUID,
    item_id: UUID,
    user: User,
    connection: Connection,
) -> ProjectWorkItemResponse:
    await ensure_module_action(connection, user, "project_hub", "edit")
    await ensure_module_action(connection, user, "calendar", "create")
    try:
        return await publish_event(connection, user, project_id, item_id)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.post(
    "/projects/{project_id}/requests", response_model=ProjectFundingResponse, status_code=201
)
async def post_request(
    project_id: UUID,
    payload: ProjectFundingWrite,
    user: User,
    connection: Connection,
) -> ProjectFundingResponse:
    await ensure_module_action(connection, user, "project_funding", "create")
    try:
        return await create_funding_request(connection, user, project_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.post(
    "/projects/{project_id}/requests/drafts",
    response_model=ProjectFundingResponse,
    status_code=201,
)
async def post_request_draft(
    project_id: UUID,
    payload: ProjectFundingWrite,
    user: User,
    connection: Connection,
) -> ProjectFundingResponse:
    await ensure_module_action(connection, user, "project_funding", "create")
    try:
        return await create_funding_request(connection, user, project_id, payload, draft=True)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.post("/requests/{request_id}/submit", response_model=ProjectFundingResponse)
async def post_request_submit(
    request_id: UUID,
    user: User,
    connection: Connection,
) -> ProjectFundingResponse:
    await ensure_module_action(connection, user, "project_funding", "create")
    try:
        return await submit_funding_request(connection, user, request_id)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error


@router.post("/requests/{request_id}/decision", response_model=ProjectFundingResponse)
async def post_decision(
    request_id: UUID,
    payload: ProjectFundingAction,
    user: User,
    connection: Connection,
) -> ProjectFundingResponse:
    await ensure_module_action(connection, user, "project_funding", "approve")
    try:
        return await decide_funding_request(connection, user, request_id, payload)
    except WorkspaceRepositoryError as error:
        raise _error(error) from error
