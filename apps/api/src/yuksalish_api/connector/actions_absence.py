"""Self-service absences and the normal HR/deputy paid-leave workflow."""

# ruff: noqa: RUF001 - Russian user-facing messages are intentional.

from datetime import date, datetime
from uuid import UUID

from pydantic import AwareDatetime, Field
from sqlalchemy import or_, select

from .. import absence_service, leave_service
from ..access_control import ModuleAction, module_permissions_for_user
from ..errors import WorkspaceRepositoryError
from ..tables import absence_requests, leave_requests
from ..workspace_schemas import (
    AbsenceActionRequest,
    AbsenceRequestResponse,
    AbsenceWriteRequest,
    LeaveDeputyDecisionRequest,
    LeaveHrDecisionRequest,
    LeaveRequestResponse,
    LeaveWriteRequest,
)
from .action_types import ActionContext, ActionInput, ToolInput, tool
from .action_versions import lock_current
from .contracts import JsonDict, obj

ABSENCES = "absences"
LEAVES = "leave_approvals"
ABSENCE_SCOPE = "workspace.absences.write"
LEAVE_SCOPE = "workspace.leaves.write"


class AbsenceFields(AbsenceWriteRequest):
    model_config = ToolInput.model_config
    starts_at: AwareDatetime
    ends_at: AwareDatetime


class CreateAbsence(ActionInput):
    absence: AbsenceFields


class AbsenceTarget(ToolInput):
    absence_id: UUID


class AbsenceDecision(AbsenceActionRequest):
    model_config = ToolInput.model_config


class DecideAbsence(ActionInput):
    absence_id: UUID
    expected_updated_at: AwareDatetime
    decision: AbsenceDecision


class ReviseAbsence(ActionInput):
    absence_id: UUID
    expected_updated_at: AwareDatetime
    absence: AbsenceFields


class LeaveFields(ToolInput):
    application_text: str = Field(min_length=1, max_length=12000)
    starts_on: date
    ends_on: date | None = None

    def payload(self) -> LeaveWriteRequest:
        return LeaveWriteRequest.model_validate(self.model_dump())


class CreateLeave(ActionInput):
    leave: LeaveFields


class LeaveTarget(ToolInput):
    leave_id: UUID


class ReviseLeave(ActionInput):
    leave_id: UUID
    expected_updated_at: AwareDatetime
    leave: LeaveFields


class WithdrawLeave(ActionInput):
    leave_id: UUID
    expected_updated_at: AwareDatetime


class HrDecision(LeaveHrDecisionRequest):
    model_config = ToolInput.model_config
    expected_updated_at: AwareDatetime


class HrLeaveDecision(ActionInput):
    leave_id: UUID
    decision: HrDecision


class DeputyDecision(LeaveDeputyDecisionRequest):
    model_config = ToolInput.model_config
    expected_updated_at: AwareDatetime


class DeputyLeaveDecision(ActionInput):
    leave_id: UUID
    decision: DeputyDecision


async def _absence(ctx: ActionContext, entity_id: UUID) -> AbsenceRequestResponse:
    visible = or_(
        absence_requests.c.requester_user_id == ctx.user.id,
        absence_requests.c.direct_manager_user_id == ctx.user.id,
    )
    statement = select(absence_requests).where(absence_requests.c.id == entity_id)
    if ctx.user.role not in {"admin", "superadmin"}:
        statement = statement.where(visible)
    row = (await ctx.connection.execute(statement)).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Заявка отсутствия недоступна")
    return await absence_service._response(ctx.connection, ctx.user, row)


async def _leave(ctx: ActionContext, entity_id: UUID) -> LeaveRequestResponse:
    hr_id, deputy_id = await leave_service._reviewers(ctx.connection)
    row = (await ctx.connection.execute(select(leave_requests).where(
        leave_requests.c.id == entity_id,
        leave_service.leave_visibility_condition(ctx.user, hr_id, deputy_id),
    ))).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Заявление на отпуск недоступно")
    return await leave_service._response(ctx.connection, ctx.user, row, hr_id, deputy_id)


def _receipt(
    kind: str, entity_id: str, status: str, updated: datetime,
) -> JsonDict:
    return {
        "resourceType": kind, "resourceId": entity_id,
        "status": status, "updatedAt": updated.isoformat(),
    }


async def create_absence(ctx: ActionContext, params: CreateAbsence) -> JsonDict:
    await ctx.require(ABSENCES, "create")
    result = await absence_service.create_absence(ctx.connection, ctx.user, params.absence)
    ctx.emit("absence.created", result.id)
    return _receipt("absence", result.id, result.status, result.updated_at)


