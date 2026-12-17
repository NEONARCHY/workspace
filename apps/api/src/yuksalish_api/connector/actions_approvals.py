"""Payment mutations reuse the published route and its named stage actors."""

# ruff: noqa: RUF001 - Russian user-facing messages are intentional.

from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, Field
from sqlalchemy import or_, select

from ..access_control import module_permissions_for_user
from ..errors import WorkspaceRepositoryError
from ..payment_routes import payment_route_actors
from ..project_hub_service import _can_link_payment_project
from ..repository import (
    PAYMENT_DEPUTY_APPROVAL_NODE,
    _can_act_on_node,
    _can_create_payment_request,
    _is_ordinary_payment_deputy_stage,
    _is_privileged,
    _published_payment_template,
    _resolve_workflow_targets,
    act_on_request,
    create_approval_request,
    read_approval_request,
)
from ..tables import (
    approval_nodes,
    approval_requests,
    calendar_events,
    project_budget_articles,
    project_hub_items,
    project_hub_projects,
    project_hub_workstreams,
    project_payment_expenses,
)
from ..workspace_schemas import ApprovalActionRequest, CreateApprovalRequest
from .action_types import ActionContext, ActionInput, ToolInput, tool
from .action_versions import lock_current
from .contracts import JsonDict, obj

SCOPE = "workspace.payments.write"
MODULE = "payment_requests"


class PaymentFields(CreateApprovalRequest):
    model_config = ToolInput.model_config
    deadline: AwareDatetime | None = None


class CreatePayment(ActionInput):
    payment: PaymentFields


class PaymentTarget(ToolInput):
    payment_request_id: UUID


class PaymentCreationOptions(ToolInput):
    kind: Literal[
        "projects", "workstreams", "items", "budget_articles", "calendar_events",
    ] = "projects"
    project_id: UUID | None = None
    workstream_id: UUID | None = None
    search: str = Field(default="", max_length=120)
    offset: int = Field(default=0, ge=0, le=10000)
    limit: int = Field(default=15, ge=1, le=50)


async def payment_creation_options(
    ctx: ActionContext, params: PaymentCreationOptions,
) -> JsonDict:
    rights = (await module_permissions_for_user(ctx.connection, ctx.user))[MODULE]
    template = await _published_payment_template(ctx.connection)
    can_create = rights["create"] and await _can_create_payment_request(
        ctx.connection, ctx.user, template["id"],
    )
    base: JsonDict = {
        "canCreate": can_create, "currentUserId": str(ctx.user.id),
        "workflowVersion": template["version"], "kind": params.kind,
        "requiredFields": ["title", "amount"], "defaultCurrency": "UZS",
        "notice": "Маршрут выбирается системой автоматически. Для активного проекта "
        "нужно выбрать его направление; для назначения «Мероприятия» — календарное "
        "мероприятие организатора. Не угадывать идентификаторы, суммы и счета.",
    }
    if not can_create:
        return {**base, "items": [], "nextOffset": None}
    search = params.search.strip()
    records: list[JsonDict]
    project = None
    if params.project_id is not None:
        project = (await ctx.connection.execute(select(project_hub_projects).where(
            project_hub_projects.c.id == params.project_id,
        ))).mappings().first()
        if project is None or not await _can_link_payment_project(
            ctx.connection, ctx.user, project,
        ):
            raise WorkspaceRepositoryError(404, "Проект недоступен для заявки")
    if params.kind == "projects":
        query = select(project_hub_projects).order_by(
            project_hub_projects.c.updated_at.desc(), project_hub_projects.c.id,
        )
        if search:
            query = query.where(or_(
                project_hub_projects.c.title.icontains(search, autoescape=True),
                project_hub_projects.c.code.icontains(search, autoescape=True),
            ))
        candidates = (await ctx.connection.execute(
            query.offset(params.offset).limit(params.limit + 1),
        )).mappings().all()
        projects = [
            row for row in candidates[:params.limit]
            if await _can_link_payment_project(ctx.connection, ctx.user, row)
        ]
        records = [
            {
                "id": str(row["id"]), "title": row["title"], "code": row["code"],
                "lifecycleStatus": row["lifecycle_status"],
            } for row in projects
        ]
    elif params.kind == "calendar_events":
        query = select(calendar_events).where(
            calendar_events.c.status == "scheduled",
            calendar_events.c.event_type.in_(("meeting", "general")),
        ).order_by(calendar_events.c.starts_at.desc(), calendar_events.c.id)
        if not _is_privileged(ctx.user):
            query = query.where(calendar_events.c.organizer_user_id == ctx.user.id)
        if search:
            query = query.where(calendar_events.c.title.icontains(search, autoescape=True))
        candidates = (await ctx.connection.execute(
            query.offset(params.offset).limit(params.limit + 1),
        )).mappings().all()
        records = [
            {
                "id": str(row["id"]), "title": row["title"],
                "startsAt": row["starts_at"].isoformat(),
                "projectId": str(row["project_id"]) if row["project_id"] else None,
                "workstreamId": str(row["workstream_id"]) if row["workstream_id"] else None,
                "projectItemId": str(row["project_item_id"]) if row["project_item_id"] else None,
            } for row in candidates[:params.limit]
        ]
    else:
        if project is None:
            raise WorkspaceRepositoryError(422, "Сначала выберите доступный projectId")
        if params.workstream_id is not None:
            direction = await ctx.connection.scalar(select(project_hub_workstreams.c.id).where(
                project_hub_workstreams.c.id == params.workstream_id,
                project_hub_workstreams.c.project_id == params.project_id,
            ))
            if direction is None:
                raise WorkspaceRepositoryError(404, "Направление проекта недоступно")
        if params.kind == "workstreams":
            source = project_hub_workstreams
        elif params.kind == "items":
            source = project_hub_items
        else:
            source = project_budget_articles
        query = select(source).where(source.c.project_id == params.project_id)
        if search:
            query = query.where(source.c.title.icontains(search, autoescape=True))
        if params.kind == "items":
            query = query.where(project_hub_items.c.status != "cancelled")
            if params.workstream_id is not None:
                query = query.where(project_hub_items.c.workstream_id == params.workstream_id)
        candidates = (await ctx.connection.execute(
            query.order_by(source.c.title, source.c.id)
            .offset(params.offset).limit(params.limit + 1),
        )).mappings().all()
        records = [
            {
                "id": str(row["id"]), "projectId": str(row["project_id"]),
                "title": row["title"],
                **({"workstreamId": str(row["workstream_id"])} if params.kind == "items" else {}),
                **({"currency": row["currency"]} if params.kind == "budget_articles" else {}),
            } for row in candidates[:params.limit]
        ]
    return obj({
        **base, "items": records,
        "nextOffset": params.offset + params.limit if len(candidates) > params.limit else None,
    })


