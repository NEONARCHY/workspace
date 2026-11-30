"""One physical Exat executor. Only explicit server jobs can sign or send."""

from __future__ import annotations

import hashlib
import json
import threading
from collections.abc import Callable
from contextlib import nullcontext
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
        self.flush_results()
        job = self.client.request(
            "/ai-referent/agent/jobs/claim?" + urlencode({
                "agentId": self.client.agent_id, "mailingVersion": 1,
            }),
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
            result = self.receipt(
                job,
                "unknown" if (
                    job["kind"] in {"send", "record_sent"}
                    or isinstance(error, DeliveryEvidenceConflict)
                ) else "failed",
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
        self, job: dict[str, Any], *,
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
        extra = [
            str(load(job, item, folder)) for item in files if item["role"] == "additional"
        ]
        organization, address, route = (
            job["recipientOrganization"], job["recipientAddress"], job["route"]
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
            {"workspace_letter_id": job["letterId"], "workspace_prepare_job": job["id"]}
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
                job["letterId"], signed, f"signed/{job['id']}.pdf",
                jobId=job["id"], leaseToken=job["leaseToken"],
            )
        else:
            record_signed(signed)
        if not job.get("requiresFinalCheck") and not job.get("mailing"):
            self.prepared_handles[local_id] = prepare_compose(self.service, local_id)
        receipt = self.receipt(
            job,
            "prepared",
            "Подписанный PDF подготовлен. Отправка не выполнялась.",
        )
        receipt["autoSend"] = not job.get("mailing") and job["kind"] == "prepare" and bool(
            (self.service.outgoing_settings.get("exat_send", {}) or {}).get(
                "allow_real_send", False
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
        self.prepared_handles[local_id] = prepare_compose(self.service, local_id)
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
        local_id = self.state.get("letter:" + job["letterId"])
        row = self.service.database.get_outgoing_letter(local_id) if local_id is not None else None
        if row is None or not job.get("signedFile"):
            return self.receipt(job, "failed", "Подтверждённый локальный пакет не найден.")
        if job["route"] not in {"exat", "webmail"}:
            return self.receipt(job, "failed", "Канал получателя рассылки не поддерживается.")
        evidence_key = f"mailing-sent:{job['letterId']}:"
        if row["status"] in {"exat_sent", "webmail_sent", "edo_sent"}:
            # Keep the evidence when the shared local row moves to the next recipient.
            self.state.put(evidence_key + str(row["destination_address"]).casefold(), True)
        recipient_evidence = evidence_key + job["recipientAddress"].casefold()
        if self.state.get(recipient_evidence):
            raise DeliveryEvidenceConflict("Журнал показывает отправку этому адресату.")
        folder = self.root / str(UUID(job["letterId"])) / str(UUID(job["signedFile"]["id"]))
        click_started = False

        try:
            files = [
                (self.download(job, item, folder, reuse=True), item["sha256"])
                for item in job["files"] if item["role"] == "additional"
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
                        job["recipientOrganization"], job["recipientAddress"], job["route"],
                        json.dumps(attachment_paths), local_id,
                    ),
                )
            approved = dict(files)
            approved[signed_path] = job["signedFile"]["sha256"]
            staging = (
                mailing_exat_attachments(
                    self.service.exat_compose, approved,
                ) if job["route"] == "exat" else nullcontext()
            )
            with staging as verify_staged:
                def verify_packet(confirm_lease: Callable[[], None]) -> None:
                    nonlocal click_started
                    current = self.service.database.get_outgoing_letter(local_id)
                    if (
                        not current
                        or current["destination_address"] != job["recipientAddress"]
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
            if not click_started:
                raise DeliveryEvidenceConflict("Журнал изменился без подтверждённого задания.")
            self.state.put(recipient_evidence, True)
            return result
        except DeliveryEvidenceConflict:
            raise
        except Exception as error:
            detail = (
                str(error) if isinstance(error, WorkspaceError)
                else f"{type(error).__name__}: ошибка отправки на ПК референта."
            )
            return self.receipt(job, "unknown" if click_started else "failed", detail)

    def send(
        self, job: dict[str, Any], lost: threading.Event, *,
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
        if row["status"] in {"exat_sent", "webmail_sent"}:
            if offline_fence is not None:
                # A prior online job may have clicked Send just as connectivity
                # failed. Fence this new command, but never infer that the old
                # local receipt belongs to this autonomous operation.
                offline_fence()
                raise WorkspaceError(
                    "Локальный журнал уже считает письмо отправленным. "
                    "Сверьте E-XAT/Webmail вручную; повторный клик заблокирован."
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
        if before_click is not None or not prepared_open(
            self.service, row, self.prepared_handles.get(local_id)
        ):
            self.prepared_handles[local_id] = prepare_compose(self.service, local_id)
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
                    return
                before_click(confirm_lease)

            send_options = {"single_attempt": True} if before_click is not None else {}
            with guarded_send(
                self.service, row, self.prepared_handles.get(local_id), fence, **send_options
            ):
                self.service.confirm_manual_send(local_id)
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