async def absence_options(ctx: ActionContext, params: AbsenceTarget) -> JsonDict:
    result = await _absence(ctx, params.absence_id)
    rights = (await module_permissions_for_user(ctx.connection, ctx.user))[ABSENCES]
    allowed: list[JsonDict] = []
    for action in result.allowed_actions:
        permission: ModuleAction = (
            "approve" if action in {"approve", "acknowledge", "reject"} else "edit"
        )
        if rights[permission]:
            allowed.append({
                "action": action, "requiredFields": ["comment"] if action == "reject" else [],
            })
    return obj({
        "resourceType": "absence", "resourceId": result.id,
        "kind": result.kind, "status": result.status,
        "startsAt": result.starts_at.isoformat(), "endsAt": result.ends_at.isoformat(),
        "expectedUpdatedAt": result.updated_at.isoformat(),
        "canEdit": result.can_edit and rights["edit"], "allowedActions": allowed,
        "documentStatus": result.document_status,
        "notice": "Больничный сообщает об отсутствии; руководитель подтверждает ознакомление. "
        "Справка при необходимости прикладывается в Workspace.",
    })


async def revise_absence(ctx: ActionContext, params: ReviseAbsence) -> JsonDict:
    await ctx.require(ABSENCES, "edit")
    await _absence(ctx, params.absence_id)
    await lock_current(
        ctx.connection, absence_requests, params.absence_id, params.expected_updated_at,
    )
    result = await absence_service.update_absence(
        ctx.connection, ctx.user, params.absence_id, params.absence,
    )
    ctx.emit("absence.updated", result.id)
    return _receipt("absence", result.id, result.status, result.updated_at)


async def decide_absence(ctx: ActionContext, params: DecideAbsence) -> JsonDict:
    await ctx.require(
        ABSENCES,
        "approve" if params.decision.action in {"approve", "acknowledge", "reject"} else "edit",
    )
    await _absence(ctx, params.absence_id)
    await lock_current(
        ctx.connection, absence_requests, params.absence_id, params.expected_updated_at,
    )
    result = await absence_service.act_on_absence(
        ctx.connection, ctx.user, params.absence_id, params.decision,
    )
    ctx.emit("absence.updated", result.id)
    return _receipt("absence", result.id, result.status, result.updated_at)


async def create_leave(ctx: ActionContext, params: CreateLeave) -> JsonDict:
    await ctx.require(LEAVES, "create")
    result = await leave_service.create_leave(
        ctx.connection, ctx.user, ctx.storage, params.leave.payload(),
    )
    ctx.emit("leave.updated", result.id)
    return _receipt("leave", result.id, result.status, result.updated_at)


async def leave_options(ctx: ActionContext, params: LeaveTarget) -> JsonDict:
    result = await _leave(ctx, params.leave_id)
    rights = (await module_permissions_for_user(ctx.connection, ctx.user))[LEAVES]
    actions: list[JsonDict] = []
    if result.can_review_hr and rights["approve"]:
        actions.extend([
            {
                "tool": "review_leave_hr", "action": "approve",
                "requiredFields": [
                    "startsOn", "endsOn", "workYearStartsOn", "workYearEndsOn",
                    "calendarDays", "paidDays", "returnOn", "orderEmployeeName",
                    "orderJobTitle", "orderSignerName", "orderNumber",
                ],
            },
            {"tool": "review_leave_hr", "action": "return", "requiredFields": ["comment"]},
            {"tool": "review_leave_hr", "action": "reject", "requiredFields": ["comment"]},
        ])
    if result.can_review_deputy and rights["approve"]:
        actions.extend([
            {
                "tool": "review_leave_deputy", "action": "approve",
                "requiredFields": [], "requiresStoredSignature": True,
            },
            {"tool": "review_leave_deputy", "action": "return", "requiredFields": ["comment"]},
            {"tool": "review_leave_deputy", "action": "reject", "requiredFields": ["comment"]},
        ])
    if result.can_withdraw and rights["edit"]:
        actions.append({"tool": "withdraw_leave", "action": "withdraw", "requiredFields": []})
    return obj({
        "resourceType": "leave", "resourceId": result.id, "status": result.status,
        "expectedUpdatedAt": result.updated_at.isoformat(),
        "requestedStartsOn": result.requested_starts_on.isoformat(),
        "requestedEndsOn": (
            result.requested_ends_on.isoformat() if result.requested_ends_on else None
        ),
        "canRevise": result.can_revise and rights["view"], "allowedActions": actions,
        "hasOrder": result.has_order,
        "notice": "Оплачиваемый отпуск проходит кадровую проверку и решение первого "
        "заместителя. ИИ не может подменить назначенных согласующих или подпись.",
    })


async def revise_leave(ctx: ActionContext, params: ReviseLeave) -> JsonDict:
    # The HTTP workflow permits the author/designated HR to revise with module.view.
    await ctx.require(LEAVES, "view")
    await _leave(ctx, params.leave_id)
    await lock_current(
        ctx.connection, leave_requests, params.leave_id, params.expected_updated_at,
    )
    payload = params.leave.payload().model_copy(update={
        "expected_updated_at": params.expected_updated_at,
    })
    result = await leave_service.revise_leave(
        ctx.connection, ctx.user, ctx.storage, params.leave_id, payload,
    )
    ctx.emit("leave.updated", result.id)
    return _receipt("leave", result.id, result.status, result.updated_at)


