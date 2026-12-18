"""Atomic, audited import of applications already submitted to their donors."""

import hashlib
import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID, uuid4, uuid5

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import insert, select, text, update
from sqlalchemy.ext.asyncio import AsyncConnection

from . import grant_service
from .access_control import ensure_module_action
from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError
from .grant_schemas import GrantRegistry
from .grant_tables import grant_history_viewers, grant_requests
from .tables import audit_events, users

_NAMESPACE = UUID("9679b028-9304-4df8-97b2-2023dfef41a0")
_Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=240)]


class HistoricalGrant(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    key: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,79}$")
    title: _Title
    title_aliases: list[_Title] = Field(default_factory=list, max_length=10)
    description: str = Field(min_length=3, max_length=12000)
    assignee_id: UUID
    co_assignee_ids: list[UUID] = Field(default_factory=list, max_length=100)
    registry: GrantRegistry


class HistoricalBatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    source: str = Field(min_length=3, max_length=240)
    items: list[HistoricalGrant] = Field(min_length=1, max_length=100)
    viewer_ids: frozenset[UUID] = Field(default_factory=frozenset, max_length=100)


@dataclass(frozen=True)
class HistoricalMatch:
    key: str
    grant_id: UUID
    title: str
    existing: bool
    viewers_to_add: int = 0


def _title_key(title: str) -> str:
    normalized = unicodedata.normalize("NFKC", title).casefold()
    normalized = normalized.translate(str.maketrans("", "", "'\u2019\u2018\u02bb\u02bc`"))
    return " ".join(re.findall(r"[^\W_]+", normalized))


