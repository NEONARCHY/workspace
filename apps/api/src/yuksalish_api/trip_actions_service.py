"""The shared trip action orchestration for HTTP and authorized connector callers."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncConnection

from .auth import AuthenticatedUser
from .object_storage import ObjectStorage
from .repository import act_on_trip_request, get_trip_request
from .tables import trip_requests
from .trip_document_service import issue_order, prepare_signed_brief
from .trip_hr_service import apply_resolution, complete_order
from .trip_order_revision_permissions import REVISION_ACTIONS
from .trip_order_revision_service import act_on_order_revision
from .workspace_schemas import TripActionRequest, TripRequestResponse


async def perform_trip_action(
    connection: AsyncConnection, current_user: AuthenticatedUser, storage: ObjectStorage,
    request_id: UUID, payload: TripActionRequest,
) -> TripRequestResponse:
    """Retain all normal document/signature/order checks; caller commits and publishes."""
    if payload.action in REVISION_ACTIONS:
        await act_on_order_revision(connection, current_user, storage, request_id, payload)
        return await get_trip_request(connection, current_user, request_id)
    if payload.action in {"submit", "resubmit", "approve", "complete"}:
        route = (await connection.execute(select(
            trip_requests.c.workflow_version, trip_requests.c.hr_processing_required,
            trip_requests.c.stage,
        ).where(trip_requests.c.id == request_id))).mappings().first()
        if route and route["hr_processing_required"] and payload.action == "complete":
            await complete_order(connection, current_user, storage, request_id, payload)
        elif (
            route and route["hr_processing_required"] and payload.action == "approve"
            and route["stage"] in {"manager_approval", "hr"}
        ):
            await apply_resolution(connection, current_user, storage, request_id)
        elif route and route["workflow_version"] >= 2 and payload.action != "complete":
            if payload.action in {"submit", "resubmit"}:
                await prepare_signed_brief(connection, current_user, storage, request_id)
            elif route["stage"] == "manager_approval":
                await issue_order(connection, current_user, storage, request_id)
    return await act_on_trip_request(connection, current_user, request_id, payload)