async def withdraw_leave(ctx: ActionContext, params: WithdrawLeave) -> JsonDict:
    await ctx.require(LEAVES, "edit")
    await _leave(ctx, params.leave_id)
    await lock_current(
        ctx.connection, leave_requests, params.leave_id, params.expected_updated_at,
    )
    result = await leave_service.withdraw_leave(ctx.connection, ctx.user, params.leave_id)
    ctx.emit("leave.updated", result.id)
    return _receipt("leave", result.id, result.status, result.updated_at)


async def review_hr(ctx: ActionContext, params: HrLeaveDecision) -> JsonDict:
    await ctx.require(LEAVES, "approve")
    await _leave(ctx, params.leave_id)
    result = await leave_service.review_hr(
        ctx.connection, ctx.user, params.leave_id, params.decision,
    )
    ctx.emit("leave.updated", result.id)
    return _receipt("leave", result.id, result.status, result.updated_at)


async def review_deputy(ctx: ActionContext, params: DeputyLeaveDecision) -> JsonDict:
    await ctx.require(LEAVES, "approve")
    await _leave(ctx, params.leave_id)
    result = await leave_service.review_deputy(
        ctx.connection, ctx.user, ctx.storage, params.leave_id, params.decision,
    )
    ctx.emit("leave.updated", result.id)
    return _receipt("leave", result.id, result.status, result.updated_at)


TOOLS = (
    tool(
        "create_absence", ABSENCE_SCOPE, ABSENCES, CreateAbsence, create_absence,
        "По прямому указанию пользователя сообщить о собственном отсутствии: больничном "
        "(kind=sick_leave), опоздании, личном отсутствии или мероприятии. Указать точные "
        "даты с часовым поясом и причину. Не создаёт медицинский документ и не заменяет "
        "оплачиваемый отпуск из create_leave.",
    ),
    tool(
        "get_absence_action_options", ABSENCE_SCOPE, ABSENCES, AbsenceTarget, absence_options,
        "Получить текущую версию и разрешённые действия конкретного доступного отсутствия.",
        read_only=True,
    ),
    tool(
        "revise_absence", ABSENCE_SCOPE, ABSENCES, ReviseAbsence, revise_absence,
        "По прямому указанию автора исправить своё ещё не принятое отсутствие. "
        "Сначала получить текущий expectedUpdatedAt.",
        destructive=True,
    ),
    tool(
        "act_on_absence", ABSENCE_SCOPE, ABSENCES, DecideAbsence, decide_absence,
        "По прямому указанию пользователя выполнить разрешённое действие отсутствия: "
        "подтвердить ознакомление с больничным, согласовать, отказать с причиной или "
        "отменить собственное будущее отсутствие. Сначала get_absence_action_options.",
        destructive=True,
    ),
    tool(
        "create_leave", LEAVE_SCOPE, LEAVES, CreateLeave, create_leave,
        "По прямому указанию пользователя подать собственное заявление на оплачиваемый "
        "отпуск штатным кадровым маршрутом. Не больничный: для него create_absence.",
    ),
    tool(
        "get_leave_action_options", LEAVE_SCOPE, LEAVES, LeaveTarget, leave_options,
        "Получить текущую версию отпуска, разрешённые решения и обязательные реквизиты.",
        read_only=True,
    ),
    tool(
        "revise_leave", LEAVE_SCOPE, LEAVES, ReviseLeave, revise_leave,
        "По прямому указанию автора или назначенного кадровика уточнить заявление "
        "на отпуск на разрешённом этапе. Сначала get_leave_action_options.",
        destructive=True,
    ),
    tool(
        "withdraw_leave", LEAVE_SCOPE, LEAVES, WithdrawLeave, withdraw_leave,
        "По прямому указанию автора отозвать своё ещё не утверждённое заявление "
        "на отпуск. Сначала get_leave_action_options.",
        destructive=True,
    ),
    tool(
        "review_leave_hr", LEAVE_SCOPE, LEAVES, HrLeaveDecision, review_hr,
        "По прямому указанию назначенного кадровика проверить отпуск, вернуть с "
        "причиной либо передать заместителю с точными проверенными реквизитами "
        "приказа. Ничего не выдумывать. Сначала get_leave_action_options.",
        destructive=True,
    ),
    tool(
        "review_leave_deputy", LEAVE_SCOPE, LEAVES, DeputyLeaveDecision, review_deputy,
        "По прямому указанию назначенного первого заместителя утвердить отпуск "
        "действующей настроенной подписью, вернуть или отказать с причиной. "
        "Сначала get_leave_action_options; штатные подпись и номер приказа обязательны.",
        destructive=True,
    ),
)
