import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID

import structlog
from fastapi import HTTPException
from sqlalchemy import and_, delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine
from sqlalchemy.sql.elements import ColumnElement

from .apns import ApplePushClient, PushResult
from .auth import load_authenticated_user
from .errors import WorkspaceRepositoryError
from .mobile_push_tables import push_deliveries, push_devices
from .repository import (
    ensure_mobile_notification_current,
    get_notification_preferences,
    mobile_notification_candidates,
)
from .tables import auth_sessions, users, workspace_notifications
from .workspace_schemas import NotificationPreferencesResponse

logger = structlog.get_logger("workspace_mobile_push")
_lifetime = timedelta(minutes=15)
_check_interval = timedelta(seconds=40)
_kind_preferences = {
    "message": "messages_enabled",
    "task": "tasks_enabled",
    "approval": "approvals_enabled",
    "trip": "trips_enabled",
    "calendar": "calendar_enabled",
    "absence": "absences_enabled",
    "zoom": "zoom_enabled",
    "birthday": "calendar_enabled",
    "feed": "feed_enabled",
}


def _delivery_enabled(
    preferences: NotificationPreferencesResponse, kind: str, reminder: bool,
) -> bool:
    if reminder and not preferences.reminders_enabled:
        return False
    field = _kind_preferences.get(kind)
    return field is None or bool(getattr(preferences, field))


def _active_installations(now: datetime) -> ColumnElement[bool]:
    return and_(
        auth_sessions.c.revoked_at.is_(None), auth_sessions.c.expires_at > now,
        users.c.status == "active",
    )


_installations = push_devices.join(
    auth_sessions, auth_sessions.c.id == push_devices.c.session_id,
).join(users, users.c.id == auth_sessions.c.user_id)


async def queue_due_device(connection: AsyncConnection, now: datetime) -> bool:
    device = (await connection.execute(select(
        push_devices, auth_sessions.c.user_id, auth_sessions.c.admin_mode_enabled,
    ).select_from(_installations).where(
        _active_installations(now), push_devices.c.next_check_at <= now,
    ).order_by(push_devices.c.next_check_at, push_devices.c.id)
        .limit(1).with_for_update(of=push_devices, skip_locked=True))).mappings().first()
    if device is None:
        return False
    await connection.execute(update(push_devices).where(push_devices.c.id == device["id"]).values(
        next_check_at=now + _check_interval,
    ))
    user = await load_authenticated_user(
        connection, device["user_id"], session_id=device["session_id"],
        admin_mode_enabled=device["admin_mode_enabled"],
    )
    if user is None:
        return True
    since = max(device["registered_at"], now - _lifetime)
    notices = await mobile_notification_candidates(connection, user, since)
    preferences = await get_notification_preferences(connection, user)
    eligible = [
        UUID(item.id) for item in notices
        if _delivery_enabled(preferences, item.kind, item.is_reminder)
    ]
    # An older pending attempt must not leak through after a permission or stage change.
    await connection.execute(update(push_deliveries).where(
        push_deliveries.c.device_id == device["id"],
        push_deliveries.c.finished_at.is_(None),
        push_deliveries.c.notice_id.not_in(eligible),
    ).values(finished_at=now))
    if eligible:
        await connection.execute(insert(push_deliveries).values([
            {"device_id": device["id"], "notice_id": identifier, "due_at": now}
            for identifier in eligible
        ]).on_conflict_do_nothing())
    await connection.execute(delete(push_deliveries).where(
        push_deliveries.c.device_id == device["id"],
        push_deliveries.c.due_at < now - timedelta(days=1),
    ))
    return True