async def import_historical_grants(
    connection: AsyncConnection,
    user: AuthenticatedUser,
    batch: HistoricalBatch,
    *,
    expected_new: int | None = None,
) -> list[HistoricalMatch]:
    """Preview by default. When applying, the caller commits the entire batch at once."""
    if user.role not in {"admin", "superadmin"}:
        raise WorkspaceRepositoryError(403, "Исторический импорт доступен администратору")
    await ensure_module_action(connection, user, "grants", "create")
    if expected_new is not None:
        # Also serializes this comparison with ordinary grant inserts and title edits.
        await connection.execute(text("LOCK TABLE grant_requests IN SHARE ROW EXCLUSIVE MODE"))
    rows = (await connection.execute(select(
        grant_requests.c.id, grant_requests.c.title, grant_requests.c.creation_hash,
        grant_requests.c.workflow_version,
    ))).mappings().all()
    by_id = {row["id"]: row for row in rows}
    by_title: dict[str, set[UUID]] = {}
    for row in rows:
        by_title.setdefault(_title_key(row["title"]), set()).add(row["id"])

    existing_viewers: dict[UUID, set[UUID]] = {}
    if batch.viewer_ids:
        active = (await connection.execute(select(users.c.id).where(
            users.c.id.in_(batch.viewer_ids), users.c.status == "active",
        ))).scalars().all()
        if len(active) != len(batch.viewer_ids):
            raise WorkspaceRepositoryError(422, "Для просмотра нужны активные учётные записи")
        viewer_rows = await connection.execute(select(
            grant_history_viewers.c.grant_id, grant_history_viewers.c.user_id,
        ).where(grant_history_viewers.c.user_id.in_(batch.viewer_ids)))
        for viewer in viewer_rows:
            existing_viewers.setdefault(viewer.grant_id, set()).add(viewer.user_id)

    item_keys: set[str] = set()
    title_keys: set[str] = set()
    plan: list[HistoricalMatch] = []
    pending: list[tuple[HistoricalGrant, UUID, str]] = []
    shares: dict[UUID, frozenset[UUID]] = {}
    for item in batch.items:
        titles = {_title_key(value) for value in [item.title, *item.title_aliases]}
        if item.key in item_keys or titles & title_keys or "" in titles:
            raise WorkspaceRepositoryError(422, f"Повторяющееся название или ключ: {item.title}")
        item_keys.add(item.key)
        title_keys.update(titles)
        if item.registry.stage != "submitted" or not item.registry.donor:
            raise WorkspaceRepositoryError(422, f"Нужны донор и этап «Подана»: {item.title}")
        people = [item.assignee_id, *item.co_assignee_ids]
        if len(people) != len(set(people)):
            raise WorkspaceRepositoryError(422, f"Повторяется участник: {item.title}")

        grant_id = uuid5(_NAMESPACE, f"{batch.source}\n{item.key}")
        fingerprint = hashlib.sha256(item.model_dump_json().encode()).hexdigest()
        indexed = by_id.get(grant_id)
        matches = {match for title in titles for match in by_title.get(title, set())}
        if indexed is not None:
            if indexed["creation_hash"] != fingerprint:
                raise WorkspaceRepositoryError(
                    409, f"Изменены данные импортированной заявки: {item.title}",
                )
            matches.add(grant_id)
        if len(matches) > 1:
            raise WorkspaceRepositoryError(409, f"Найдено несколько возможных дублей: {item.title}")
        existing = next(iter(matches), None)
        # A title match can skip an import, but it cannot grant access to another record.
        if batch.viewer_ids and (
            existing is None or (indexed is not None and indexed["workflow_version"] == 3)
        ):
            missing = batch.viewer_ids.difference(existing_viewers.get(grant_id, ()))
            if missing:
                shares[grant_id] = missing
        if existing is not None:
            plan.append(HistoricalMatch(
                item.key, existing, by_id[existing]["title"], True, len(shares.get(existing, ())),
            ))
            continue

        matched_people = (await connection.execute(select(users.c.id).where(
            users.c.id.in_(people), users.c.status.in_(("active", "archived")),
        ))).scalars().all()
        if len(matched_people) != len(people):
            raise WorkspaceRepositoryError(422, f"Участник заявки не найден: {item.title}")
        plan.append(HistoricalMatch(
            item.key, grant_id, item.title, False, len(shares.get(grant_id, ())),
        ))
        pending.append((item, grant_id, fingerprint))

    if expected_new is None:
        return plan
    if len(pending) != expected_new:
        raise WorkspaceRepositoryError(
            409, f"Ожидалось новых заявок: {expected_new}. Найдено: {len(pending)}.",
        )

    now = datetime.now(UTC)
    for item, grant_id, fingerprint in pending:
        row = (await connection.execute(insert(grant_requests).values(
            id=grant_id,
            creation_hash=fingerprint,
            title=item.title,
            description=item.description,
            registry=item.registry.model_dump(mode="json", by_alias=True),
            initiator_user_id=user.id,
            assignee_id=item.assignee_id,
            co_assignee_ids=[str(person_id) for person_id in item.co_assignee_ids],
            workflow_version=3,
            status="completed",
            revision=1,
            checklist=[],
            result_text="",
            created_at=now,
            updated_at=now,
        ).returning(grant_requests))).mappings().one()
        chat_id = await grant_service._sync_chat(connection, row)
        await connection.execute(update(grant_requests).where(
            grant_requests.c.id == grant_id,
        ).values(chat_id=chat_id))
        await grant_service._event(
            connection, row, user, "historical_import", batch.source, "completed",
        )
    if shares:
        await connection.execute(insert(grant_history_viewers), [
            {"grant_id": grant_id, "user_id": viewer, "granted_by_user_id": user.id,
             "granted_at": now}
            for grant_id, viewers in shares.items() for viewer in viewers
        ])
        await connection.execute(insert(audit_events), [
            {"id": uuid4(), "actor_user_id": user.id, "action": "grant.historical_view_access",
             "target_type": "grant", "target_id": grant_id, "created_at": now,
             "details": {"viewerIds": [str(viewer) for viewer in sorted(viewers)]}}
            for grant_id, viewers in shares.items()
        ])
    return plan
