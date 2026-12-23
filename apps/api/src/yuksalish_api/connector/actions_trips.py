"""Trip actions preserve the same approval and document pipeline as Workspace."""

# ruff: noqa: RUF001 - Russian user-facing messages are intentional.

from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime

from ..access_control import ModuleAction, module_permissions_for_user
from ..repository import create_trip_request, read_trip_request, update_trip_request
from ..tables import trip_requests
from ..trip_actions_service import perform_trip_action
from ..workspace_schemas import CreateTripRequest, TripActionRequest, UpdateTripRequest
from .action_types import ActionContext, ActionInput, ToolInput, tool
from .action_versions import lock_current
from .contracts import JsonDict, obj

MODULE = "trip_approvals"
SCOPE = "workspace.trips.write"
EDIT_ACTIONS = frozenset({
    "submit", "resubmit", "withdraw", "annul", "revise_order", "cancel_revision",
    "update_order_details",
})


class TripFields(CreateTripRequest):
    model_config = ToolInput.model_config
    brief_format: Literal["manual", "generated", "edited"] = "generated"


class TripEditFields(UpdateTripRequest):
    model_config = ToolInput.model_config


class CreateTrip(ActionInput):
    trip: TripFields


class TripTarget(ToolInput):
    trip_id: UUID


class TripDecision(TripActionRequest):
    model_config = ToolInput.model_config


class DecideTrip(ActionInput):
    trip_id: UUID
    expected_updated_at: AwareDatetime
    decision: TripDecision


class ReviseTrip(ActionInput):
    trip_id: UUID
    expected_updated_at: AwareDatetime
    trip: TripEditFields


async def create_trip(ctx: ActionContext, params: CreateTrip) -> JsonDict:
    await ctx.require(MODULE, "create")
    result = await create_trip_request(ctx.connection, ctx.user, params.trip)
    ctx.emit("trip.created", result.id)
    return {
        "resourceType": "trip", "resourceId": result.id,
        "status": result.status, "stage": result.stage,
        "updatedAt": result.updated_at.isoformat(),
        "notice": "Создан черновик поездки. Подача и согласование — отдельные действия.",
    }


async def trip_options(ctx: ActionContext, params: TripTarget) -> JsonDict:
    result = await read_trip_request(ctx.connection, ctx.user, params.trip_id)
    rights = (await module_permissions_for_user(ctx.connection, ctx.user))[MODULE]
    actions: list[JsonDict] = []
    for action in result.allowed_actions:
        permission: ModuleAction = "edit" if action in EDIT_ACTIONS else "approve"
        if not rights[permission]:
            continue
        required: list[str] = []
        if action in {"return", "reject", "annul", "revise_order", "cancel_revision"}:
            required.append("comment")
        if action in {"complete", "complete_revision", "update_order_details"}:
            required.extend(["orderNumber", "orderSeries"])
        actions.append(obj({"action": action, "requiredFields": required}))
    if (
        rights["approve"] and ctx.user.role in {"admin", "superadmin"}
        and result.workflow_version == 1 and not result.hr_processing_required
    ):
        for stage in ("launch", "manager_approval", "hr", "approved", "rejected"):
            if stage != result.stage:
                actions.append({
                    "action": "move", "targetStage": stage, "requiredFields": ["targetStage"],
                })
    return obj({
        "resourceType": "trip", "resourceId": result.id,
        "destination": result.destination, "status": result.status, "stage": result.stage,
        "startsOn": result.start_date.isoformat(), "endsOn": result.end_date.isoformat(),
        "expectedUpdatedAt": result.updated_at.isoformat(),
        "allowedActions": actions, "canEdit": result.can_edit and rights["edit"],
        "hasOrder": result.has_order_pdf,
        "notice": "Новый маршрут нельзя обходить ручным переносом. Подача создаёт "
        "штатный документ; утверждение использует назначенного согласующего и его "
        "настроенную подпись, если она нужна на этом этапе.",
    })


async def revise_trip(ctx: ActionContext, params: ReviseTrip) -> JsonDict:
    await ctx.require(MODULE, "edit")
    await read_trip_request(ctx.connection, ctx.user, params.trip_id)
    await lock_current(
        ctx.connection, trip_requests, params.trip_id, params.expected_updated_at,
    )
    result = await update_trip_request(
        ctx.connection, ctx.user, params.trip_id, params.trip,
    )
    ctx.emit("trip.updated", result.id)
    return {
        "resourceType": "trip", "resourceId": result.id, "status": result.status,
        "stage": result.stage, "updatedAt": result.updated_at.isoformat(),
    }


async def decide_trip(ctx: ActionContext, params: DecideTrip) -> JsonDict:
    await ctx.require(
        MODULE, "edit" if params.decision.action in EDIT_ACTIONS else "approve",
    )
    await read_trip_request(ctx.connection, ctx.user, params.trip_id)
    await lock_current(
        ctx.connection, trip_requests, params.trip_id, params.expected_updated_at,
    )
    result = await perform_trip_action(
        ctx.connection, ctx.user, ctx.storage, params.trip_id, params.decision,
    )
    ctx.emit("trip.updated", result.id)
    return {
        "resourceType": "trip", "resourceId": result.id, "status": result.status,
        "stage": result.stage, "updatedAt": result.updated_at.isoformat(),
    }


TOOLS = (
    tool(
        "create_trip", SCOPE, MODULE, CreateTrip, create_trip,
        "По прямому указанию пользователя создать черновик поездки: точные даты, "
        "назначение и доступные сотрудники. Обычный сотрудник создаёт только для "
        "себя. Билдирги по умолчанию формируется из указанных полей. Не утверждает поездку.",
    ),
    tool(
        "get_trip_action_options", SCOPE, MODULE, TripTarget, trip_options,
        "Получить текущую версию поездки, разрешённые решения и обязательные "
        "реквизиты приказа. Нельзя угадывать этап или обходить согласующих.",
        read_only=True,
    ),
    tool(
        "revise_trip", SCOPE, MODULE, ReviseTrip, revise_trip,
        "По прямому указанию автора/суперадминистратора исправить черновик или "
        "возвращённую поездку; сначала get_trip_action_options. Старые подписи "
        "не переносятся на изменённые условия.",
        destructive=True,
    ),
    tool(
        "act_on_trip", SCOPE, MODULE, DecideTrip, decide_trip,
        "По прямому указанию пользователя подать, согласовать, вернуть, отклонить, "
        "отозвать или оформить поездку разрешённым действием штатного маршрута. "
        "Сначала get_trip_action_options. Сохраняет проверки документов, подписей, "
        "приказа и назначенных кадровика/заместителя/председателя.",
        destructive=True,
    ),
)