async def deliver_due_notice(
    connection: AsyncConnection, client: ApplePushClient, now: datetime,
) -> bool:
    # The device row also serializes delivery with unregistration and token rotation.
    delivery = (await connection.execute(select(
        push_deliveries, push_devices.c.token, workspace_notifications,
        push_devices.c.session_id, auth_sessions.c.admin_mode_enabled,
    ).select_from(_installations.join(
        push_deliveries, push_deliveries.c.device_id == push_devices.c.id,
    ).join(workspace_notifications, workspace_notifications.c.id == push_deliveries.c.notice_id))
        .where(
            _active_installations(now),
            workspace_notifications.c.user_id == auth_sessions.c.user_id,
            workspace_notifications.c.occurred_at > push_devices.c.registered_at,
            workspace_notifications.c.occurred_at > now - _lifetime,
            workspace_notifications.c.read_at.is_(None),
            workspace_notifications.c.resolved_at.is_(None),
            workspace_notifications.c.dismissed_at.is_(None),
            push_deliveries.c.finished_at.is_(None),
            push_deliveries.c.due_at <= now,
        ).order_by(
            push_deliveries.c.due_at, push_deliveries.c.device_id, push_deliveries.c.notice_id,
        )
        .limit(1).with_for_update(of=push_devices, skip_locked=True))).mappings().first()
    if delivery is None:
        return False
    statement = update(push_deliveries).where(
        push_deliveries.c.device_id == delivery["device_id"],
        push_deliveries.c.notice_id == delivery["notice_id"],
    )
    user = await load_authenticated_user(
        connection, delivery["user_id"], session_id=delivery["session_id"],
        admin_mode_enabled=delivery["admin_mode_enabled"],
    )
    if user is None:
        return False
    preferences = await get_notification_preferences(connection, user)
    if not _delivery_enabled(preferences, delivery["kind"], delivery["is_reminder"]):
        await connection.execute(statement.values(finished_at=now))
        return True
    try:
        await ensure_mobile_notification_current(connection, user, delivery)
    except (WorkspaceRepositoryError, HTTPException) as error:
        if error.status_code not in (403, 404):
            raise
        await connection.execute(statement.values(finished_at=now))
        return True

    result = await client.send(
        delivery["token"], delivery["notice_id"], delivery["occurred_at"] + _lifetime,
        sound=preferences.sound_enabled,
    )
    if result is PushResult.INVALID_DEVICE:
        await connection.execute(delete(push_devices).where(
            push_devices.c.id == delivery["device_id"],
        ))
        return True
    attempts = delivery["attempts"] + 1
    if result is PushResult.RETRY and attempts < 5:
        delay = timedelta(seconds=30 * 2**(attempts - 1))
        statement = statement.values(attempts=attempts, due_at=now + delay)
    else:
        statement = statement.values(attempts=attempts, finished_at=now)
    await connection.execute(statement)
    if result is not PushResult.ACCEPTED:
        logger.warning("mobile_push_delivery_outcome", outcome=result.value, attempts=attempts)
    return True


async def run_mobile_push(engine: AsyncEngine, client: ApplePushClient) -> None:
    next_prune = datetime.now(UTC)
    while True:
        did_work = False
        try:
            now = datetime.now(UTC)
            if now >= next_prune:
                async with engine.begin() as connection:
                    active = select(auth_sessions.c.id).join(
                        users, users.c.id == auth_sessions.c.user_id,
                    ).where(_active_installations(now))
                    await connection.execute(delete(push_devices).where(
                        push_devices.c.session_id.not_in(active),
                    ))
                next_prune = now + timedelta(hours=1)
            for _ in range(8):
                async with engine.begin() as connection:
                    queued = await queue_due_device(connection, datetime.now(UTC))
                async with engine.begin() as connection:
                    delivered = await deliver_due_notice(connection, client, datetime.now(UTC))
                if not (queued or delivered):
                    break
                did_work = True
        except Exception as error:
            # Exception text from HTTP clients can contain a device token in the request URL.
            logger.error("mobile_push_cycle_failed", error_type=type(error).__name__)
        await asyncio.sleep(1 if did_work else 5)
