"""Private, version-checked travel certificates for registered subsidy orders."""

from datetime import UTC, datetime
from hashlib import sha256
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncConnection

from .auth import AuthenticatedUser
from .errors import WorkspaceRepositoryError as Error
from .tables import audit_events, hr_settings, users
from .trip_certificate import CertificateFront, CertificateMark, CertificateState, CertificateWrite
from .trip_certificate import has_certificate as eligible
from .trip_certificate_records import save_issued_people, trip_certificates
from .trip_document_service import _people, _row, ensure_document_access

_LOCAL = ZoneInfo("Asia/Tashkent")


async def certificate(
    connection: AsyncConnection, user: AuthenticatedUser, request_id: UUID,
    *, changes: CertificateWrite | None = None,
) -> tuple[CertificateFront, CertificateState]:
    trip = await _row(connection, request_id, lock=changes is not None)
    await ensure_document_access(connection, user, request_id, trip)
    if not eligible(trip):
        raise Error(404, "Для этой поездки командировочное удостоверение недоступно")
    if changes is not None:
        hr_id = await connection.scalar(select(hr_settings.c.hr_user_id).where(
            hr_settings.c.id == 1,
        ).with_for_update(read=True))
        if user.id != hr_id:
            raise Error(403, "Отметки может редактировать назначенный кадровик")
    record = (await connection.execute(select(trip_certificates).where(
        trip_certificates.c.request_id == request_id,
    ))).mappings().one_or_none()
    if record is None:
        # Older signed orders predate certificate snapshots.
        legacy = trip.get("resolution_snapshot") or {}
        people = legacy.get("employees") or await _people(connection, request_id)
        chair = legacy.get("chair") or await connection.scalar(select(users.c.full_name).where(
            users.c.id == trip["order_signer_user_id"],
        )) or ""
        names = [item[0] for item in people]
    else:
        names, chair = record["people"], record["chair"]
    number = " ".join(value for value in (trip["order_number"], trip.get("order_series")) if value)
    issued = trip["order_issued_at"].astimezone(_LOCAL).date()
    front = CertificateFront(number, issued, names, chair, trip["destination"],
                             trip["start_date"], trip["end_date"])
    order_version = sha256(trip["order_pdf_key"].encode()).hexdigest()
    revision = record["revision"] if record else 0
    marks = [CertificateMark.model_validate(item) for item in record["marks"]] if record else []
    if changes is None:
        return front, CertificateState(order_version=order_version, revision=revision,
                                       marks=marks or [CertificateMark() for _ in range(3)])
    if changes.order_version != order_version or changes.revision != revision:
        raise Error(409, "Приказ или отметки уже изменились. Откройте удостоверение заново")
    if record is None:
        await save_issued_people(connection, request_id, [(name, "") for name in names], chair)
    await connection.execute(update(trip_certificates).where(
        trip_certificates.c.request_id == request_id,
    ).values(revision=revision + 1, marks=[
        item.model_dump(mode="json") for item in changes.marks
    ]))
    await connection.execute(audit_events.insert().values(
        id=uuid4(), actor_user_id=user.id, action="trip.certificate_marks_updated",
        target_type="trip_request", target_id=request_id,
        details={"revision": revision + 1}, created_at=datetime.now(UTC),
    ))
    return front, CertificateState(order_version=order_version, revision=revision + 1,
                                   marks=changes.marks)