class PaymentDecision(ApprovalActionRequest):
    model_config = ToolInput.model_config
    # A parallel route must never silently select the first active node.
    node_key: str = Field(min_length=1, max_length=96)


class DecidePayment(ActionInput):
    payment_request_id: UUID
    expected_updated_at: AwareDatetime
    decision: PaymentDecision


async def create_payment(ctx: ActionContext, params: CreatePayment) -> JsonDict:
    await ctx.require(MODULE, "create")
    result = await create_approval_request(ctx.connection, ctx.user, params.payment)
    ctx.emit("approval.created", result.id)
    return {
        "resourceType": "payment_request", "resourceId": result.id,
        "status": result.status, "updatedAt": result.updated_at.isoformat(),
    }


async def payment_options(ctx: ActionContext, params: PaymentTarget) -> JsonDict:
    detail = await read_approval_request(ctx.connection, ctx.user, params.payment_request_id)
    request = detail.request
    row = (await ctx.connection.execute(select(approval_requests).where(
        approval_requests.c.id == params.payment_request_id,
    ))).mappings().one()
    rights = (await module_permissions_for_user(ctx.connection, ctx.user))[MODULE]
    actions: list[JsonDict] = []
    if request.status in {"running", "needs_revision"}:
        for stage in request.active_stages:
            can_act = await _can_act_on_node(ctx.connection, ctx.user, row, stage.key)
            if rights["approve"] and can_act:
                for action in ("approve", "return"):
                    targets = await _resolve_workflow_targets(
                        ctx.connection, row["template_id"], stage.key, action,
                        row["payload"] or {},
                    )
                    if targets:
                        actions.append({
                            "action": action, "nodeKey": stage.key, "stageLabel": stage.label,
                            "requiredFields": ["comment"] if action == "return" else [],
                        })
                actions.extend([
                    {"action": "reject", "nodeKey": stage.key, "requiredFields": ["comment"]},
                    {"action": "clarify", "nodeKey": stage.key, "requiredFields": []},
                ])
                frozen = stage.key == PAYMENT_DEPUTY_APPROVAL_NODE and (
                    payment_route_actors(row["payload"] or {}) is not None
                    or _is_ordinary_payment_deputy_stage(row, stage.key)
                )
                if not frozen:
                    actions.append({
                        "action": "delegate", "nodeKey": stage.key,
                        "requiredFields": ["delegateToUserId"],
                    })
            if rights["edit"] and request.status == "needs_revision" and (
                row["requester_user_id"] == ctx.user.id or ctx.user.role == "superadmin" or can_act
            ):
                actions.append({
                    "action": "resubmit", "nodeKey": stage.key, "requiredFields": [],
                })
        if rights["edit"] and request.active_node_keys and (
            row["requester_user_id"] == ctx.user.id or ctx.user.role in {"admin", "superadmin"}
        ):
            actions.append({
                "action": "cancel", "nodeKey": request.active_node_keys[0], "requiredFields": [],
            })
    # Expose only legitimate, unbooked moves. Execution still repeats all service checks.
    booked = await ctx.connection.scalar(select(project_payment_expenses.c.id).where(
        project_payment_expenses.c.request_id == params.payment_request_id,
    ).limit(1))
    can_move = ctx.user.role in {"admin", "superadmin"}
    if not can_move and payment_route_actors(row["payload"] or {}) is None:
        for key in request.active_node_keys:
            can_move = can_move or await _can_act_on_node(ctx.connection, ctx.user, row, key)
    if rights["approve"] and can_move and booked is None:
        nodes = (await ctx.connection.execute(select(
            approval_nodes.c.node_key, approval_nodes.c.title, approval_nodes.c.kind,
        ).where(
            approval_nodes.c.template_id == row["template_id"],
            approval_nodes.c.kind.in_(("approval", "correction")),
        ).order_by(approval_nodes.c.node_key))).mappings().all()
        for node in nodes:
            if node["node_key"] == PAYMENT_DEPUTY_APPROVAL_NODE and (
                payment_route_actors(row["payload"] or {}) == []
            ):
                continue
            actions.append({
                "action": "move", "nodeKey": node["node_key"],
                "stageLabel": node["title"], "requiredFields": [],
            })
    return obj({
        "resourceType": "payment_request", "resourceId": request.id,
        "title": request.title, "status": request.status,
        "expectedUpdatedAt": request.updated_at.isoformat(),
        "activeStages": [
            {"nodeKey": stage.key, "label": stage.label} for stage in request.active_stages
        ],
        "allowedActions": actions,
        "notice": "Согласование продвигает текущий этап маршрута; оно не означает оплату.",
    })


