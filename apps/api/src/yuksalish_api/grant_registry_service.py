"""Explicit donor facts with the grant's existing access and revision boundaries."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncConnection

from . import grant_service
from .access_control import ensure_module_action
from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError
from .grant_schemas import GrantDetail, GrantRegistry, GrantRegistryWrite
from .grant_tables import grant_requests


async def update_registry(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    grant_id: UUID,
    payload: GrantRegistryWrite,
) -> GrantDetail:
    await ensure_module_action(connection, user, "grants", "edit")
    row = await grant_service.access_grant(connection, user, grant_id, lock=True)
    grant_service._check_revision(row, payload.expected_revision)
    if "update_registry" not in grant_service.allowed_actions(row, user):
        raise WorkspaceRepositoryError(
            403, "Реестр меняют инициатор, постановщик или ответственный",
        )
    registry = GrantRegistry.model_validate(payload.model_dump())
    old = GrantRegistry.model_validate(row["registry"] or {})
    labels = {
        "stage": "Донорский этап", "donor": "Донор", "country": "Страна",
        "budget_amount": "Бюджет", "budget_currency": "Валюта",
        "submission_due_at": "Срок подачи",
    }
    stages = {
        "planned": "Планируется", "submitted": "Подана",
        "ongoing": "Продолжающийся проект", "rejected": "Отклонена донором",
    }
    changes = []
    for field, label in labels.items():
        before = getattr(old, field)
        after = getattr(registry, field)
        if before != after:
            if field == "stage":
                before = stages.get(before, "Без уточнения")
                after = stages.get(after, "Без уточнения")
            changes.append(f"{label}: {before if before is not None else '—'} → "
                           f"{after if after is not None else '—'}")
    if not changes:
        return await grant_service.get_grant(connection, user, grant_id)
    await connection.execute(update(grant_requests).where(grant_requests.c.id == grant_id).values(
        registry=registry.model_dump(mode="json", by_alias=True),
        revision=row["revision"] + 1,
        updated_at=datetime.now(UTC),
    ))
    await grant_service._event(
        connection, row, user, "registry_updated",
        f"{payload.reason}\n" + "\n".join(changes), row["status"],
    )
    return await grant_service.get_grant(connection, user, grant_id)
