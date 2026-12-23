"""One physical Exat executor. Only explicit server jobs can sign or send."""

from __future__ import annotations

import hashlib
import json
import threading
import time
import traceback
from collections.abc import Callable
from contextlib import nullcontext, suppress
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlencode
from uuid import UUID

from .authority import executing_server_job
from .client import WorkspaceClient, WorkspaceError
from .delivery import (
    close_prepared,
    compose_identity,
    grouped_addresses,
    guarded_send,
    mailing_exat_attachments,
    prepare_compose,
    prepared_open,
)
from .state import State
from .sync import ArchiveSync


class DeliveryEvidenceConflict(WorkspaceError):
    """The local delivery journal contradicts a server retry; do not touch compose."""


class DeliveryWorker:
    def __init__(self, service: Any, client: WorkspaceClient, state: State):
        self.service, self.client, self.state = service, client, state
        self.sync = ArchiveSync(service, client, state)
        self.root = Path(service.archive_root) / "workspace"
        self.prepared_handles: dict[int, int | None] = {}

    @staticmethod
    def _packet_identity(row: Any) -> dict[str, Any]:
        metadata = json.loads(row["dry_run_json"] or "{}")
        path = Path(str(row["signed_file_path"] or ""))
        if not metadata.get("workspace_letter_id") or not path.is_file():
            raise WorkspaceError(
                "Локальный подписанный пакет отсутствует; переключение формы запрещено."
            )
        attachments = []
        paths = json.loads(dict(row).get("attachment_paths_json") or "[]")
        for value in paths:
            attachment = Path(value)
            if not attachment.is_file():
                raise WorkspaceError("Приложение отсутствует; переключение формы запрещено.")
            attachments.append(
                {
                    "path": str(attachment),
                    "sha256": hashlib.sha256(attachment.read_bytes()).hexdigest(),
                }
            )
        return {
            "letter_id": metadata["workspace_letter_id"],
            "subject": row["subject"],
            "recipient": row["destination_address"],
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "attachments": attachments,
        }

    def _parked_compose_matches(self, row: Any) -> bool:
        record = self.state.get(f"parked-compose:{row['id']}")
        if not isinstance(record, dict):
            return False
        try:
            return record.get("packet") == self._packet_identity(row)
        except (OSError, ValueError, TypeError, WorkspaceError):
            return False

    def _confirmed_not_sent_retry(self, job: dict[str, Any], row: Any) -> bool:
        metadata = json.loads(row["dry_run_json"] or "{}")
        prepare = (
            self.state.get("started:" + str(metadata.get("workspace_prepare_job") or "")) or {}
        )
        actor = job.get("senderTelegramId") or prepare.get("senderTelegramId")
        if not actor or metadata.get("workspace_letter_id") != job["letterId"]:
            return False
        letter = self.client.request(
            f"/ai-referent/agent/letters/{UUID(job['letterId'])}",
            telegram_id=str(actor),
        )
        if (
            letter.get("id") != job["letterId"]
            or letter.get("status") != "sending"
            or letter.get("outgoingNumber") != row["outgoing_number"]
            or str(letter.get("yearSuffix")) != str(row["year_suffix"])
            or letter.get("route") != "exat"
            or letter.get("recipientAddress") != row["destination_address"]
        ):
            return False
        try:
            failed_at = datetime.fromisoformat(row["updated_at"].replace("Z", "+00:00"))
            if failed_at.tzinfo is None:
                return False
        except (KeyError, TypeError, ValueError, AttributeError):
            return False
        for event in letter.get("events", []):
            if (
                event.get("eventType") != "letter.confirm_not_sent"
                or not event.get("id")
                or not event.get("actorUserId")
                or event.get("fromStatus") != "delivery_unknown"
                or event.get("toStatus") != "referent_review_pending"
            ):
                continue
            try:
                confirmed_at = datetime.fromisoformat(event["createdAt"].replace("Z", "+00:00"))
                if confirmed_at.tzinfo is None or confirmed_at <= failed_at:
                    continue
            except (KeyError, ValueError, TypeError, AttributeError):
                continue
            key = "retry-not-sent-proof:" + event["id"]
            receipt = {"jobId": job["id"], "packet": self._packet_identity(row)}
            if self.state.claim(key, receipt) or self.state.get(key) == receipt:
                return True
        return False

    def _prepare_compose(self, local_id: int, *, verify_parked: bool = False) -> int | None:
        row = self.service.database.get_outgoing_letter(local_id)
        if row is None:
            raise WorkspaceError("Локальное письмо не найдено.")
        if row["destination_route"] != "exat":
            return prepare_compose(self.service, local_id)
        with self.service.automation.gui_lock(
            operation="workspace_switch_compose",
            priority=True,
            extra={"outgoing_id": local_id},
            timeout_seconds=45,
        ):
            self._check_exat_transport(local_id, for_preparation=True)
            current_handle = self.prepared_handles.get(local_id)
            if current_handle is not None and prepared_open(self.service, row, current_handle):
                return current_handle
            # E-XAT has one modal composer. Park only our exact, never-sent form;
            # the signed packet and server approvals remain unchanged.
            for other_id, handle in list(self.prepared_handles.items()):
                if other_id == local_id or handle is None:
                    continue
                other = self.service.database.get_outgoing_letter(other_id)
                if (
                    other is None
                    or other["destination_route"] != "exat"
                    or other["status"] != "exat_compose_prepared"
                ):
                    continue
                if not prepared_open(self.service, other, handle):
                    continue
                metadata = json.loads(other["dry_run_json"] or "{}")
                compose = metadata.get("exat_compose", {})
                attempt = metadata.get("manual_send_result")
                if (
                    compose.get("status") != "prepared"
                    or compose.get("send_button_clicked") is not False
                    or compose.get("send_attempts") != 0
                    or compose.get("send_confirmed") is not False
                    or attempt
                ):
                    raise WorkspaceError(
                        "Предыдущее окно требует сверки отправки. "
                        "Автоматическое закрытие запрещено."
                    )
                packet = self._packet_identity(other)
                closed = close_prepared(self.service, other, handle)
                if closed.get("status") == "not_open":
                    raise WorkspaceError(
                        "Предыдущее окно исчезло во время переключения. "
                        "Требуется сверка отправки."
                    )
                self.prepared_handles.pop(other_id, None)
                self.state.put(f"parked-compose:{other_id}", {"packet": packet})
                self.service.database.write_outgoing_event(
                    other_id,
                    "workspace_compose_parked",
                    "Prepared form closed to process another letter; no Send click.",
                    {"next_outgoing_id": local_id, "signed_sha256": packet["sha256"]},
                )
            if verify_parked:
                verification = self.service.verify_prepared_exat_send(
                    local_id,
                    actor="workspace_parked_compose_verification",
                    max_rows=20,
                    gui_lock_timeout_seconds=5,
                )
                if verification.get("status") in {"sent_confirmed", "already_sent"}:
                    self.state.remove(f"parked-compose:{local_id}")
                    return None
                if verification.get("verification", {}).get("status") != "not_found":
                    details = verification.get("verification", {})
                    raise WorkspaceError(
                        "Сверка Отправленных перед восстановлением формы не завершена. "
                        "Отправка остановлена. "
                        + str(details.get("status") or verification.get("status") or "unknown")
                        + ": "
                        + str(details.get("warning") or "")
                    )
            handle = prepare_compose(self.service, local_id)
            self.state.remove(f"parked-compose:{local_id}")
            return handle

    def _check_exat_transport(self, local_id: int, *, for_preparation: bool = False) -> bool:
        from src.outgoing.exat_sender import ExatTransportState

        state = self.service.inspect_exat_delivery(local_id)
        if not isinstance(state, ExatTransportState):
            raise WorkspaceError(
                "Проверка журнала E-XAT не дала достоверного результата. Отправка остановлена."
            )
        if state.status == "not_found" and state.available:
            return False
        if state.confirmed:
            if for_preparation:
                raise WorkspaceError(
                    "E-XAT уже подтвердил отправку этого номера и адресата. "
                    "Новая форма заблокирована до сверки статуса."
                )
            verified = self.service.verify_prepared_exat_send(
                local_id, actor="workspace_transport_preflight"
            )
            if verified.get("status") in {"sent_confirmed", "already_sent"}:
                return True
            raise WorkspaceError(
                "Журналы E-XAT и Workspace расходятся. Повтор отправки запрещён."
            )
        raise WorkspaceError(self.service._exat_transport_block_reason(state))

    def audit_exat_transport(self) -> None:
        if time.monotonic() < getattr(self, "_next_transport_audit", 0):
            return
        self._next_transport_audit = time.monotonic() + 60
        inspect = getattr(self.service, "inspect_exat_delivery", None)
        if not callable(inspect):
            return
        for raw in self.service.database.list_outgoing_letters():
            row = dict(raw)
            if row.get("destination_route") != "exat":
                continue
            try:
                metadata = json.loads(row.get("dry_run_json") or "{}")
                if not isinstance(metadata, dict) or self._mailing_prepare(metadata):
                    continue
                attempt = metadata.get("manual_send_result") or {}
                prior = metadata.get("exat_local_transport") or {}
                if (
                    row["status"]
                    in {
                        "send_failed",
                        "delivery_unknown",
                        "exat_compose_partial",
                        "exat_compose_prepared",
                    }
                    or prior.get("pending")
                    or (
                        row["status"] == "exat_sent"
                        and attempt.get("send_button_clicked")
                        and not attempt.get("send_confirmed")
                    )
                ):
                    inspect(row["id"])
            except (ValueError, TypeError, KeyError):
                continue

    def _mailing_prepare(self, metadata: dict[str, Any]) -> bool:
        if metadata.get("workspace_mailing"):
            return True
        prepare_id = metadata.get("workspace_prepare_job")
        return isinstance(prepare_id, str) and bool(
            (self.state.get("started:" + prepare_id) or {}).get("mailing")
        )

    def reconcile_confirmed_deliveries(self) -> None:
        """Mirror explicit server attestations; never infer delivery or click Send."""
        changed = False
        for raw in self.service.database.list_outgoing_letters():
            row = dict(raw)
            if row["status"] not in {
                "send_failed",
                "delivery_unknown",
                "exat_compose_partial",
                "exat_compose_prepared",
                "webmail_dry_run_prepared",
                "send_dry_run_prepared",
            }:
                continue
            try:
                metadata = json.loads(row.get("dry_run_json") or "{}")
            except (TypeError, ValueError):
                continue
            if not isinstance(metadata, dict) or self._mailing_prepare(metadata):
                continue
            letter_id = metadata.get("workspace_letter_id")
            prepare_id = metadata.get("workspace_prepare_job")
            if not letter_id or not prepare_id:
                continue
            job = self.state.get("started:" + prepare_id) or {}
            actor = job.get("senderTelegramId")
            if job.get("letterId") != letter_id or not actor:
                continue
            try:
                letter = self.client.request(
                    f"/ai-referent/agent/letters/{UUID(letter_id)}",
                    telegram_id=str(actor),
                )
            except WorkspaceError as error:
                if error.status in {403, 404}:
                    continue
                raise
            proof = next(
                (
                    event
                    for event in letter.get("events", [])
                    if event.get("toStatus") == "sent"
                    and event.get("id")
                    and (
                        event.get("eventType") == "agent.sent"
                        or (
                            event.get("eventType") == "letter.confirm_sent"
                            and event.get("actorUserId")
                        )
                    )
                ),
                None,
            )
            if (
                letter.get("id") != letter_id
                or letter.get("status") != "sent"
                or letter.get("mailingRecipients") is not None
                or not proof
                or not letter.get("sentAt")
                or letter.get("outgoingNumber") != row["outgoing_number"]
                or str(letter.get("yearSuffix")) != str(row["year_suffix"])
                or letter.get("route") != row["destination_route"]
                or letter.get("recipientAddress") != row["destination_address"]
                or letter.get("route") not in {"exat", "webmail", "edo"}
            ):
                continue
            attempt = metadata.get("manual_send_result") or {}
            if (
                proof["eventType"] == "agent.sent"
                and row["destination_route"] == "exat"
                and attempt.get("send_button_clicked")
                and attempt.get("send_confirmed") is not True
                and not (metadata.get("exat_sent_verification") or {}).get("confirmed")
                and not (metadata.get("exat_local_transport") or {}).get("confirmed")
            ):
                continue
            try:
                sent_at = datetime.fromisoformat(letter["sentAt"].replace("Z", "+00:00"))
            except (AttributeError, ValueError):
                continue
            if sent_at.tzinfo is None:
                continue
            metadata["workspace_delivery_confirmation"] = {
                "event_id": proof["id"],
                "actor_user_id": proof["actorUserId"],
                "comment": proof.get("comment", ""),
                "sent_at": letter["sentAt"],
                "source": proof["eventType"],
            }
            # The conditional write cannot overwrite a concurrently changed local task.
            with self.service.database.connect() as connection:
                updated = connection.execute(
                    "UPDATE outgoing_letters SET status=?, review_status='approved', "
                    "sent_at=?, dry_run_json=? WHERE id=? AND status=? AND dry_run_json=?",
                    (
                        letter["route"] + "_sent",
                        sent_at.isoformat(),
                        json.dumps(metadata, ensure_ascii=False),
                        row["id"],
                        row["status"],
                        row["dry_run_json"],
                    ),
                ).rowcount
            if updated:
                self.service._clear_manual_send_hold(row["id"])
                changed = True
        if changed:
            self.service._rewrite_journal()

    def bootstrap(self) -> None:
        self.sync.assert_no_legacy_pending()
        self.sync.run()  # Numbers are registered before the server can allocate new ones.
        self.client.request(
            "/ai-referent/agent/ready?" + urlencode({"agentId": self.client.agent_id}),
            method="POST",
        )

    def receipt(self, job: dict[str, Any], outcome: str, detail: str) -> dict[str, Any]:
        return {
            "agentId": self.client.agent_id,
            "leaseToken": job["leaseToken"],
            "outcome": outcome,
            "detail": detail[:2000],
        }

    def flush_results(self) -> None:
        for key, record in self.state.pending("result:"):
            try:
                self.client.request(
                    f"/ai-referent/agent/jobs/{key.split(':', 1)[1]}/result", record, method="POST"
                )
            except WorkspaceError as error:
                if error.status != 409:
                    raise
                # The server expired the lease. Retain evidence; never execute it again.
                self.state.put("unconfirmed:" + key, record)
            self.state.remove(key)

    def check_documents(self) -> bool:
        # A read-only DOCX check must not wait for the potentially long archive
        # reconciliation that gates numbering and real delivery jobs.
        from .preflight import run_preflight

        return run_preflight(self.service, self.client, self.state)

    def tick(self) -> None:
        # Shared mode reads assignments from the API on every action; acknowledge liveness
        # without rewriting the legacy SQLite reviewer history.
        configuration = self.client.configuration()
        self.client.acknowledge(configuration["revision"])
        self.audit_exat_transport()
        self.reconcile_confirmed_deliveries()
        self.flush_results()
        job = self.client.request(
            "/ai-referent/agent/jobs/claim?"
            + urlencode(
                {
                    "agentId": self.client.agent_id,
                    "mailingVersion": 1,
                    "groupedMailingVersion": 1,
                }
            ),
            method="POST",
        ).get("job")
        if not job:
            return
        job_id = str(UUID(job["id"]))
        if not self.state.claim("started:" + job_id, job):
            # A persisted start with no acknowledged result must not repeat a GUI click.
            self.state.put(
                "result:" + job_id,
                self.receipt(
                    job,
                    "unknown",
                    "Исполнение уже начиналось. Проверьте журнал Exat; "
                    "автоматический повтор заблокирован.",
                ),
            )
            self.flush_results()
            return
        stop = threading.Event()
        lost = threading.Event()

        def heartbeat() -> None:
            while not stop.wait(25):
                try:
                    self.client.request(
                        f"/ai-referent/agent/jobs/{job_id}/heartbeat",
                        {
                            "agentId": self.client.agent_id,
                            "leaseToken": job["leaseToken"],
                        },
                        method="POST",
                    )
                except WorkspaceError:
                    lost.set()
                    return

        thread = threading.Thread(target=heartbeat, name="workspace-job-heartbeat", daemon=True)
        thread.start()
        authority = executing_server_job.set(True)
        try:
            if job["kind"] in {"prepare", "reprepare"}:
                result = self.prepare(job)
            elif job["kind"] == "sign_only":
                result = self.sign_only(job)
            elif job["kind"] == "send_group":
                result = self.send_group(job, lost)
            elif job["kind"] == "send":
                if job.get("recipientId"):
                    result = self.send_recipient(job, lost)
                else:
                    result = self.send(job, lost)
            elif job["kind"] == "dispatch":
                result = self.dispatch(job)
            elif job["kind"] in {"cancel", "replace", "record_sent", "delete"}:
                result = self.finish_local(job)
            else:
                raise WorkspaceError("Неизвестный вид задания. Исполнение остановлено.")
        except Exception as error:
            # Boundary around existing GUI/Office libraries: persist an explicit failure,
            # not a swallowed exception or automatic retry of a possibly delivered letter.
            # Optional diagnostics must not replace the business result.
            with suppress(Exception):
                self.state.put(
                    "job-error:" + job_id,
                    {
                        "kind": job["kind"],
                        "error_type": type(error).__name__,
                        "detail": str(error)[:2000],
                        "traceback": traceback.format_exc()[-10000:],
                        "recorded_at": datetime.now(UTC).isoformat(),
                    },
                )
            result = self.receipt(
                job,
                "unknown"
                if (
                    job["kind"] in {"send", "send_group", "record_sent"}
                    or isinstance(error, DeliveryEvidenceConflict)
                )
                else "failed",
                (
                    str(error)[:1500]
                    if isinstance(error, WorkspaceError)
                    else f"{type(error).__name__}: ошибка обработки на ПК референта."
                ),
            )
        finally:
            executing_server_job.reset(authority)
            stop.set()
            thread.join(timeout=45)
        self.state.put("result:" + job_id, result)
        self.flush_results()
        self.sync.journals()

    def download(
        self, job: dict[str, Any], item: dict[str, Any], folder: Path, *, reuse: bool = False,
    ) -> Path:
        file_id = str(UUID(item["id"]))
        name = Path(item["name"]).name
        if name != item["name"] or name in {"", ".", ".."} or ":" in name or "\\" in name:
            raise WorkspaceError("Небезопасное имя файла задания.")
        target = folder / file_id / name
        if reuse and target.is_file():
            cached = target.read_bytes()
            if (
                len(cached) == item["byteSize"]
                and hashlib.sha256(cached).hexdigest() == item["sha256"]
            ):
                return target
        query = urlencode({"leaseToken": job["leaseToken"], "agentId": self.client.agent_id})
        content = self.client.transfer(
            f"/ai-referent/agent/jobs/{job['id']}/files/{file_id}?{query}"
        )
        if (
            len(content) != item["byteSize"]
            or hashlib.sha256(content).hexdigest() != item["sha256"]
        ):
            raise WorkspaceError("Контрольная сумма файла задания не совпала.")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        return target

    def prepare(
        self,
        job: dict[str, Any],
        *,
        file_loader: Callable[[dict[str, Any], dict[str, Any], Path], Path] | None = None,
        record_signed: Callable[[Path], None] | None = None,
    ) -> dict[str, Any]:
        from src.outgoing.service import OutgoingReviewDecision

        folder = self.root / str(UUID(job["letterId"])) / str(UUID(job["id"]))
        files = job["files"]
        primary = next((item for item in reversed(files) if item["role"] == "primary"), None)
        accepted = {".docx", ".pdf"} if job["kind"] == "reprepare" else {".docx"}
        if primary is None or Path(primary["name"]).suffix.lower() not in accepted:
            raise WorkspaceError("Для подготовки подписанного PDF требуется основной DOCX.")
        load = file_loader or self.download
        draft = load(job, primary, folder)
        extra = [str(load(job, item, folder)) for item in files if item["role"] == "additional"]
        organization, address, route = (
            job["recipientOrganization"],
            job["recipientAddress"],
            job["route"],
        )
        if not job.get("mailing"):
            entry = self.service._resolve_destination_entry(address or organization)
            if entry.route != route:
                raise WorkspaceError(
                    "Канал получателя в адресной книге отличается от согласованного. "
                    "Верните письмо на доработку."
                )
            organization, address = entry.organization, entry.primary_address
        # A crash between insertion and local receipt can be recovered by the embedded ID.
        existing = None
        for raw in self.service.database.list_outgoing_letters():
            row = dict(raw)
            metadata = json.loads(row.get("dry_run_json") or "{}")
            if (
                row["outgoing_number"] == job["outgoingNumber"]
                and str(row["year_suffix"]) == job["yearSuffix"]
            ):
                if metadata.get("workspace_letter_id") != job["letterId"]:
                    raise WorkspaceError(
                        "Номер уже занят другим письмом в Exat. Отправка остановлена."
                    )
                if existing is not None:
                    raise DeliveryEvidenceConflict(
                        "Локальный журнал содержит дубли письма. Нужна ручная сверка."
                    )
                existing = row
        metadata = json.dumps(
            {
                "workspace_letter_id": job["letterId"],
                "workspace_prepare_job": job["id"],
                "workspace_mailing": bool(job.get("mailing")),
            }
        )
        values = {
            "outgoing_number": job["outgoingNumber"],
            "year_suffix": job["yearSuffix"],
            "subject": job["subject"],
            "sender_telegram_id": job["senderTelegramId"] or "",
            "sender_name": job["senderName"],
            "reviewer_telegram_id": job["reviewerTelegramId"] or "",
            "reviewer_name": job["reviewerName"],
            "destination_organization": organization,
            "destination_address": address,
            "destination_route": route,
            "draft_file_path": str(draft),
            "attachment_paths_json": json.dumps(extra),
            "status": "waiting_review",
            "review_status": "waiting_review",
            "dry_run_json": metadata,
        }
        if existing:
            local_id = int(existing["id"])
            if existing["status"] in {"exat_sent", "webmail_sent", "edo_sent"}:
                raise DeliveryEvidenceConflict(
                    "Exat уже считает письмо отправленным. Нужна ручная сверка."
                )
            with self.service.database.connect() as connection:
                columns = ", ".join(f"{key} = ?" for key in values)
                connection.execute(
                    f"UPDATE outgoing_letters SET {columns}, signed_file_path = NULL WHERE id = ?",
                    (*values.values(), local_id),
                )
        else:
            local_id = self.service.database.insert_outgoing_letter(values)
        self.state.put("letter:" + job["letterId"], local_id)
        if draft.suffix.lower() == ".pdf":
            if not draft.read_bytes().startswith(b"%PDF-"):
                raise WorkspaceError("Замена не является PDF. Отправка остановлена.")
            self.service.database.update_outgoing_letter(
                local_id,
                signed_file_path=str(draft),
                status="approved",
                review_status="approved",
            )
            result = self.service.database.get_outgoing_letter(local_id)
        else:
            result = self.service.handle_review(
                OutgoingReviewDecision(local_id, "approve"), defer_send=True
            )
        signed = Path(result["signed_file_path"])
        if record_signed is None:
            self.sync.upload(
                "outgoing",
                job["letterId"],
                signed,
                f"signed/{job['id']}.pdf",
                jobId=job["id"],
                leaseToken=job["leaseToken"],
            )
        else:
            record_signed(signed)
        if not job.get("requiresFinalCheck") and not job.get("mailing"):
            self.prepared_handles[local_id] = self._prepare_compose(local_id)
        receipt = self.receipt(
            job,
            "prepared",
            "Подписанный PDF подготовлен. Отправка не выполнялась.",
        )
        receipt["autoSend"] = (
            not job.get("mailing")
            and job["kind"] == "prepare"
            and bool(
                (self.service.outgoing_settings.get("exat_send", {}) or {}).get(
                    "allow_real_send", False
                )
            )
        )
        return receipt

    def dispatch(self, job: dict[str, Any]) -> dict[str, Any]:
        local_id = self.state.get("letter:" + job["letterId"])
        row = self.service.database.get_outgoing_letter(local_id) if local_id is not None else None
        if row is None or not job.get("signedFile"):
            raise WorkspaceError("Нет локального пакета подтверждённого письма.")
        if row["status"] in {"exat_sent", "webmail_sent", "edo_sent"}:
            raise DeliveryEvidenceConflict(
                "Локальный журнал уже подтверждает отправку. Повтор заблокирован."
            )
        signed = Path(str(row["signed_file_path"] or ""))
        if (
            not signed.is_file()
            or hashlib.sha256(signed.read_bytes()).hexdigest() != job["signedFile"]["sha256"]
        ):
            raise WorkspaceError("Итоговый PDF изменился. Отправка заблокирована.")
        if job.get("mailing"):
            return {
                **self.receipt(
                    job, "ready", "Подтверждённый пакет рассылки готов к постановке в очередь."
                ),
                "autoSend": bool(
                    (self.service.outgoing_settings.get("exat_send", {}) or {}).get(
                        "allow_real_send", False,
                    )
                ),
            }
        self.prepared_handles[local_id] = self._prepare_compose(local_id)
        return {
            **self.receipt(job, "ready", "Подтверждённый PDF передан в окно отправки."),
            "autoSend": bool(
                (self.service.outgoing_settings.get("exat_send", {}) or {}).get(
                    "allow_real_send", False
                )
            ),
        }

    def sign_only(
        self, job: dict[str, Any], *,
        file_loader: Callable[[dict[str, Any], dict[str, Any], Path], Path] | None = None,
        record_signed_pages: Callable[[list[Path]], None] | None = None,
    ) -> dict[str, Any]:
        from .sign_only import sign_document_pages

        folder = self.root / "sign-only" / str(UUID(job["letterId"])) / str(UUID(job["id"]))
        primary = next(
            (item for item in reversed(job["files"]) if item["role"] == "primary"), None
        )
        if primary is None or Path(primary["name"]).suffix.lower() != ".docx":
            raise WorkspaceError("Для подписи нужен основной DOCX.")
        draft = (file_loader or self.download)(job, primary, folder)
        pages = sign_document_pages(
            self.service.facsimile, draft, folder / "signed", str(job["reviewerName"])
        )
        if record_signed_pages is None:
            for page in pages:
                self.sync.upload(
                    "outgoing", job["letterId"], page,
                    f"signed/{job['id']}/{page.name}",
                    jobId=job["id"], leaseToken=job["leaseToken"],
                )
        else:
            record_signed_pages(pages)
        return {
            **self.receipt(
                job, "prepared",
                f"Подписано {len(pages)} отдельных PDF; отправка не выполнялась.",
            ),
            "signedPages": len(pages),
        }

    def send_recipient(self, job: dict[str, Any], lost: threading.Event) -> dict[str, Any]:
        """Use one local package and an explicit, independently fenced destination."""
        address = job["recipientAddress"]
        return self._send_mailing(job, lost, address, (address.casefold(),))

    def send_group(self, job: dict[str, Any], lost: threading.Event) -> dict[str, Any]:
        try:
            recipients = job["recipients"]
            address_field = ";".join(item["address"].strip() for item in recipients)
            addresses = grouped_addresses(address_field)
            ids = {UUID(item["id"]) for item in recipients}
            if len(ids) != len(recipients) or len(addresses) != len(recipients):
                raise ValueError("Inconsistent recipient group")
            is_exat = job["route"] == "exat"
            if any(address.endswith("@exat.uz") != is_exat for address in addresses):
                raise ValueError("Wrong channel for recipient group")
        except (AttributeError, KeyError, ValueError, TypeError, WorkspaceError):
            return self.receipt(job, "failed", "Недействительный список получателей рассылки.")
        return self._send_mailing(job, lost, address_field, addresses)

    def _send_mailing(
        self,
        job: dict[str, Any],
        lost: threading.Event,
        address: str,
        addresses: tuple[str, ...],
    ) -> dict[str, Any]:
        local_id = self.state.get("letter:" + job["letterId"])
        row = self.service.database.get_outgoing_letter(local_id) if local_id is not None else None
        if row is None or not job.get("signedFile"):
            return self.receipt(job, "failed", "Подтверждённый локальный пакет не найден.")
        if job["route"] not in {"exat", "webmail"}:
            return self.receipt(job, "failed", "Канал получателя рассылки не поддерживается.")
        if isinstance(self.state.get("send-attempt:" + job["id"]), dict):
            raise DeliveryEvidenceConflict("Новое нажатие запрещено: уже начата попытка рассылки.")
        evidence_key = f"mailing-sent:{job['letterId']}:"
        if row["status"] in {"exat_sent", "webmail_sent", "edo_sent"}:
            # Recover a complete confirmed To field before reusing its local journal row.
            previous = str(row["destination_address"]).casefold()
            try:
                sent = grouped_addresses(previous) if ";" in previous else (previous,)
                if len(sent) > 1:
                    metadata = json.loads(dict(row).get("dry_run_json") or "{}")
                    manual = metadata.get("manual_send_result") or {}
                    transport = metadata.get("exat_local_transport") or {}
                    confirmed = (
                        (row["status"] == "exat_sent" and transport.get("confirmed") is True)
                        or (
                            row["status"] == "webmail_sent"
                            and manual.get("status") == "webmail_sent"
                        )
                    )
                    if not confirmed:
                        raise ValueError("Grouped delivery proof missing")
            except (AttributeError, ValueError, TypeError, WorkspaceError) as error:
                raise DeliveryEvidenceConflict(
                    "Проверьте получателей в журнале отправки."
                ) from error
            self.state.put_many({evidence_key + item: True for item in sent})
        recipient_evidence = {evidence_key + item: True for item in addresses}
        if any(self.state.get(key) for key in recipient_evidence):
            raise DeliveryEvidenceConflict("Журнал показывает отправку одному из этих адресатов.")
        folder = self.root / str(UUID(job["letterId"])) / str(UUID(job["signedFile"]["id"]))
        click_started = False

        try:
            files = [
                (self.download(job, item, folder, reuse=True), item["sha256"])
                for item in job["files"]
                if item["role"] == "additional"
            ]
            attachment_paths = [str(path) for path, _ in files]
            signed_path = Path(row["signed_file_path"] or "")
            if row["destination_route"] == "webmail":
                if prepared_open(self.service, row, None):
                    close_prepared(self.service, row, None)
            elif row["status"] != "approved":
                handle = compose_identity(self.service, row)
                if handle is not None or row["status"] == "exat_compose_prepared":
                    close_prepared(self.service, row, handle)
            self.prepared_handles.pop(local_id, None)
            # The legacy update helper intentionally excludes destination columns.
            with self.service.database.connect() as connection:
                connection.execute(
                    """
                    UPDATE outgoing_letters
                    SET destination_organization = ?, destination_address = ?,
                        destination_route = ?, attachment_paths_json = ?,
                        status = 'approved', sent_at = NULL
                    WHERE id = ?
                    """,
                    (
                        job["recipientOrganization"],
                        address,
                        job["route"],
                        json.dumps(attachment_paths),
                        local_id,
                    ),
                )
            approved = dict(files)
            approved[signed_path] = job["signedFile"]["sha256"]
            staging = (
                mailing_exat_attachments(
                    self.service.exat_compose,
                    approved,
                )
                if job["route"] == "exat"
                else nullcontext()
            )
            with staging as verify_staged:

                def verify_packet(confirm_lease: Callable[[], None]) -> None:
                    nonlocal click_started
                    current = self.service.database.get_outgoing_letter(local_id)
                    if (
                        not current
                        or current["destination_address"] != address
                        or current["destination_route"] != job["route"]
                    ):
                        raise WorkspaceError("Адрес или канал изменился перед отправкой.")
                    if (
                        current["signed_file_path"] != str(signed_path)
                        or json.loads(current["attachment_paths_json"] or "[]") != attachment_paths
                        or any(
                            hashlib.sha256(path.read_bytes()).hexdigest() != digest
                            for path, digest in files
                        )
                    ):
                        raise WorkspaceError("Пакет рассылки изменился. Отправка остановлена.")
                    if verify_staged is not None:
                        verify_staged()
                    confirm_lease()
                    if lost.is_set():
                        raise WorkspaceError("Право отправки больше не подтверждено.")
                    click_started = True

                result = self.send(job, lost, before_click=verify_packet)
            if not click_started or result.get("outcome") != "sent":
                raise DeliveryEvidenceConflict("Журнал изменился без подтверждённого задания.")
            self.state.put_many({**recipient_evidence, f"result:{job['id']}": result})
            return result
        except DeliveryEvidenceConflict:
            raise
        except Exception as error:
            if not isinstance(error, WorkspaceError):
                with suppress(Exception):
                    self.state.put("job-error:" + job["id"], {
                        "kind": job["kind"], "letterId": job["letterId"],
                        "error_type": type(error).__name__, "detail": str(error)[:2000],
                        "traceback": traceback.format_exc()[-10000:],
                        "recorded_at": datetime.now(UTC).isoformat(),
                        "click_started": click_started,
                    })
            detail = (
                str(error)
                if isinstance(error, WorkspaceError)
                else f"{type(error).__name__}: ошибка отправки на ПК референта."
            )
            return self.receipt(job, "unknown" if click_started else "failed", detail)

    def send(
        self,
        job: dict[str, Any],
        lost: threading.Event,
        *,
        offline_fence: Callable[[], None] | None = None,
        before_click: Callable[[Callable[[], None]], None] | None = None,
    ) -> dict[str, Any]:
        local_id = self.state.get("letter:" + job["letterId"])
        if local_id is None:
            raise WorkspaceError(
                "Локальный пакет подготовки отсутствует. Автоматическая отправка запрещена."
            )
        row = self.service.database.get_outgoing_letter(local_id)
        if row is None:
            raise WorkspaceError("Локальная запись письма отсутствует.")
        if (
            before_click is None
            and offline_fence is None
            and row["destination_route"] == "exat"
            and self._check_exat_transport(local_id)
        ):
            return self.receipt(
                job,
                "sent",
                "Отправка подтверждена собственным журналом E-XAT; новый клик не выполнялся.",
            )
        if row["status"] in {"exat_sent", "webmail_sent"}:
            if before_click is not None:
                raise DeliveryEvidenceConflict("Локальная запись уже отмечена отправленной.")
            if offline_fence is not None:
                # A prior online job may have clicked Send just as connectivity
                # failed. Fence this new command, but never infer that the old
                # local receipt belongs to this autonomous operation.
                offline_fence()
                raise WorkspaceError(
                    "Локальный журнал уже считает письмо отправленным. "
                    "Сверьте E-XAT/Webmail вручную; повторный клик заблокирован."
                )
            metadata = json.loads(row["dry_run_json"] or "{}")
            attempt = metadata.get("manual_send_result") or {}
            if (
                row["destination_route"] == "exat"
                and attempt.get("send_button_clicked")
                and attempt.get("send_confirmed") is not True
                and not (metadata.get("exat_sent_verification") or {}).get("confirmed")
                and not (metadata.get("exat_local_transport") or {}).get("confirmed")
                and (metadata.get("workspace_delivery_confirmation") or {}).get("source")
                != "letter.confirm_sent"
            ):
                raise WorkspaceError(
                    "E-XAT не подтвердил прежний локальный статус отправки. "
                    "Сверьте статус перед повторной отправкой."
                )
            return self.receipt(
                job, "sent", f"Подтверждено журналом Exat: {row['status']}, запись {local_id}"
            )
        if not job.get("signedFile"):
            raise WorkspaceError("Согласованный PDF отсутствует на сервере.")
        signed = Path(str(row["signed_file_path"] or ""))
        if (
            not signed.is_file()
            or hashlib.sha256(signed.read_bytes()).hexdigest() != job["signedFile"]["sha256"]
        ):
            raise WorkspaceError(
                "Локальный PDF отличается от согласованного. Отправка заблокирована."
            )
        if lost.is_set():
            raise WorkspaceError("Потеряна связь перед отправкой.")
        if isinstance(self.state.get("send-attempt:" + job["id"]), dict):
            if before_click is None and row["destination_route"] == "exat":
                verification = self.service.verify_prepared_exat_send(
                    local_id,
                    actor="workspace_replayed_send_verification",
                    max_rows=20,
                    gui_lock_timeout_seconds=5,
                )
                if verification.get("status") in {"sent_confirmed", "already_sent"}:
                    return self.receipt(
                        job, "sent", "Отправка подтверждена сверкой; повторный клик не выполнялся."
                    )
            raise WorkspaceError(
                "Эта команда уже дошла до попытки отправки. Повторный клик запрещён; нужна сверка."
            )
        # Check ownership immediately before the irreversible external operation.
        if offline_fence is None:
            self.client.request(
                f"/ai-referent/agent/jobs/{job['id']}/heartbeat",
                {
                    "agentId": self.client.agent_id,
                    "leaseToken": job["leaseToken"],
                },
                method="POST",
            )
        is_open = prepared_open(self.service, row, self.prepared_handles.get(local_id))
        if before_click is not None:
            self.prepared_handles[local_id] = self._prepare_compose(local_id)
        elif (
            offline_fence is None
            and row["destination_route"] == "exat"
            and (
                row["status"] == "send_failed"
                or (not is_open and not self._parked_compose_matches(row))
            )
            and self._confirmed_not_sent_retry(job, row)
        ):
            handle = compose_identity(self.service, row)
            if handle is not None:
                close_prepared(self.service, row, handle)
            self.prepared_handles.pop(local_id, None)
            self.prepared_handles[local_id] = self._prepare_compose(local_id, verify_parked=True)
        elif not is_open:
            if row["destination_route"] == "exat" and not self._parked_compose_matches(row):
                verification = self.service.verify_prepared_exat_send(
                    local_id,
                    actor="workspace_missing_compose_verification",
                    max_rows=20,
                    gui_lock_timeout_seconds=5,
                )
                if verification.get("status") in {"sent_confirmed", "already_sent"}:
                    self.prepared_handles.pop(local_id, None)
                    return self.receipt(
                        job,
                        "sent",
                        "Отправка подтверждена в папке E-XAT «Отправленные». "
                        "Повторного нажатия не было.",
                    )
                raise WorkspaceError(
                    "Подготовленное окно исчезло. Отправка не подтверждена. "
                    "Автоматическая повторная подготовка запрещена."
                )
            self.prepared_handles[local_id] = self._prepare_compose(
                local_id,
                verify_parked=row["destination_route"] == "exat",
            )
        current = self.service.database.get_outgoing_letter(local_id)
        if current["status"] in {"exat_compose_prepared", "webmail_dry_run_prepared"}:
            if lost.is_set():
                raise WorkspaceError("Связь потеряна перед подтверждением отправки.")
            if offline_fence is None:
                self.client.request(
                    f"/ai-referent/agent/jobs/{job['id']}/heartbeat",
                    {
                        "agentId": self.client.agent_id,
                        "leaseToken": job["leaseToken"],
                    },
                    method="POST",
                )

            def confirm_lease() -> None:
                if (
                    lost.is_set()
                    or hashlib.sha256(signed.read_bytes()).hexdigest()
                    != job["signedFile"]["sha256"]
                ):
                    raise WorkspaceError("Связь или подписанный файл изменились перед отправкой.")
                if offline_fence is None:
                    self.client.request(
                        f"/ai-referent/agent/jobs/{job['id']}/heartbeat",
                        {"agentId": self.client.agent_id, "leaseToken": job["leaseToken"]},
                        method="POST",
                    )
                else:
                    offline_fence()

            def fence() -> None:
                if before_click is None:
                    confirm_lease()
                else:
                    before_click(confirm_lease)
                if not self.state.claim(
                    "send-attempt:" + job["id"],
                    {
                        "letterId": job["letterId"],
                        "signedSha256": job["signedFile"]["sha256"],
                    },
                ):
                    raise WorkspaceError(
                        "Эта команда уже дошла до попытки отправки. "
                        "Сверьте статус перед повторным нажатием."
                    )

            send_options = {"single_attempt": True} if before_click is not None else {}
            if job.get("kind") == "send_group":
                send_options["grouped"] = True
            with guarded_send(
                self.service, row, self.prepared_handles.get(local_id), fence, **send_options
            ):
                try:
                    self.service.confirm_manual_send(local_id)
                except RuntimeError as error:
                    if (
                        row["destination_route"] != "exat"
                        or offline_fence is not None
                        or before_click is not None
                    ):
                        raise
                    # Read-only Sent inspection, never another send click or forced restart.
                    verification = self.service.verify_prepared_exat_send(
                        local_id,
                        actor="workspace_send_verification",
                        max_rows=20,
                        gui_lock_timeout_seconds=5,
                    )
                    if verification.get("status") not in {"sent_confirmed", "already_sent"}:
                        if verification.get("verification", {}).get("pending_in_outbox"):
                            raise WorkspaceError(
                                "Письмо осталось в папке E-XAT «Исходящие». "
                                "Создание нового письма и повторное нажатие заблокированы "
                                "до подтверждения сервера."
                            ) from error
                        raise WorkspaceError(
                            "E-XAT не подтвердил отправку. Повторный клик запрещён. "
                            "Проверьте Отправленные; при Ошибке сервера перезапустите "
                            "E-XAT после сверки и подтвердите результат в Telegram."
                        ) from error
        current = self.service.database.get_outgoing_letter(local_id)
        if current["status"] not in {"exat_sent", "webmail_sent"}:
            raise WorkspaceError("Exat не подтвердил отправку. Проверьте открытое окно и журнал.")
        return self.receipt(
            job, "sent", f"Подтверждено Exat: {current['status']}, запись {local_id}"
        )

    def finish_local(self, job: dict[str, Any]) -> dict[str, Any]:
        local_id = self.state.get("letter:" + job["letterId"])
        row = self.service.database.get_outgoing_letter(local_id) if local_id is not None else None
        if job["kind"] == "delete" and row is None:
            # Reconcile the durable local registry after a state-file restore. Never
            # report deletion merely because an in-memory/state mapping is missing.
            matches = [
                item
                for item in self.service.database.list_outgoing_letters()
                if json.loads(dict(item).get("dry_run_json") or "{}").get("workspace_letter_id")
                == job["letterId"]
            ]
            if len(matches) > 1:
                raise WorkspaceError("Найдены дубли локального письма. Нужна сверка референта.")
            if matches:
                row = matches[0]
                local_id = row["id"]
            else:
                # A queued prepare can be withdrawn before a local row exists.
                self.state.put("deleted-local:" + job["letterId"], {"localId": None})
        if job["kind"] == "record_sent":
            if row is None:
                raise WorkspaceError("Локальный журнал письма отсутствует. Нужна ручная сверка.")
            if row["status"] not in {"exat_sent", "webmail_sent"}:
                # Explicit human attestation; do not click Send or reuse the number.
                self.service.database.update_outgoing_letter(
                    local_id,
                    status="webmail_sent" if row["destination_route"] == "webmail" else "exat_sent",
                    review_status="approved",
                    sent_at=datetime.now(UTC).isoformat(),
                )
                self.service.database.write_outgoing_event(
                    local_id,
                    "workspace_manual_sent",
                    "Workspace operator confirmed manual delivery.",
                )
                self.service._clear_manual_send_hold(local_id)
                self.service._rewrite_journal()
            return self.receipt(
                job, "sent", "Ручная отправка подтверждена референтом; робот не нажимал Отправить."
            )
        if row is not None:
            delivered = row["status"] in {"exat_sent", "webmail_sent", "edo_sent"}
            if delivered and job["kind"] != "delete":
                raise WorkspaceError(
                    "Локальный журнал уже содержит отправку. Отмена заблокирована."
                )
            if not delivered:
                close_prepared(self.service, row, self.prepared_handles.get(local_id))
            if job["kind"] == "delete":
                self.service.database.delete_outgoing_letter(local_id)
                self.state.put("deleted-local:" + job["letterId"], {"localId": local_id})
                self.service._clear_manual_send_hold(local_id)
                self.service._rewrite_journal()
                self.state.remove("letter:" + job["letterId"])
                return self.receipt(
                    job, "deleted", "Локальная запись удалена. Номер повторно не используется."
                )
            self.service.database.update_outgoing_letter(
                local_id,
                status="cancelled" if job["kind"] == "cancel" else "operator_revision",
                review_status="cancelled" if job["kind"] == "cancel" else "operator_revision",
            )
            self.service._rewrite_journal()
        return self.receipt(
            job,
            "deleted"
            if job["kind"] == "delete"
            else "cancelled"
            if job["kind"] == "cancel"
            else "revision_needed",
            "Подготовленное окно закрыто. Запись исключена из очереди отправки.",
        )