async def decide_payment(ctx: ActionContext, params: DecidePayment) -> JsonDict:
    await ctx.require(
        MODULE, "edit" if params.decision.action in {"resubmit", "cancel"} else "approve",
    )
    # Authorize before locking, then verify current state in the same transaction.
    await read_approval_request(ctx.connection, ctx.user, params.payment_request_id)
    await lock_current(
        ctx.connection, approval_requests, params.payment_request_id, params.expected_updated_at,
    )
    result = await act_on_request(
        ctx.connection, ctx.user, params.payment_request_id, params.decision,
    )
    ctx.emit("approval.updated", result.id)
    return {
        "resourceType": "payment_request", "resourceId": result.id,
        "status": result.status, "updatedAt": result.updated_at.isoformat(),
    }


TOOLS = (
    tool(
        "get_payment_creation_options", SCOPE, MODULE,
        PaymentCreationOptions, payment_creation_options,
        "Проверить право создания заявки и найти точные доступные идентификаторы проектов, "
        "направлений, работ, бюджетных статей или календарных мероприятий. "
        "kind выбирает справочник; для дочерних записей передать projectId. "
        "Не более 50 записей, nextOffset для следующей порции.",
        read_only=True,
    ),
    tool(
        "create_payment_request", SCOPE, MODULE, CreatePayment, create_payment,
        "Создать заявку на оплату по прямому указанию пользователя. Использует штатный "
        "маршрут и права должности; сумма — точное целое значение в единицах валюты, "
        "как в форме Workspace. Не угадывать счета, суммы, проекты или получателей.",
    ),
    tool(
        "get_payment_action_options", SCOPE, MODULE, PaymentTarget, payment_options,
        "Получить текущую версию и разрешённые действия конкретной видимой заявки, "
        "активные этапы и обязательные поля. Перед решением заново проверить данные.",
        read_only=True,
    ),
    tool(
        "act_on_payment_request", SCOPE, MODULE, DecidePayment, decide_payment,
        "По прямому указанию пользователя согласовать, вернуть, отклонить, отменить, "
        "делегировать или передвинуть заявку только штатным действием маршрута. "
        "Сначала получить get_payment_action_options и точный expectedUpdatedAt. "
        "Закрытие/оплата не должны подменяться произвольным переносом.",
        destructive=True,
    ),
)
