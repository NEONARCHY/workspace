"""Minimal company-owned setup for a database with its first administrator."""

from dataclasses import dataclass, replace
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import String, cast, delete, func, insert, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from .auth import AuthenticatedUser
from .tables import (
    approval_nodes,
    approval_templates,
    hr_settings,
    module_access_rules,
    positions,
    users,
)
from .workspace_schemas import SaveWorkflowRequest, WorkflowEdgeResponse, WorkflowNodeResponse

ADMIN_POSITION_NAME = "Kompaniya administratori"


async def sanitize_initial_company_positions(connection: AsyncConnection) -> None:
    """Remove migration-only imports before a SaaS company gets its first user."""
    if await connection.scalar(select(func.count()).select_from(users)):
        raise ValueError("Company initialization requires an empty user table")
    imported_ids = (await connection.execute(select(positions.c.id).where(
        positions.c.source == "bitrix",
    ).with_for_update())).scalars().all()
    for position_id in imported_ids:
        # core_users.position_id is the schema's position FK. Permission subjects and
        # workflow JSON also hold logical references; preserve their targets inactive.
        referenced = await connection.scalar(select(or_(
            select(users.c.id).where(users.c.position_id == position_id).exists(),
            select(module_access_rules.c.id).where(
                module_access_rules.c.subject_type == "position",
                module_access_rules.c.subject_key == str(position_id),
            ).exists(),
            select(approval_nodes.c.id).where(
                cast(approval_nodes.c.config, String).contains(str(position_id)),
            ).exists(),
        )))
        if not referenced:
            await connection.execute(delete(positions).where(positions.c.id == position_id))
    await connection.execute(update(positions).where(
        positions.c.source == "bitrix", positions.c.is_active.is_(True),
    ).values(is_active=False))


@dataclass(frozen=True)
class InitialWorkflow:
    key: str
    name: str
    graph: SaveWorkflowRequest


def initial_company_workflows(admin_id: UUID, position_id: UUID) -> tuple[InitialWorkflow, ...]:
    """Use existing process stage keys, with no imported people or organisation roles."""
    creator = {"creatorPositionIds": [str(position_id)]}
    approver = {"approverUserId": str(admin_id)}

    def node(
        key: str, kind: Literal["start", "approval", "end"], title: str, index: int,
    ) -> WorkflowNodeResponse:
        return WorkflowNodeResponse(
            id=key, kind=kind, label=title, detail="", position_x=index * 260,
            position_y=120, config=dict(creator if kind == "start" else approver
                                        if kind == "approval" else {}),
        )

    def graph(
        nodes: list[tuple[str, Literal["start", "approval", "end"], str]],
        routes: list[tuple[str, str, str]],
    ) -> SaveWorkflowRequest:
        return SaveWorkflowRequest(
            nodes=[node(key, kind, title, index) for index, (key, kind, title) in enumerate(nodes)],
            edges=[WorkflowEdgeResponse(
                id=str(uuid4()), source=source, target=target, outcome=outcome,
            ) for source, target, outcome in routes],
        )

    return (
        InitialWorkflow("payment", "Согласование оплат", graph(
            [("start", "start", "Создание заявки"),
             ("approval", "approval", "Согласование"),
             ("completed", "end", "Завершено"), ("cancelled", "end", "Отказано")],
            [("start", "approval", "submit"), ("approval", "completed", "approve"),
             ("approval", "cancelled", "reject")],
        )),
        InitialWorkflow("project", "Маршрут проектов", graph(
            [("start", "start", "Создание проекта"),
             ("preparation", "approval", "Подготовка"),
             ("approval", "approval", "Согласование"),
             ("success", "end", "Завершено"), ("failure", "end", "Отказано")],
            [("start", "preparation", "approve"), ("preparation", "approval", "approve"),
             ("approval", "success", "approve"), ("approval", "failure", "reject")],
        )),
        InitialWorkflow("trip", "Маршрут поездок", graph(
            [("launch", "start", "Создание поездки"),
             ("deputy_approval", "approval", "Первичная проверка"),
             ("manager_approval", "approval", "Согласование"),
             ("hr", "approval", "Оформление"),
             ("approved", "end", "Согласовано"), ("rejected", "end", "Отказано")],
            [("launch", "deputy_approval", "submit"),
             ("deputy_approval", "manager_approval", "approve"),
             ("deputy_approval", "launch", "return"),
             ("deputy_approval", "rejected", "reject"),
             ("manager_approval", "hr", "approve"),
             ("manager_approval", "launch", "return"),
             ("manager_approval", "rejected", "reject"),
             ("hr", "approved", "approve"), ("hr", "launch", "return"),
             ("hr", "rejected", "reject")],
        )),
    )


async def bootstrap_initial_workspace(
    connection: AsyncConnection, admin: AuthenticatedUser, *, now: datetime,
) -> None:
    """Join the caller's transaction; never replace already configured company routes."""
    from .repository import publish_workflow, save_workflow

    position_id: UUID | None = await connection.scalar(select(positions.c.id).where(
        positions.c.name == ADMIN_POSITION_NAME,
    ))
    if position_id is None:
        position_id = uuid4()
        await connection.execute(insert(positions).values(
            id=position_id, name=ADMIN_POSITION_NAME, is_active=True, sort_order=0,
            source="workspace", aliases=[], created_at=now, updated_at=now,
        ))
    await connection.execute(update(users).where(users.c.id == admin.id).values(
        position_id=position_id, job_title=ADMIN_POSITION_NAME,
    ))
    actor = replace(admin, position_id=position_id, job_title=ADMIN_POSITION_NAME)

    initial_hr = pg_insert(hr_settings).values(
        id=1, chair_user_id=admin.id, hr_user_id=admin.id,
        updated_by_user_id=admin.id, updated_at=now,
    )
    await connection.execute(initial_hr.on_conflict_do_update(
        index_elements=[hr_settings.c.id],
        set_={
            "chair_user_id": func.coalesce(hr_settings.c.chair_user_id, admin.id),
            "hr_user_id": func.coalesce(hr_settings.c.hr_user_id, admin.id),
        },
    ))

    for workflow in initial_company_workflows(admin.id, position_id):
        existing = await connection.scalar(select(approval_templates.c.id).where(
            approval_templates.c.template_key == workflow.key,
        ).limit(1))
        if existing is not None:
            continue
        template_id = uuid4()
        await connection.execute(insert(approval_templates).values(
            id=template_id, template_key=workflow.key, name=workflow.name,
            request_kind="payment" if workflow.key == "payment" else "generic",
            version=1, status="draft", form_schema={"process": workflow.key},
            created_by_user_id=admin.id, created_at=now, published_at=None,
        ))
        await save_workflow(connection, actor, template_id, workflow.graph)
        # Reuse publication's graph, live approver and route validation, then its editable copy.
        await publish_workflow(connection, actor, template_id)
