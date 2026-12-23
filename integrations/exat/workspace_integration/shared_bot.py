# ruff: noqa: RUF001
"""Telegram is a client of the shared API, never a second decision database (Russian UI)."""

from __future__ import annotations

import hashlib
import json
import mimetypes
import re
import tempfile
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from threading import RLock
from typing import Any
from urllib.parse import parse_qs, urlencode, urlsplit
from uuid import NAMESPACE_URL, UUID, uuid5

from .button_labels import button_label
from .client import WorkspaceClient, WorkspaceError, connection_path, connection_settings
from .offline_coordinator import OfflineCoordinator
from .offline_journal import OfflineJournal
from .offline_prefetch import OfflineSnapshotSeeder
from .offline_prepare import OfflinePreparationWorker
from .offline_workflow import OfflineWorkflow
from .state import State, single_instance
from .wizard import LetterWizard
from .worker import DeliveryWorker

_AUTHORITY_REFRESH_SECONDS = 3

ACTIONS = {
    "s": ("submit", "На согласование"),
    "a": ("approve", "Согласовать"),
    "r": ("return_for_revision", "Вернуть на доработку"),
    "c": ("cancel", "Отменить письмо"),
    "p": ("queue_delivery", "Подготовить PDF"),
    "t": ("retry_delivery", "Повторить подготовку"),
    "l": ("release_delivery", "Отправить"),
    "d": ("send", "Отправить"),
    "y": ("confirm_sent", "Подтвердить: доставлено"),
    "n": ("confirm_not_sent", "Подтвердить: не доставлено"),
    "m": ("remind", "Напомнить согласующему"),
    "w": ("replace_document", "Заменить письмо"),
    "j": ("mark_sent", "Отправлено вручную"),
    "k": ("prepare_replacement", "Применить замену без согласования"),
}
STATUSES = {
    "draft": "Черновик",
    "pending_review": "На согласовании",
    "needs_revision": "На доработке",
    "approved": "Согласовано",
    "queued": "В очереди робота",
    "sending": "Робот выполняет задание",
    "awaiting_final_send": "Подписанный PDF ожидает отправки автором",
    "referent_review_pending": "Готово к отправке референтом",
    "delivery_unknown": "Результат доставки требует проверки",
    "sent": "Отправлено",
    "failed": "Ошибка подготовки",
    "cancelled": "Отменено",
    "signed": "Подписано · без отправки",
    "operator_revision": "Администратор заменяет файл",
}
CATEGORIES = {
    "": "Все",
    "ministries": "Министерства",
    "agencies": "Агентства",
    "committees": "Комитеты",
    "international": "Международные",
    "other": "Другие",
}
MENU = {
    "отправить письмо": "new",
    "xat yuborish": "new",
    "новое письмо": "new",
    "только подпись": "sign",
    "подписать без отправки": "sign",
    "история": "history",
    "tarix": "history",
    "архив": "archive",
    "arxiv": "archive",
    "отмена": "cancel",
    "bekor qilish": "cancel",
    "главное меню": "start",
    "согласование": "pending",
    "поиск": "history",
    "qidirish": "history",
    "открыть очередь": "pending",
    "navbatni ochish": "pending",
    "ошибки": "pending",
    "xatolar": "pending",
    "входящие на проверку": "legacy",
    "tekshiruvdagi kiruvchi": "legacy",
    "сменить язык": "legacy",
    "tilni almashtirish": "legacy",
}
EMAIL = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._%+\-]*@[A-Za-z0-9][A-Za-z0-9.\-]*\.[A-Za-z]{2,}")


def menu_action(text: str) -> str | None:
    normalized = text.strip().casefold()
    for label, action in MENU.items():
        if normalized == label or normalized.endswith(" " + label):
            return action
    return None


def enabled() -> bool:
    return connection_settings().get("shared_workflow", "false").lower() == "true"


def button(text: str, data: str) -> dict[str, str]:
    return {"text": button_label(text, data), "callback_data": data}


class DocumentDeliveryHold(WorkspaceError):
    """A prior upload may have succeeded; automatic re-upload is forbidden."""


def document_delivery_key(
    actor: str,
    letter: dict[str, Any],
    entry: dict[str, Any],
    digest: str,
    *,
    request_key: str = "",
) -> str:
    identity = [
        str(actor),
        letter["id"],
        letter["status"],
        entry["id"],
        entry["source"],
        digest,
        request_key,
    ]
    return "document-delivery:" + hashlib.sha256(json.dumps(identity).encode("utf-8")).hexdigest()


class SharedBot:
    def __init__(
        self,
        telegram: Any,
        api: WorkspaceClient,
        state: State,
        offline: OfflineJournal | None = None,
        *,
        status_log: Any = None,
        operator_ids: list[str] | None = None,
    ):
        self.telegram, self.api, self.state = telegram, api, state
        self.offline = offline
        self.offline_workflow = OfflineWorkflow(offline) if offline is not None else None
        self.offline_read = False
        self.wizard = LetterWizard(self)
        self.status_log = status_log
        self.operator_ids = tuple(dict.fromkeys(operator_ids or []))

    def _delivery_log(self, event: str, **fields: Any) -> None:
        if self.status_log is not None:
            self.status_log(event, **fields)

    def offline_active(self) -> bool:
        state = self.offline.authority_state() if self.offline is not None else None
        return state is not None and state["phase"] == "offline"

    def _offline_request(
        self, actor: str, path: str, payload: dict[str, Any] | None, method: str
    ) -> dict[str, Any]:
        workflow = self.offline_workflow
        if workflow is None:
            raise WorkspaceError("Автономный журнал недоступен.", 503)
        parsed = urlsplit(path)
        resource = parsed.path
        if method == "GET" and resource in {"/reviewers", "/recipients"}:
            return workflow.cached_resource(actor, path)
        if method == "GET" and resource == "/letters":
            query = parse_qs(parsed.query, strict_parsing=True)
            try:
                return workflow.list_letters(
                    actor,
                    offset=int(query.get("offset", ["0"])[0]),
                    limit=int(query.get("limit", ["10"])[0]),
                    active_only=query.get("activeOnly") == ["true"],
                    sent_only=query.get("sentOnly") == ["true"],
                )
            except ValueError as error:
                raise WorkspaceError("Неверные параметры списка писем.", 422) from error
        if method == "GET" and resource == "/letters/progress":
            query = parse_qs(parsed.query, strict_parsing=True)
            try:
                return workflow.progress_list(
                    actor,
                    offset=int(query.get("offset", ["0"])[0]),
                    limit=int(query.get("limit", ["10"])[0]),
                )
            except ValueError as error:
                raise WorkspaceError("Неверные параметры списка этапов.", 422) from error
        if method == "GET" and resource.startswith("/letters/progress/"):
            return workflow.progress_item(actor, resource.removeprefix("/letters/progress/"))
        if method == "GET" and resource.startswith("/packets/outgoing/"):
            return workflow.packet(actor, resource.removeprefix("/packets/outgoing/"))
        if method == "POST" and resource == "/letters" and payload is not None:
            return workflow.create(actor, payload.get("operationId", ""), payload)
        parts = resource.strip("/").split("/")
        if len(parts) >= 2 and parts[0] == "letters":
            letter_id = parts[1]
            if len(parts) == 2 and method == "GET":
                return workflow.read(actor, letter_id)
            if len(parts) == 2 and method == "PATCH" and payload is not None:
                return workflow.update(actor, letter_id, payload.get("operationId", ""), payload)
            if len(parts) == 2 and method == "DELETE":
                query = parse_qs(parsed.query, strict_parsing=True)
                try:
                    revision = int(query["expectedRevision"][0])
                    operation_id = query["operationId"][0]
                except (KeyError, IndexError, ValueError) as error:
                    raise WorkspaceError("Неверные параметры удаления письма.", 422) from error
                return workflow.delete(actor, letter_id, operation_id, revision)
            if len(parts) == 3 and parts[2] == "actions" and method == "POST":
                if payload is None:
                    raise WorkspaceError("Данные решения отсутствуют.", 422)
                revision = payload.get("expectedRevision")
                if not isinstance(revision, int) or isinstance(revision, bool):
                    raise WorkspaceError("Неверная версия письма.", 422)
                return workflow.act(
                    actor, letter_id, payload.get("operationId", ""),
                    action=payload.get("action", ""),
                    expected_revision=revision,
                    comment=payload.get("comment", ""),
                    comment_audio_id=payload.get("commentAudioId"),
                )
        raise WorkspaceError("Это действие пока недоступно без связи с Workspace.", 503)

    def download_packet_file(
        self, actor: str, kind: str, owner: str, file_id: str, source: str
    ) -> bytes:
        if self.offline_active():
            if (
                self.offline_workflow is None or kind != "outgoing"
                or source not in {"attachment", "packet"}
            ):
                raise WorkspaceError("Файл недоступен в локальной копии.", 503)
            return self.offline_workflow.packet_file(actor, owner, file_id, source)
        return self.api.transfer(
            f"/ai-referent/agent/packets/{kind}/{owner}/files/{file_id}?source={source}",
            telegram_id=actor,
        )

    def upload_attachment(
        self, actor: str, letter_id: str, operation_id: str, *,
        file_name: str, content: bytes, role: str, expected_revision: int,
    ) -> None:
        if self.offline_active():
            if self.offline_workflow is None:
                raise WorkspaceError("Автономный журнал недоступен.", 503)
            self.offline_workflow.attach(
                actor, letter_id, operation_id, file_name=file_name,
                content=content, role=role, expected_revision=expected_revision,
            )
            return
        query = urlencode({
            "fileName": file_name, "role": role, "operationId": operation_id,
            "expectedRevision": expected_revision,
        })
        self.api.transfer(
            f"/ai-referent/agent/letters/{letter_id}/attachment?{query}", content,
            method="PUT", telegram_id=actor,
            content_type=mimetypes.guess_type(file_name)[0] or "application/octet-stream",
        )

    def upload_comment_audio(
        self, actor: str, letter_id: str, operation_id: str, *,
        expected_revision: int, duration_ms: int, content: bytes,
    ) -> str:
        if self.offline_active():
            if self.offline_workflow is None:
                raise WorkspaceError("Автономный журнал недоступен.", 503)
            result = self.offline_workflow.save_comment_audio(
                actor, letter_id,
                str(uuid5(NAMESPACE_URL, "ai-offline-voice:" + operation_id)),
                expected_revision=expected_revision,
                duration_ms=duration_ms, content=content, content_type="audio/ogg",
            )
            return str(result["id"])
        response = self.api.transfer(
            f"/ai-referent/agent/letters/{letter_id}/comment-audio?"
            + urlencode({"expectedRevision": expected_revision, "durationMs": duration_ms}),
            content, method="PUT", telegram_id=actor, content_type="audio/ogg",
        )
        import json

        return str(json.loads(response)["id"])

    def check_offline_documents(self, facsimile: Any) -> bool:
        """Check one durable primary DOCX using the same Office checker as online mode."""
        if not self.offline_active() or self.offline is None or self.offline_workflow is None:
            return False
        from .preflight import check_document

        for operation in self.offline.pending_authorized():
            if (
                operation["kind"] != "letter.attachment"
                or operation["payload"]["role"] != "primary"
            ):
                continue
            actor, letter_id = operation["actor_id"], operation["letter_id"]
            try:
                letter = self.offline_workflow.read(actor, letter_id)
            except WorkspaceError as error:
                if error.status in {403, 404}:
                    continue
                raise
            primary = next(
                (item for item in reversed(letter["attachments"])
                 if item["documentRole"] == "primary"), None,
            )
            if (
                primary is None or primary["sha256"] != operation["blob_sha256"]
                or letter.get("documentCheck") is not None
            ):
                continue
            check_id = str(
                uuid5(NAMESPACE_URL, "ai-offline-check-for:" + operation["operation_id"])
            )
            self.offline_workflow.check_document(
                actor, letter_id, check_id,
                lambda draft, reviewers, kind: check_document(
                    facsimile, draft, reviewers, kind
                ),
            )
            return True
        return False

    def request(
        self, actor: str, path: str, payload: dict[str, Any] | None = None, method: str = "GET"
    ) -> dict[str, Any]:
        if self.offline_active():
            self.offline_read = False
            return self._offline_request(actor, path, payload, method)
        try:
            result = self.api.request(
                "/ai-referent/agent" + path, payload, method=method, telegram_id=actor
            )
        except WorkspaceError as error:
            if (
                method != "GET" or self.offline is None
                or error.status not in {0, 408, 500, 502, 503, 504}
            ):
                raise
            cached = self.offline.snapshot(actor, path)
            if cached is None and path.startswith("/letters/") and path.count("/") == 2:
                letter = self.offline.cached_letter(actor, path.removeprefix("/letters/"))
                if letter is not None:
                    cached = {"payload": letter}
            if cached is None:
                raise WorkspaceError(
                    "Workspace недоступен, а это письмо ещё не сохранено в локальной копии.",
                    retryable=error.retryable,
                ) from error
            self.offline_read = True
            return cached["payload"]
        self.offline_read = False
        if method == "GET" and self.offline is not None:
            self.offline.cache(actor, path, result)
        return result

    def submit_delivery_confirmation(
        self,
        actor: str,
        letter_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Server send attestations are distinct from autonomous external effects."""
        action = payload["action"]
        if action not in {"confirm_sent", "confirm_not_sent"}:
            raise WorkspaceError("Недопустимое подтверждение доставки.", 422)
        letter_id = str(UUID(letter_id))
        if not self.offline_active() or (
            self.offline is not None
            and self.offline.external_effect_for_letter(letter_id) is not None
        ):
            try:
                return self.request(actor, f"/letters/{letter_id}/actions", payload, "POST")
            except WorkspaceError as error:
                if not error.retryable:
                    raise
        if self.offline_workflow is None:
            raise WorkspaceError("Не удалось сохранить подтверждение без локальной копии.", 503)
        self.offline_workflow._actor(actor, "admin")
        letter = self.offline_workflow.read(actor, letter_id)
        if (
            letter.get("status") != "delivery_unknown"
            or letter.get("revision") != payload["expectedRevision"]
            or action not in letter.get("availableActions", [])
        ):
            raise WorkspaceError(
                "Сохранённая карточка изменилась. Обновите письмо после связи.", 409
            )
        key = f"delivery-confirmation:{actor}:{letter_id}:{payload['expectedRevision']}"
        existing = self.state.get(key)
        receipt = self.state.get("accepted:" + key)
        if receipt is not None:
            if receipt["payload"]["action"] != action or receipt["payload"].get(
                "comment"
            ) != payload.get("comment"):
                raise WorkspaceError("Подтверждение этой версии уже записано в Workspace.", 409)
            return receipt["result"]
        if existing and (
            existing["payload"]["action"] != action
            or existing["payload"].get("comment") != payload.get("comment")
        ):
            raise WorkspaceError("Для этой версии уже сохранено другое подтверждение.", 409)
        self.state.claim(key, {"actor": actor, "letterId": letter_id, "payload": payload})
        return {"deferred": True}

    def flush_delivery_confirmations(self) -> None:
        if self.offline_active():
            return
        for key, record in self.state.pending("delivery-confirmation:"):
            if record.get("blocked"):
                continue
            accepted = self.state.get("accepted:" + key)
            if accepted is None:
                try:
                    accepted = self.api.request(
                        f"/ai-referent/agent/letters/{record['letterId']}/actions",
                        record["payload"],
                        method="POST",
                        telegram_id=record["actor"],
                    )
                except WorkspaceError as error:
                    if error.retryable:
                        return
                    self.state.put(key, {**record, "blocked": True, "error": str(error)})
                    self.system(
                        record["actor"],
                        "delivery-confirmation-" + record["letterId"],
                        "Подтверждение не применено: права или версия письма изменились. "
                        "Откройте актуальную карточку и проверьте результат. " + str(error),
                    )
                    continue
                self.state.put(
                    "accepted:" + key, {"payload": record["payload"], "result": accepted}
                )
            self.system(
                record["actor"],
                "delivery-confirmation-" + record["letterId"],
                "Подтверждение доставки записано в Workspace. "
                "Робот не выполнял повторную отправку.",
            )
            self.state.remove(key)

    def say(
        self, actor: str, text: str, rows: list[list[dict[str, str]]] | None = None
    ) -> int | None:
        menu = {
            "keyboard": [
                [{"text": "📤 Новое письмо"}, {"text": "✍️ Только подпись"}],
                [{"text": "📚 История"}, {"text": "📬 Согласование"}],
                [{"text": "🏠 Главное меню"}],
            ],
            "resize_keyboard": True,
            "is_persistent": True,
        }
        result = self.telegram.send_message(
            actor, text, reply_markup={"inline_keyboard": rows} if rows else menu
        )
        if result.get("ok") is False:
            raise WorkspaceError("Telegram не подтвердил доставку сообщения.")
        return result.get("result", {}).get("message_id")

    def clear_system(self, actor: str, scope: str) -> None:
        key = f"system:{actor}:{scope}"
        record = self.state.get(key)
        if not record:
            return
        try:
            result = self.telegram.delete_message(actor, record["id"])
            if result.get("ok") is False:
                raise WorkspaceError("Telegram refused deletion")
        except Exception:
            # Telegram can forbid deletion of old messages. Remove controls instead;
            # server revision checks remain the authority even if this call also fails.
            try:
                result = self.telegram.edit_message_text(
                    actor,
                    record["id"],
                    "Этот этап завершён. Актуальное состояние — в «Согласование».",
                    reply_markup={"inline_keyboard": []},
                )
                if result.get("ok") is False:
                    return
            except Exception:
                return
        self.state.remove(key)

    def system(
        self,
        actor: str,
        scope: str,
        text: str,
        rows: list[list[dict[str, str]]] | None = None,
        *,
        letter_id: str | None = None,
        revision: int | None = None,
        edit_existing: bool = False,
    ) -> None:
        key = f"system:{actor}:{scope}"
        old = self.state.get(key)
        markup = {"inline_keyboard": rows} if rows else None
        if edit_existing and old and old.get("id") and markup:
            if old.get("text") == text and old.get("rows") == rows:
                return
            try:
                result = self.telegram.edit_message_text(
                    actor, old["id"], text, reply_markup=markup
                )
                if result.get("ok") is not False:
                    self.state.put(
                        key,
                        {
                            "id": old["id"], "actor": actor, "letterId": letter_id,
                            "revision": revision, "text": text, "rows": rows,
                        },
                    )
                    return
            except Exception:
                pass
        message_id = self.say(actor, text, rows)
        if old:
            self.clear_system(actor, scope)
            if self.state.get(key):
                self.state.put(f"system:{actor}:obsolete-{old['id']}", old)
                self.state.remove(key)
        if message_id is not None:
            self.state.put(
                key,
                {
                    "id": message_id, "actor": actor, "letterId": letter_id,
                    "revision": revision, "text": text, "rows": rows,
                },
            )

    def clean_obsolete_controls(self) -> None:
        for key, record in self.state.pending("system:"):
            actor = record["actor"]
            scope = key.split(":", 2)[2]
            if scope.startswith("obsolete-"):
                self.clear_system(actor, scope)
                continue
            if not record.get("letterId") or record.get("revision") is None:
                continue
            try:
                letter = self.request(actor, "/letters/" + record["letterId"])
                if letter["revision"] != record["revision"]:
                    self.clear_system(actor, scope)
            except WorkspaceError as error:
                if error.status in {403, 404}:
                    self.clear_system(actor, scope)

    def complete_update(self, update: dict[str, Any]) -> None:
        key = f"pending-update:{update['update_id']}"
        actor = self.state.get(key)
        if actor is not None:
            self.clear_system(str(actor), key)
            self.state.remove(key)

    def accept_send_decision(
        self,
        actor: str,
        letter_id: str,
        revision: int,
        operation: str,
        action: str,
    ) -> None:
        letter_id = str(UUID(letter_id))
        receipt_key = f"send-decision:{actor}:{letter_id}:{action}:{revision}"
        receipt = self.state.get(receipt_key)
        repeated = receipt is not None
        if receipt is None:
            result = self.request(
                actor,
                f"/letters/{letter_id}/actions",
                {"action": action, "expectedRevision": revision, "operationId": operation},
                "POST",
            )
            # Persist acceptance before Telegram rendering. Its failure must not
            # replay a business decision or be reported as a failed send.
            receipt = {
                "actor": actor,
                "letter_id": letter_id,
                "action": action,
                "expected_revision": revision,
                "operation_id": operation,
                "accepted_at": datetime.now(UTC).isoformat(),
            }
            if isinstance(result, dict):
                if isinstance(result.get("status"), str) and result["status"] in STATUSES:
                    receipt["status"] = result["status"]
                if type(result.get("revision")) is int:
                    receipt["server_revision"] = result["revision"]
            self.state.put(receipt_key, receipt)
            self._delivery_log("workspace_send_decision_accepted", **receipt)
        self.clear_system(actor, "confirm-" + letter_id)
        if action == "mark_sent":
            text = (
                "Подтверждение ручной отправки уже принято."
                if repeated
                else "Подтверждение ручной отправки принято."
            ) + "\nРобот обновляет журнал. Повторная отправка выполняться не будет."
        else:
            text = (
                "Решение об отправке уже принято." if repeated else "Отправка в процессе."
            ) + "\nРезультат и подписанный PDF появятся после подтверждения отправки."
        self.system(
            actor,
            "letter-" + letter_id,
            text,
            [[button("Обновить этап", "g:" + UUID(letter_id).hex)]]
            if action in {"send", "mark_sent"}
            else [[button("Открыть актуальное письмо", "o:" + UUID(letter_id).hex)]],
            letter_id=letter_id,
        )

    def show(self, actor: str, letter_id: str) -> None:
        letter = self.request(actor, f"/letters/{UUID(letter_id)}")
        compact = UUID(letter["id"]).hex
        rows = [
            [button(label, f"a:{key}:{compact}:{letter['revision']}")]
            for key, (action, label) in ACTIONS.items()
            if action in letter["availableActions"]
        ]
        rows.append([button("Пакет документов", f"f:o:{compact}:0")])
        if letter.get("canDelete") and not self.offline_active():
            rows.append([button("Удалить письмо из базы", f"z:{compact}:{letter['revision']}")])
        if letter.get("canReplaceDocument"):
            rows.append([button("Загрузить новый DOCX или PDF", f"e:{compact}")])
        if letter["canEdit"]:
            rows.append([button("📝 Изменить реквизиты", f"w:resume:{compact}")])
            rows.append([button("Исправить письмо", f"w:edit:{compact}")])
            if letter.get("workflowKind") != "sign_only":
                rows.append([button("Добавить вложение", f"x:{compact}")])
        if self.offline_read:
            rows = []
        latest = next(
            (event["comment"] for event in letter.get("events", []) if event.get("comment")), ""
        )
        number = letter.get("displayNumber") or (
            "На подпись" if letter.get("workflowKind") == "sign_only" else "Без номера"
        )
        destination = (
            "Без отправки адресату\n"
            if letter.get("workflowKind") == "sign_only"
            else (
                f"Кому: {letter['recipientOrganization']}\n"
                f"Адрес: {letter.get('recipientAddress') or 'Не указан'}\n"
            )
        )
        route_names = list(
            dict.fromkeys(
                [
                    event["actorName"]
                    for event in sorted(
                        letter.get("events", []), key=lambda event: event.get("createdAt", "")
                    )
                    if event.get("eventType") == "letter.approve" and event.get("actorName")
                ]
                + [
                    name
                    for name in (letter.get("reviewerName"), letter.get("finalReviewerName"))
                    if name
                ]
            )
        )
        self.system(
            actor,
            "letter-" + letter["id"],
            (
                "⚠️ Офлайн-копия: сведения могли измениться. Действия недоступны.\n"
                if self.offline_read
                else ""
            )
            + (
                "📴 Автономный режим: действия сохраняются на ПК референта.\n"
                if self.offline_active()
                else ""
            )
            + f"{number} · {STATUSES[letter['status']]}\n"
            f"{letter['subject'] or letter.get('displayNumber') or 'Тема — исходящий номер'}\n"
            f"{destination}"
            f"Отправитель: {letter.get('createdByName') or 'Не указан'}\n"
            f"Канал: {letter.get('route', '—').upper()}\n"
            f"Маршрут: {' → '.join(route_names) or 'Не назначен'}"
            + (
                " → отправитель (финальная отправка)"
                if letter.get("workflowKind") != "sign_only"
                else ""
            )
            + (f"\nКомментарий: {latest}" if latest else "")
            + (f"\nСлужебная заметка: {letter['note']}" if letter.get("note") else "")
            + (
                f"\n{letter['submissionBlockReason']}"
                if letter.get("canEdit") and letter.get("submissionBlockReason")
                else ""
            )
            + (
                f"\n{letter['deliveryError']}"
                if letter.get("deliveryError") and letter["deliveryError"] != latest
                else ""
            ),
            rows,
            letter_id=letter["id"],
            revision=letter["revision"],
        )

    def history(self, actor: str, kind: str, page: int) -> None:
        page = max(0, page)
        result = self.request(
            actor,
            f"/letters?offset={page * 10}&limit=10"
            + ("&activeOnly=true" if kind == "pending" else ""),
        )
        list_offline = self.offline_read
        progress = (
            self.request(actor, f"/letters/progress?offset={page * 10}&limit=10")["letters"]
            if kind == "pending"
            else []
        )
        offline_read = list_offline or self.offline_read
        rows = [
            [
                button(
                    (letter.get("displayNumber") or STATUSES[letter["status"]])
                    + " · "
                    + (letter["subject"] or letter["recipientOrganization"] or "Новое письмо")[:45],
                    "o:" + UUID(letter["id"]).hex,
                )
            ]
            for letter in result["letters"]
        ]
        rows.extend(
            [
                button(
                    f"{item['createdByName']} · {STATUSES[item['status']]}",
                    "g:" + UUID(item["id"]).hex,
                )
            ]
            for item in progress
        )
        navigation = []
        if page:
            navigation.append(button("← Назад", f"list:{kind}:{page - 1}"))
        if len(result["letters"]) == 10 or len(progress) == 10:
            navigation.append(button("Далее →", f"list:{kind}:{page + 1}"))
        if navigation:
            rows.append(navigation)
        self.system(
            actor,
            "history",
            f"{'Согласование и черновики' if kind == 'pending' else 'История'} · "
            f"страница {page + 1}"
            + ("\n⚠️ Офлайн-копия. Новые действия появятся после связи."
               if offline_read else "")
            + ("\n📴 Автономный режим. Показаны только сохранённые на ПК письма."
               if self.offline_active() else "")
            + ("\nЧужие письма: только текущий этап." if progress else "")
            + ("\nПисем пока нет." if not result["letters"] and not progress else ""),
            rows,
        )

    def show_progress(self, actor: str, letter_id: str) -> None:
        try:
            self.show(actor, letter_id)
            return
        except WorkspaceError as error:
            if error.status not in {403, 404}:
                raise
        item = self.request(actor, f"/letters/progress/{UUID(letter_id)}")
        offline_read = self.offline_read or self.offline_active()
        date = item["createdAt"][:16].replace("T", " ")
        number = item.get("displayNumber") or "Письмо без номера"
        self.system(
            actor,
            "progress-" + item["id"],
            f"{number} · {item['createdByName']} · {date}\n"
            f"Этап: {STATUSES[item['status']]}\n"
            "Для чужого письма здесь доступен только этап. Решения принимают назначенные "
            "согласующие."
            + ("\n📴 Последний сохранённый этап. Обновится после связи с Workspace."
               if offline_read else ""),
            [
                *([] if offline_read else [[button("Обновить этап", "g:" + UUID(item["id"]).hex)]]),
                [button("← Согласование", "list:pending:0")],
            ],
        )

    @staticmethod
    def current_documents(
        letter: dict[str, Any], files: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """History stays in the packet; decisions receive only the current document version."""
        roles = {item["id"]: item.get("documentRole") for item in letter.get("attachments", [])}
        final = letter["status"] in {"referent_review_pending", "awaiting_final_send", "sent"}
        selected = [
            entry
            for entry in files
            if entry["source"] == "attachment"
            and roles.get(entry["id"])
            in (
                set()
                if letter["status"] in {"awaiting_final_send", "sent"}
                else {"additional"}
                if final
                else {"primary", "additional"}
            )
        ]
        if final:
            signed = [
                entry
                for entry in files
                if entry["source"] == "packet"
                and entry["name"].startswith("signed/")
                and entry["name"].lower().endswith(".pdf")
                and (not letter.get("finalPdfFileId") or entry["id"] == letter["finalPdfFileId"])
            ]
            if signed:
                selected.insert(0, max(signed, key=lambda entry: entry["createdAt"]))
        return selected

    @staticmethod
    def _check_document_size(entry: dict[str, Any], size: int = 0) -> None:
        from src.outgoing.telegram_delivery import TELEGRAM_DOCUMENT_UPLOAD_LIMIT_BYTES

        if max(int(entry.get("byteSize", 0)), size) > TELEGRAM_DOCUMENT_UPLOAD_LIMIT_BYTES:
            raise WorkspaceError(
                f"Документ {Path(entry['name']).name} больше лимита отправки Telegram "
                "(50 МБ). Откройте файл в Workspace."
            )

    def _deliver_document(
        self,
        actor: str,
        letter: dict[str, Any],
        entry: dict[str, Any],
        content: bytes,
        receipt_key: str,
        *,
        caption: str,
        file_name: str | None = None,
        automatic: bool = True,
    ) -> None:
        from src.outgoing.telegram_delivery import (
            TelegramApiRequestError,
            TelegramDocumentDeliveryError,
            document_delivery_receipt,
        )

        # Historical boolean receipts stay intact: they cannot be upgraded by resending.
        if self.state.get(receipt_key):
            return
        self._check_document_size(entry, len(content))
        digest = hashlib.sha256(content).hexdigest()
        if entry.get("sha256") and digest != str(entry["sha256"]).lower():
            raise WorkspaceError(
                "Контрольная сумма документа не совпала. Доставка не подтверждена."
            )
        guard_key = document_delivery_key(
            actor,
            letter,
            entry,
            digest,
            request_key="" if automatic else receipt_key,
        )
        previous = self.state.get(guard_key)
        if previous is not None:
            if previous.get("status") in {"confirmed", "operator_confirmed"}:
                self.state.put(receipt_key, previous["receipt"])
                return
            if (
                previous.get("status") == "unknown"
                and previous.get("error") == "Telegram document filename does not match"
            ):
                observed = previous.get("observed_response", {})
                if (
                    isinstance(observed, dict)
                    and type(observed.get("file_size")) is int
                    and observed["file_size"] == len(content)
                    and previous.get("metadata", {}).get("sha256") == digest
                ):
                    try:
                        recovered = document_delivery_receipt(
                            {
                                "ok": True,
                                "result": {
                                    "message_id": observed.get("message_id"),
                                    "chat": {"id": observed.get("recipient")},
                                    "document": observed,
                                },
                            },
                            actor,
                            file_name or Path(entry["name"]).name,
                            len(content),
                        )
                    except TelegramDocumentDeliveryError:
                        pass
                    else:
                        recovered.update(
                            letter_id=letter["id"],
                            status=letter["status"],
                            source_file_id=entry["id"],
                            source=entry["source"],
                            sha256=digest,
                            recovered_from_saved_response=True,
                        )
                        self.state.put_many(
                            [
                                (
                                    guard_key,
                                    {
                                        "status": "confirmed",
                                        "receipt": recovered,
                                        "previous_record": previous,
                                    },
                                ),
                                (receipt_key, recovered),
                            ]
                        )
                        self._delivery_log("workspace_document_receipt_recovered", **recovered)
                        return
            self._report_document_hold(guard_key, previous)
            raise DocumentDeliveryHold(
                "Передача документа требует сверки; автоматический повтор заблокирован."
            )
        metadata = {
            "letter_id": letter["id"],
            "status": letter["status"],
            "recipient": actor,
            "source_file_id": entry["id"],
            "source": entry["source"],
            "sha256": digest,
            "file_name": file_name or Path(entry["name"]).name,
            "file_size": len(content),
        }
        with tempfile.TemporaryDirectory(prefix="referent-document-") as folder:
            name = file_name or Path(entry["name"]).name
            path = Path(folder) / name
            path.write_bytes(content)
            if not self.state.claim(
                guard_key,
                {
                    "status": "sending",
                    "metadata": metadata,
                    "started_at": datetime.now(UTC).isoformat(),
                },
            ):
                raise DocumentDeliveryHold(
                    "Передача этого документа уже начата; повтор заблокирован."
                )
            try:
                response = self.telegram.send_document(actor, path, caption=caption)
                receipt = document_delivery_receipt(response, actor, name, len(content))
            except TelegramApiRequestError as exc:
                if 400 <= exc.status < 500:
                    # An explicit API rejection is not an ambiguous network outcome.
                    self.state.remove(guard_key)
                    raise
                record = {"status": "unknown", "metadata": metadata, "error": safe_error_text(exc)}
                self.state.put(guard_key, record)
                self._report_document_hold(guard_key, record)
                raise DocumentDeliveryHold(
                    "Результат передачи документа неизвестен; повтор заблокирован."
                ) from exc
            except Exception as exc:
                record = {"status": "unknown", "metadata": metadata, "error": safe_error_text(exc)}
                if isinstance(exc, TelegramDocumentDeliveryError):
                    record["observed_response"] = exc.evidence
                self.state.put(guard_key, record)
                self._report_document_hold(guard_key, record)
                raise DocumentDeliveryHold(
                    "Результат передачи документа неизвестен; повтор заблокирован."
                ) from exc
        receipt.update(
            letter_id=letter["id"],
            status=letter["status"],
            source_file_id=entry["id"],
            source=entry["source"],
            sha256=digest,
        )
        self.state.put_many(
            [(guard_key, {"status": "confirmed", "receipt": receipt}), (receipt_key, receipt)]
        )
        self._delivery_log("workspace_document_delivered", **receipt)

    def _report_document_hold(self, guard_key: str, record: dict[str, Any]) -> None:
        metadata = record.get("metadata", {})
        if self.state.claim(
            guard_key + ":hold-log",
            {
                "logged_at": datetime.now(UTC).isoformat(),
            },
        ):
            self._delivery_log("workspace_document_repeat_blocked", **metadata)
        for actor in getattr(self, "operator_ids", ()):
            key = guard_key + ":operator-alert:" + actor
            if not self.state.claim(key, {"attempted_at": datetime.now(UTC).isoformat()}):
                continue
            try:
                self.say(
                    actor,
                    "Передача файла в Telegram требует сверки. "
                    "Автоматические повторы остановлены.\n"
                    f"Письмо: {metadata.get('letter_id', '')}\n"
                    f"Получатель: {metadata.get('recipient', '')}\n"
                    f"Файл: {metadata.get('file_name', '')}",
                )
            except Exception as exc:
                self._delivery_log(
                    "workspace_document_hold_alert_failed",
                    recipient=actor,
                    detail=safe_error_text(exc),
                )

    def _deliver_current_documents(self, actor: str, letter: dict[str, Any]) -> None:
        packet = self.request(actor, f"/packets/outgoing/{letter['id']}")
        candidates = self.current_documents(letter, packet["files"])
        final = letter["status"] in {"referent_review_pending", "awaiting_final_send", "sent"}
        roles = {item["id"]: item.get("documentRole") for item in letter.get("attachments", [])}
        required_roles = (
            {"additional"}
            if letter["status"] == "referent_review_pending"
            else set()
            if final
            else {"primary", "additional"}
        )
        required = {file_id for file_id, role in roles.items() if role in required_roles}
        available = {entry["id"] for entry in candidates}
        if (
            not required.issubset(available)
            or (not final and not any(roles.get(entry["id"]) == "primary" for entry in candidates))
            or (final and not any(entry["source"] == "packet" for entry in candidates))
        ):
            raise WorkspaceError(
                "В пакете отсутствует обязательный документ письма. Доставка не подтверждена."
            )
        holds: list[DocumentDeliveryHold] = []
        for entry in candidates:
            receipt_key = f"notice-file:{actor}:{letter['id']}:{letter['status']}:{entry['id']}"
            if self.state.get(receipt_key):
                continue
            self._check_document_size(entry)
            content = self.download_packet_file(
                actor, "outgoing", letter["id"], entry["id"], entry["source"]
            )
            name = None
            if entry["source"] == "packet":
                title = letter.get("displayNumber") or letter["subject"] or "letter"
                name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", title)[:100] + ".pdf"
            try:
                self._deliver_document(
                    actor,
                    letter,
                    entry,
                    content,
                    receipt_key,
                    caption="Документ письма",
                    file_name=name,
                )
            except DocumentDeliveryHold as exc:
                holds.append(exc)
        if holds:
            raise holds[0]

    def deliver_comments(
        self, actor: str, letter: dict[str, Any], *, event_id: str | None = None
    ) -> None:
        for event in reversed(letter.get("events", [])):
            if event["eventType"] != "letter.return_for_revision" or (
                event_id is not None and event["id"] != event_id
            ):
                continue
            receipt = f"comment-delivered:{actor}:{event['id']}"
            if self.state.get(receipt):
                continue
            title = letter.get("displayNumber") or letter["subject"] or "без номера"
            caption = f"Комментарий к письму {title} · {event['actorName']}"
            audio = event.get("audio")
            if audio:
                if self.offline_active():
                    if self.offline_workflow is None:
                        raise WorkspaceError("Автономный журнал недоступен.", 503)
                    content = self.offline_workflow.comment_audio_file(
                        actor, letter["id"], audio["id"]
                    )
                else:
                    content = self.api.transfer(
                        "/ai-referent/agent/comment-audio/" + audio["id"], telegram_id=actor
                    )
                with tempfile.TemporaryDirectory(prefix="referent-voice-") as folder:
                    ogg = audio["contentType"] == "audio/ogg"
                    path = Path(folder) / ("Комментарий.ogg" if ogg else "Комментарий.webm")
                    path.write_bytes(content)
                    if ogg:
                        response = self.telegram._multipart_api(
                            "sendVoice", {"chat_id": actor, "caption": caption}, "voice", path
                        )
                        if response.get("ok") is False:
                            raise WorkspaceError("Telegram не принял голосовой комментарий.")
                    else:
                        self._deliver_document(
                            actor,
                            letter,
                            {"id": audio["id"], "name": path.name, "source": "comment"},
                            content,
                            receipt + ":document",
                            caption=caption,
                        )
            if event.get("comment"):
                self.say(actor, caption + "\n" + event["comment"])
            self.state.put(receipt, True)

    def offline_notifications(self) -> None:
        """Deliver local decisions and signed PDFs without contacting Workspace."""
        if not self.offline_active() or self.offline is None or self.offline_workflow is None:
            return
        actors = self.offline.verified_actors()
        by_user = {item["userId"]: item["telegramId"] for item in actors}
        delivered = 0
        for operation in self.offline.pending_authorized(limit=1000):
            if delivered >= 30:
                return
            kind, payload = operation["kind"], operation["payload"]
            if kind == "letter.action":
                action = payload.get("action")
                if action == "submit":
                    letter = self.offline_workflow.read(
                        operation["actor_id"], operation["letter_id"]
                    )
                    recipient_ids = [letter["initialReviewerUserId"]]
                elif action == "approve":
                    recipient_ids = [payload.get("nextReviewerUserId")]
                elif action == "return_for_revision":
                    recipient_ids = [payload.get("creatorUserId")]
                else:
                    continue
            elif kind in {
                "letter.prepared",
                "letter.signed",
                "letter.dispatched",
                "letter.external_result",
            }:
                reader = operation["actor_id"]
                if kind in {"letter.dispatched", "letter.external_result"}:
                    reader = next(
                        (
                            item["telegramId"]
                            for item in actors
                            if item["userId"] == payload["creatorUserId"]
                        ),
                        reader,
                    )
                letter = self.offline_workflow.read(reader, operation["letter_id"])
                recipient_ids = [letter["createdByUserId"]]
                if (
                    kind in {"letter.prepared", "letter.dispatched"}
                    and letter["status"] == "referent_review_pending"
                ) or kind == "letter.external_result":
                    recipient_ids.extend(
                        item["userId"] for item in actors if "admin" in item["moduleActions"]
                    )
            else:
                continue
            for user_id in set(recipient_ids):
                recipient = by_user.get(user_id)
                if recipient is None:
                    continue
                key = f"offline-notice:{operation['operation_id']}:{recipient}"
                if self.state.get(key):
                    continue
                try:
                    current = self.offline_workflow.read(recipient, operation["letter_id"])
                except WorkspaceError as error:
                    if error.status in {403, 404}:
                        continue
                    raise
                held = False
                if kind == "letter.action" and (
                    (
                        payload.get("action") in {"submit", "approve"}
                        and current["status"] == "pending_review"
                        and current.get("reviewerUserId") == user_id
                    )
                    or (
                        payload.get("action") == "return_for_revision"
                        and current["status"] == "needs_revision"
                        and current.get("createdByUserId") == user_id
                    )
                ):
                    try:
                        self._deliver_current_documents(recipient, current)
                    except DocumentDeliveryHold:
                        held = True
                if kind == "letter.prepared":
                    if current["status"] not in {"awaiting_final_send", "referent_review_pending"}:
                        self.state.put(key, True)
                        continue
                    packet = self.offline_workflow.packet(recipient, current["id"])
                    signed = next(
                        (
                            item
                            for item in packet["files"]
                            if item["id"] == current.get("finalPdfFileId")
                            and item["source"] == "packet"
                        ),
                        None,
                    )
                    if signed is None:
                        raise WorkspaceError("Подписанный PDF недоступен через Telegram.", 503)
                    file_key = key + ":pdf"
                    if not self.state.get(file_key):
                        self._check_document_size(signed)
                        content = self.offline_workflow.packet_file(
                            recipient, current["id"], signed["id"], "packet"
                        )
                        title = current.get("displayNumber") or current["subject"] or "letter"
                        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", title)[:100] + ".pdf"
                        try:
                            self._deliver_document(
                                recipient,
                                current,
                                signed,
                                content,
                                file_key,
                                caption="Подписанный PDF · автономный режим",
                                file_name=name,
                            )
                        except DocumentDeliveryHold:
                            held = True
                if kind == "letter.signed":
                    if current["status"] != "signed":
                        self.state.put(key, True)
                        continue
                    packet = self.offline_workflow.packet(recipient, current["id"])
                    pages = sorted(
                        (
                            item
                            for item in packet["files"]
                            if item["source"] == "packet"
                            and item["name"].startswith("signed/" + payload["commandId"] + "/")
                        ),
                        key=lambda item: item["name"],
                    )
                    if len(pages) != len(payload["pages"]):
                        raise WorkspaceError("Не все подписанные страницы сохранены.", 503)
                    for index, page in enumerate(pages, 1):
                        file_key = f"{key}:page:{page['id']}"
                        if self.state.get(file_key):
                            continue
                        self._check_document_size(page)
                        content = self.offline_workflow.packet_file(
                            recipient, current["id"], page["id"], "packet"
                        )
                        try:
                            self._deliver_document(
                                recipient,
                                current,
                                page,
                                content,
                                file_key,
                                caption=f"Подписанный документ {index}/{len(pages)}",
                            )
                        except DocumentDeliveryHold:
                            held = True
                            continue
                        delivered += 1
                        if delivered >= 30:
                            return
                if kind == "letter.action" and payload.get("action") == "return_for_revision":
                    event_id = str(
                        uuid5(NAMESPACE_URL, "ai-offline-event:" + operation["operation_id"])
                    )
                    self.deliver_comments(recipient, current, event_id=event_id)
                self.show(recipient, current["id"])
                if held:
                    continue
                self.state.put(key, True)
                delivered += 1
        for effect in self.offline.unresolved_external_effects():
            for item in actors:
                if "admin" not in item["moduleActions"]:
                    continue
                recipient = item["telegramId"]
                key = f"offline-unknown-send:{effect['effect_id']}:{recipient}"
                if self.state.get(key):
                    continue
                self.say(
                    recipient,
                    "⚠️ Результат автономной отправки письма неизвестен. "
                    "Проверьте журнал E-XAT/Webmail; повторная отправка заблокирована. "
                    f"ID письма: {effect['letter_id']}",
                )
                self.state.put(key, True)

    def mailing_notification(self, item: dict[str, Any]) -> None:
        receipt = f"notice-text:{item['id']}"
        if not self.state.get(receipt):
            url = item.get("workspaceUrl")
            rows = [[{"text": "Открыть в Workspace", "url": url}]] if url else None
            try:
                response = self.telegram.send_message(
                    item["telegramId"],
                    item["text"] + "\nОткройте «Исходящие» в Workspace.",
                    reply_markup={"inline_keyboard": rows} if rows else None,
                )
                if response.get("ok") is False:
                    raise WorkspaceError("Telegram не принял уведомление о рассылке.")
            except Exception as exc:
                self._ack_notification(item, False, type(exc).__name__)
                return
            self.state.put(receipt, True)
        self._ack_notification(item, True, "")

    def _pending_notifications(self) -> list[dict[str, Any]]:
        pending = dict(self.state.pending("notice-pending:"))
        try:
            claimed = self.api.request(
                "/ai-referent/agent/notifications/claim?mailingVersion=1", method="POST"
            ).get("notifications", [])
        except WorkspaceError as exc:
            if not exc.retryable or not pending:
                raise
            failure = {"error": type(exc).__name__, "detail": safe_error_text(exc)}
            if self.state.get("notice-claim-error") != failure:
                self.state.put("notice-claim-error", failure)
                self._delivery_log("workspace_notification_claim_deferred", **failure)
        else:
            self.state.remove("notice-claim-error")
            # Save the whole claimed batch before delivery. A failed acknowledgement
            # or process restart must not strand its remaining recipients until expiry.
            values = [("notice-pending:" + item["id"], item) for item in claimed]
            self.state.put_many(values)
            pending.update(values)
        return list(pending.values())

    def _ack_notification(self, item: dict[str, Any], delivered: bool, error: str) -> None:
        pending_key = "notice-pending:" + item["id"]
        error_key = "notice-ack-error:" + item["id"]
        try:
            self.api.request(
                f"/ai-referent/agent/notifications/{item['id']}/ack",
                {"leaseToken": item["leaseToken"], "delivered": delivered, "error": error},
                method="POST",
            )
        except Exception as exc:
            failure = {
                "error": type(exc).__name__,
                "detail": safe_error_text(exc),
                "recipient": item["telegramId"],
                "letter_id": item["letterId"],
            }
            if self.state.get(error_key) != failure:
                self.state.put(error_key, failure)
                self._delivery_log("workspace_notification_ack_deferred", **failure)
            if isinstance(exc, WorkspaceError):
                if exc.status in {404, 409}:
                    # The server has completed or re-leased this notice. Keep the
                    # delivery receipts, but never retry an obsolete lease token.
                    self.state.remove(pending_key)
                    self.state.remove(error_key)
                elif exc.status in {401, 403}:
                    raise
        else:
            self.state.remove(pending_key)
            self.state.remove(error_key)

    def notifications(self) -> None:
        self.wizard.poll_checks()
        self.clean_obsolete_controls()
        for item in self._pending_notifications():
            if item.get("mailing"):
                self.mailing_notification(item)
                continue
            delivered, error = False, ""
            try:
                letter = self.api.request(
                    f"/ai-referent/agent/letters/{item['letterId']}",
                    telegram_id=item["telegramId"],
                )
                # Queued notifications may be older than the current decision. Show
                # current state; deliver substantive comments independently by event ID.
                text_receipt = f"notice-text:{item['id']}"
                if not self.state.get(text_receipt):
                    self.system(
                        item["telegramId"],
                        "notice-" + item["letterId"],
                        f"{letter.get('displayNumber') or letter['subject'] or 'Письмо'} · "
                        + STATUSES[letter["status"]],
                        [[button("Открыть актуальное письмо", "o:" + UUID(item["letterId"]).hex)]],
                        letter_id=letter["id"],
                        revision=letter["revision"],
                    )
                    self.state.put(text_receipt, True)
                self.deliver_comments(item["telegramId"], letter)
                action_receipt = f"notice-actions:{item['id']}"
                if not self.state.get(action_receipt):
                    if letter["status"] in {
                        "pending_review",
                        "needs_revision",
                        "referent_review_pending",
                        "awaiting_final_send",
                        "sent",
                    }:
                        self._deliver_current_documents(item["telegramId"], letter)
                    self.show(item["telegramId"], item["letterId"])
                    self.state.put(action_receipt, True)
                if letter.get("workflowKind") == "sign_only" and letter["status"] == "signed":
                    packet = self.api.request(
                        f"/ai-referent/agent/packets/outgoing/{item['letterId']}",
                        telegram_id=item["telegramId"],
                    )
                    signed = sorted(
                        (
                            entry
                            for entry in packet["files"]
                            if entry["source"] == "packet" and entry["name"].startswith("signed/")
                        ),
                        key=lambda entry: entry["name"],
                    )
                    if not signed:
                        raise WorkspaceError("Подписанный документ отсутствует в пакете.")
                    for entry in signed:
                        receipt_key = f"signed-notice:{item['id']}:{entry['id']}"
                        if self.state.get(receipt_key):
                            continue
                        self._check_document_size(entry)
                        content = self.api.transfer(
                            f"/ai-referent/agent/packets/outgoing/{item['letterId']}/files/"
                            f"{entry['id']}?source=packet",
                            telegram_id=item["telegramId"],
                        )
                        self._deliver_document(
                            item["telegramId"],
                            letter,
                            entry,
                            content,
                            receipt_key,
                            caption="Подписанное письмо",
                        )
                delivered = True
                self.state.remove(f"notice-error:{item['id']}")
            except Exception as exc:
                error = type(
                    exc
                ).__name__  # Never put Telegram's token-containing URL in server logs.
                failure = {
                    "error": error,
                    "detail": safe_error_text(exc),
                    "recipient": item["telegramId"],
                    "letter_id": item["letterId"],
                }
                error_key = f"notice-error:{item['id']}"
                if self.state.get(error_key) != failure:
                    self.state.put(error_key, failure)
                    self._delivery_log("workspace_notification_delivery_failed", **failure)
            self._ack_notification(item, delivered, error)

    def files(self, actor: str, kind: str, owner: str, offset: int = 0) -> None:
        packet = self.request(actor, f"/packets/{kind}/{UUID(owner)}")
        rows = []
        for item in packet["files"][offset : offset + 12]:
            reference = uuid5(NAMESPACE_URL, f"{actor}:{kind}:{owner}:{item['id']}").hex
            self.state.put(
                f"file-button:{actor}:{reference}",
                {"kind": kind, "owner": str(UUID(owner)), "file": item},
            )
            rows.append([button(item["name"].split("/")[-1][:45], f"doc:{reference}")])
        if offset + 12 < len(packet["files"]):
            rows.append([button("Далее", f"f:{kind[0]}:{UUID(owner).hex}:{offset + 12}")])
        self.say(
            actor,
            (
                "Пакет документов · только локально сохранённые файлы"
                if self.offline_active()
                else "Пакет документов"
            )
            if rows
            else (
                "Файлы пока не сохранены на ПК референта."
                if self.offline_active()
                else "Файлы пока не синхронизированы."
            ),
            rows,
        )

    def recipients(self, actor: str, context: dict[str, Any]) -> None:
        params = urlencode({
            "query": context.get("query", ""), "category": context.get("category", ""),
            "offset": context.get("offset", 0), "limit": 8,
        })
        registry = self.request(actor, "/recipients?" + params)
        entries = registry["entries"]
        context.update(step="recipient", options=entries)
        self.state.put("conversation:" + actor, context)
        rows = [[button("🔎 Поиск по названию или адресу", "h:search")]]
        rows.extend(
            [button(label, "c:" + (category or "all"))]
            for category, label in CATEGORIES.items()
        )
        rows.extend(
            [button(entry["name"][:55], f"u:{index}")]
            for index, entry in enumerate(entries)
        )
        if context.get("offset", 0) > 0:
            rows.append([button("← Назад", f"p:{max(0, context['offset'] - 8)}")])
        if context.get("offset", 0) + len(entries) < registry["totalCount"]:
            rows.append([button("Далее →", f"p:{context['offset'] + 8}")])
        rows.append([button("Другая организация", "m:organization")])
        summary = "Выберите получателя из общего справочника Exat."
        if registry["updatedAt"] is None:
            summary = "Справочник ещё не синхронизирован. Укажите получателя вручную."
        elif not entries:
            summary = "Ничего не найдено. Измените поиск или укажите вручную."
        self.say(actor, summary, rows)

    def addresses(self, actor: str, context: dict[str, Any]) -> None:
        rows = [
            [button(str(address)[:55], f"b:{index}")]
            for index, address in enumerate(context["addresses"])
        ]
        rows.append([button("Ввести свой адрес", "b:custom")])
        self.say(actor, f"{context['recipientOrganization']}\nВыберите адрес доставки.", rows)

    def reviewers(self, actor: str, context: dict[str, Any]) -> None:
        context["step"] = "reviewer"
        self.state.put("conversation:" + actor, context)
        reviewers = self.request(actor, "/reviewers")["reviewers"]
        self.say(actor, "Выберите первого согласующего.", [
            [button(entry["fullName"], "r:" + entry["key"])]
            for entry in reviewers if entry["canApprove"]
        ])

    def handle(self, update: dict[str, Any]) -> None:
        callback = update.get("callback_query")
        message = update.get("message") or (callback or {}).get("message") or {}
        sender = (callback or message).get("from") or {}
        actor = str(sender.get("id") or "")
        chat = message.get("chat") or {}
        if chat.get("type") != "private" or str(chat.get("id")) != actor:
            return  # Never use a group ID or forward's author as the acting identity.
        operation = str(uuid5(NAMESPACE_URL, f"ai-telegram:{actor}:{update['update_id']}"))
        text = str(message.get("text") or "").strip()
        key = "conversation:" + actor
        context = self.state.get(key, {})
        try:
            if callback:
                try:
                    self.telegram.answer_callback_query(callback["id"])
                except RuntimeError as error:
                    detail = str(error).lower()
                    # A callback acknowledgement can expire during durable replay;
                    # the action still needs the usual API rights/revision checks.
                    expired = detail.startswith(
                        "telegram api answercallbackquery failed (400):"
                    ) and any(
                        marker in detail
                        for marker in (
                            "query is too old",
                            "response timeout expired",
                            "query id is invalid",
                        )
                    )
                    if not expired:
                        raise
                data = str(callback.get("data") or "").split(":")
                if data[0] == "f" and len(data) > 1 and data[1] == "a":
                    raise WorkspaceError("Архив доступен только в Workspace.")
                if self.wizard.callback(actor, str(callback.get("data") or ""), operation):
                    return
                if data[0] == "o":
                    self.state.remove("wizard:" + actor)
                    self.show(actor, data[1])
                elif data[0] == "g" and not self.state.get(f"file-button:{actor}:{data[1]}"):
                    self.show_progress(actor, data[1])
                elif data[0] == "list":
                    self.history(actor, data[1], int(data[2]))
                elif data[0] in {"c", "p", "h", "m", "u", "b", "r", "z", "q"} and self.state.get(
                    "wizard:" + actor
                ):
                    active = self.state.get("wizard:" + actor)
                    self.wizard.resume(actor, active["letterId"])
                    self.say(
                        actor,
                        "Меню обновлено. Продолжите письмо кнопками под последним сообщением.",
                    )
                elif data[0] == "c" and context.get("step") == "recipient":
                    category = "" if data[1] == "all" else data[1]
                    if category not in CATEGORIES:
                        raise WorkspaceError("Эта категория недоступна.")
                    context.update(category=category, offset=0)
                    self.recipients(actor, context)
                elif data[0] == "p" and context.get("step") == "recipient":
                    context["offset"] = max(0, int(data[1]))
                    self.recipients(actor, context)
                elif data[0] == "h" and data[1] == "search" and context.get("step") == "recipient":
                    context["step"] = "recipient_search"
                    self.state.put(key, context)
                    self.say(actor, "Напишите название организации или адрес для поиска.")
                elif (
                    data[0] == "m"
                    and data[1] == "organization"
                    and context.get("step") == "recipient"
                ):
                    context["step"] = "custom_organization"
                    self.state.put(key, context)
                    self.say(actor, "Напишите название организации-получателя.")
                elif data[0] == "u" and context.get("step") == "recipient":
                    entry = context["options"][int(data[1])]
                    context.update(
                        recipientOrganization=entry.get("addressBookOrganization") or entry["name"],
                        addresses=entry["addresses"],
                        route=entry["route"],
                        step="address_choice",
                    )
                    self.state.put(key, context)
                    self.addresses(actor, context)
                elif data[0] == "b" and context.get("step") == "address_choice":
                    if data[1] == "custom":
                        context["step"] = "custom_address"
                        self.state.put(key, context)
                        self.say(actor, "Введите свой адрес получателя.")
                    else:
                        context["recipientAddress"] = context["addresses"][int(data[1])]
                        self.reviewers(actor, context)
                elif data[0] == "q":
                    reviewers = self.request(actor, "/reviewers")["reviewers"]
                    selected = next(
                        (
                            entry
                            for entry in reviewers
                            if entry["key"] == data[1] and entry["canApprove"]
                        ),
                        None,
                    )
                    if context.get("step") != "sign_reviewer" or selected is None:
                        raise WorkspaceError("Начните новую заявку командой /sign.")
                    letter = self.request(
                        actor,
                        "/letters",
                        {
                            "workflowKind": "sign_only",
                            "subject": context["subject"],
                            "recipientOrganization": "Подписание без отправки",
                            "recipientAddress": "",
                            "route": "exat",
                            "note": "",
                            "reviewerUserId": selected["userId"],
                            "finalReviewerUserId": None,
                            "operationId": context["createOperation"],
                        },
                        "POST",
                    )
                    self.state.put(
                        key, {"step": "upload", "role": "primary", "letterId": letter["id"]}
                    )
                    self.say(
                        actor,
                        "Заявка создана. Пришлите DOCX для подписи, в том числе многостраничный.",
                    )
                elif data[0] == "z":
                    self.system(
                        actor,
                        "delete-" + str(UUID(data[1])),
                        "Удалить письмо из общей базы? Оно исчезнет и в Workspace, и в Telegram. "
                        "Робот очистит локальный журнал. "
                        "Доставленное письмо у адресата не отзывается. "
                        "Сохраняется журнал удаления.",
                        [
                            [
                                button("Да, удалить", f"v:z:{data[1]}:{data[2]}"),
                                button("Не удалять", "o:" + data[1]),
                            ]
                        ],
                        letter_id=str(UUID(data[1])),
                        revision=int(data[2]),
                    )
                elif data[0] == "v" and data[1] == "z":
                    letter_id = str(UUID(data[2]))
                    result = self.request(
                        actor,
                        f"/letters/{letter_id}?"
                        + urlencode({"expectedRevision": int(data[3]), "operationId": operation}),
                        method="DELETE",
                    )
                    self.state.remove("wizard:" + actor)
                    self.state.remove("conversation:" + actor)
                    self.clear_system(actor, "wizard")
                    self.clear_system(actor, "delete-" + letter_id)
                    self.clear_system(actor, "letter-" + letter_id)
                    self.say(
                        actor,
                        "Робот закроет подготовленное окно и удалит запись."
                        if result.get("queued")
                        else "Письмо удалено из общей базы.",
                    )
                elif data[0] == "a":
                    self.state.remove("wizard:" + actor)
                    action = ACTIONS[data[1]][0]
                    payload = {
                        "action": action,
                        "expectedRevision": int(data[3]),
                        "operationId": operation,
                    }
                    if action in {"return_for_revision", "confirm_sent", "confirm_not_sent"}:
                        self.state.put(
                            key,
                            {"step": "comment", "letterId": str(UUID(data[2])), "payload": payload},
                        )
                        self.system(
                            actor,
                            "comment-" + str(UUID(data[2])),
                            (
                                "Укажите результат проверки отправки. Комментарий сохраняется "
                                "в истории и виден участникам; повторной отправки не будет.\n"
                                if action in {"confirm_sent", "confirm_not_sent"}
                                else ""
                            )
                            + "Напишите комментарий (не менее 3 символов) "
                            "или отправьте голосовое сообщение. "
                            "/cancel — отменить ввод.",
                            letter_id=str(UUID(data[2])),
                            revision=int(data[3]),
                        )
                    elif action in {"send", "cancel", "mark_sent", "replace_document"}:
                        self.system(
                            actor,
                            "confirm-" + str(UUID(data[2])),
                            "Подтвердите действие: "
                            + ACTIONS[data[1]][1]
                            + (
                                ". Вы заменяете файл как администратор, без нового согласования."
                                if action == "replace_document"
                                else ""
                            ),
                            [[button("Подтвердить", f"v:{data[1]}:{data[2]}:{data[3]}")]],
                            letter_id=str(UUID(data[2])),
                            revision=int(data[3]),
                        )
                    elif action == "release_delivery":
                        self.accept_send_decision(
                            actor,
                            data[2],
                            int(data[3]),
                            operation,
                            action,
                        )
                    else:
                        self.request(actor, f"/letters/{UUID(data[2])}/actions", payload, "POST")
                        self.show(actor, data[2])
                elif data[0] == "v" and data[1] in {"d", "c", "j", "w"}:
                    if data[1] in {"d", "j"}:
                        self.accept_send_decision(
                            actor,
                            data[2],
                            int(data[3]),
                            operation,
                            ACTIONS[data[1]][0],
                        )
                    else:
                        self.request(
                            actor,
                            f"/letters/{UUID(data[2])}/actions",
                            {
                                "action": ACTIONS[data[1]][0],
                                "expectedRevision": int(data[3]),
                                "operationId": operation,
                            },
                            "POST",
                        )
                        self.show(actor, data[2])
                elif data[0] in {"e", "x"}:
                    self.state.remove("wizard:" + actor)
                    letter = self.request(actor, f"/letters/{UUID(data[1])}")
                    if not letter["canEdit"] and not (
                        letter.get("canReplaceDocument") and data[0] == "e"
                    ):
                        raise WorkspaceError("На текущем этапе файлы менять нельзя.")
                    self.state.put(
                        key,
                        {
                            "step": "upload",
                            "letterId": letter["id"],
                            "role": "primary" if data[0] == "e" else "additional",
                            "revision": letter["revision"],
                            "operator": bool(letter.get("canReplaceDocument")),
                        },
                    )
                    self.say(
                        actor,
                        "Отправьте DOCX или готовый подписанный PDF. "
                        "DOCX получит прежний номер и подпись; PDF используется как есть. "
                        "Повторного согласования не будет. Проверьте номер и подпись."
                        if letter.get("canReplaceDocument")
                        else "Отправьте основной DOCX.",
                    )
                elif data[0] == "f":
                    kind = {"o": "outgoing", "i": "incoming", "a": "archive", "j": "journal"}[
                        data[1]
                    ]
                    self.files(actor, kind, data[2], int(data[3]))
                elif data[0] in {"doc", "g"}:
                    reference = self.state.get(f"file-button:{actor}:{data[1]}")
                    if not reference:
                        raise WorkspaceError("Откройте пакет документов заново.")
                    item = reference["file"]
                    receipt_key = f"file-download:{actor}:{operation}:{item['id']}"
                    if self.state.get(receipt_key):
                        return
                    self._check_document_size(item)
                    content = self.download_packet_file(
                        actor,
                        reference["kind"],
                        reference["owner"],
                        item["id"],
                        item["source"],
                    )
                    self._deliver_document(
                        actor,
                        {"id": reference["owner"], "status": "file_download"},
                        item,
                        content,
                        receipt_key,
                        caption="Документ из общей базы",
                        automatic=False,
                    )
                elif data[0] in {"r", "z"} and context.get("step") in {"reviewer", "final"}:
                    reviewers = self.request(actor, "/reviewers")["reviewers"]
                    selected = next(
                        (
                            entry
                            for entry in reviewers
                            if entry["key"] == data[1] and entry["canApprove"]
                        ),
                        None,
                    )
                    if data[0] == "r" and selected:
                        context["reviewerUserId"] = selected["userId"]
                        context["step"] = "final"
                        self.state.put(key, context)
                        rows = [
                            [button(entry["fullName"], "z:" + entry["key"])]
                            for entry in reviewers
                            if entry["canApprove"] and entry["userId"] != selected["userId"]
                        ]
                        rows.append([button("Без второго согласующего", "z:none")])
                        self.say(actor, "Кто согласует после первого руководителя?", rows)
                    elif data[0] == "z" and (selected or data[1] == "none"):
                        context["finalReviewerUserId"] = selected["userId"] if selected else None
                        payload = {
                            field: context[field]
                            for field in (
                                "subject",
                                "recipientOrganization",
                                "recipientAddress",
                                "route",
                                "reviewerUserId",
                                "finalReviewerUserId",
                            )
                        }
                        payload.update(note="", operationId=context["createOperation"])
                        letter = self.request(actor, "/letters", payload, "POST")
                        self.state.put(
                            key, {"step": "upload", "role": "primary", "letterId": letter["id"]}
                        )
                        self.say(actor, "Черновик сохранён. Пришлите основной DOCX письма.")
                else:
                    self.say(
                        actor,
                        "Это кнопка прежнего режима. Откройте /history для актуального состояния.",
                    )
                return
            if text.startswith("/link "):
                self.api.request(
                    "/ai-referent/agent/telegram-link",
                    {"telegramId": actor, "code": text.split(maxsplit=1)[1]},
                    method="POST",
                )
                self.say(
                    actor,
                    "Telegram ID подтверждён. Доступ к письмам включается "
                    "администратором отдельно. Если доступ уже выдан: "
                    "/new — письмо, /history — доступные отправленные письма.",
                )
                return
            menu = menu_action(text)
            if menu == "archive" or text.partition(" ")[0] == "/archive":
                self.say(actor, "Архив доступен только в Workspace. Здесь откройте «Историю».")
                return
            if menu == "legacy":
                self.say(
                    actor,
                    "Эта кнопка осталась от прежнего режима. Откройте «История» "
                    "или «Согласование»; для нового письма нажмите «Новое письмо».",
                )
                return
            if menu:
                text = "/" + menu
            if self.wizard.message(actor, message, text, operation):
                return
            if text in {"/start", "/help"}:
                self.state.remove(key)
                self.say(
                    actor,
                    "AI Referent · общая база Workspace\n/new — новое письмо\n"
                    "/history — доступные отправленные письма\n"
                    "/pending — согласования и черновики\n"
                    "/sign — подписать без отправки\n"
                    "/cancel — отменить ввод\nДоступ выдаёт администратор Workspace: "
                    "он указывает ваш Telegram ID и разрешает AI Referent. "
                    "Код привязки не требуется.",
                )
                return
            # Any further data request is authenticated and authorized by the server.
            if text == "/cancel":
                context = self.state.get(key) or {}
                if context.get("letterId"):
                    self.clear_system(actor, "comment-" + context["letterId"])
                self.state.remove(key)
                self.say(actor, "Ввод отменён. Сохранённые письма не удалены.")
            elif text.startswith("/pending"):
                self.history(actor, "pending", 0)
            elif text.startswith("/history"):
                parts = text.split()
                page = max(0, int(parts[1]) - 1) if len(parts) > 1 else 0
                self.history(actor, "sent", page)
            elif text == "/new":
                self.request(actor, "/reviewers")
                self.state.put(key, {"step": "subject", "createOperation": operation})
                self.say(actor, "Укажите тему письма.")
            elif text == "/sign":
                self.request(actor, "/reviewers")
                self.state.put(key, {"step": "sign_subject", "createOperation": operation})
                self.say(
                    actor,
                    "Укажите тему документа или пакета писем для подписи.",
                )
            elif context.get("step") == "sign_subject":
                if not 1 <= len(text) <= 300:
                    raise WorkspaceError("Тема должна содержать от 1 до 300 символов.")
                context.update(subject=text, step="sign_reviewer")
                self.state.put(key, context)
                reviewers = self.request(actor, "/reviewers")["reviewers"]
                self.say(
                    actor,
                    "Кто подпишет письма?",
                    [
                        [button(entry["fullName"], "q:" + entry["key"])]
                        for entry in reviewers
                        if entry["canApprove"]
                    ],
                )
            elif context.get("step") == "comment":
                audio_id = None
                if message.get("voice") and context["payload"]["action"] == "return_for_revision":
                    voice = message["voice"]
                    duration = int(voice.get("duration") or 0) * 1000
                    if (
                        not 1 <= duration <= 300000
                        or int(voice.get("file_size") or 0) > 10 * 1024 * 1024
                    ):
                        raise WorkspaceError("Запишите комментарий до 5 минут и 10 МБ.")
                    metadata = self.telegram.get_file(voice["file_id"])
                    with tempfile.TemporaryDirectory(prefix="referent-comment-") as folder:
                        path = Path(folder) / "comment.ogg"
                        self.telegram.download_file(metadata["result"]["file_path"], path)
                        if path.stat().st_size > 10 * 1024 * 1024:
                            raise WorkspaceError("Голосовой комментарий слишком большой.")
                        audio_id = self.upload_comment_audio(
                            actor,
                            context["letterId"],
                            operation,
                            expected_revision=context["payload"]["expectedRevision"],
                            duration_ms=duration,
                            content=path.read_bytes(),
                        )
                if len(text) < 3 and audio_id is None:
                    raise WorkspaceError("Комментарий должен содержать не менее 3 символов.")
                payload = {
                    **context["payload"],
                    "comment": text,
                    "operationId": operation,
                    "commentAudioId": audio_id,
                }
                if payload["action"] in {"confirm_sent", "confirm_not_sent"}:
                    result = self.submit_delivery_confirmation(actor, context["letterId"], payload)
                else:
                    result = self.request(
                        actor, f"/letters/{context['letterId']}/actions", payload, "POST"
                    )
                self.state.remove(key)
                self.clear_system(actor, "comment-" + context["letterId"])
                if result.get("deferred"):
                    self.system(
                        actor,
                        "delivery-confirmation-" + context["letterId"],
                        "Подтверждение сохранено на ПК, ожидает синхронизации с Workspace. "
                        "Статус пока не изменён. Повторной отправки письма не будет.",
                    )
                elif (
                    self.offline_active()
                    and result["status"] == "needs_revision"
                    and self.offline is not None
                    and "admin"
                    in (self.offline.offline_actor(actor) or {}).get("moduleActions", [])
                    and context["payload"]["action"] == "return_for_revision"
                ):
                    self.say(actor, "Письмо возвращено автору. Дальнейший цикл доступен ему.")
                else:
                    self.show(actor, context["letterId"])
            elif context.get("step") == "upload" and message.get("document"):
                document = message["document"]
                name = Path(str(document.get("file_name") or "attachment.bin")).name
                if int(document.get("file_size") or 0) > 20 * 1024 * 1024:
                    raise WorkspaceError(
                        "Через Telegram доступны документы до 20 МБ; "
                        "больший файл загрузите в Workspace."
                    )
                extensions = {".docx", ".pdf"} if context.get("operator") else {".docx"}
                if context["role"] == "primary" and Path(name).suffix.lower() not in extensions:
                    raise WorkspaceError(
                        "Основной документ должен быть DOCX для подготовки подписи."
                    )
                metadata = self.telegram.get_file(document["file_id"])
                with tempfile.TemporaryDirectory(prefix="workspace-upload-") as directory:
                    path = Path(directory) / "document"
                    self.telegram.download_file(metadata["result"]["file_path"], path)
                    if path.stat().st_size > 20 * 1024 * 1024:
                        raise WorkspaceError("Файл превышает лимит Telegram.")
                    revision = context.get("revision")
                    if revision is None:
                        revision = self.request(actor, "/letters/" + context["letterId"])[
                            "revision"
                        ]
                    self.upload_attachment(
                        actor,
                        context["letterId"],
                        operation,
                        file_name=name,
                        content=path.read_bytes(),
                        role=context["role"],
                        expected_revision=revision,
                    )
                self.state.remove(key)
                self.show(actor, context["letterId"])
            elif context.get("step") == "subject":
                if not 1 <= len(text) <= 300:
                    raise WorkspaceError("Тема должна содержать от 1 до 300 символов.")
                context.update(subject=text, category="", query="", offset=0)
                self.recipients(actor, context)
            elif context.get("step") == "recipient_search":
                if not 1 <= len(text) <= 160:
                    raise WorkspaceError("Поиск должен содержать от 1 до 160 символов.")
                context.update(query=text, offset=0)
                self.recipients(actor, context)
            elif context.get("step") == "custom_organization":
                if not 1 <= len(text) <= 300:
                    raise WorkspaceError("Название должно содержать от 1 до 300 символов.")
                context.update(recipientOrganization=text, step="custom_address")
                self.state.put(key, context)
                self.say(actor, "Введите адрес получателя.")
            elif context.get("step") == "custom_address":
                if not EMAIL.fullmatch(text):
                    raise WorkspaceError("Укажите полный email-адрес. Например: name@example.org.")
                context["recipientAddress"] = text
                context["route"] = "exat" if text.lower().endswith("@exat.uz") else "webmail"
                self.reviewers(actor, context)
            else:
                self.say(actor, "Откройте /history или начните письмо командой /new.")
        except (WorkspaceError, ValueError, KeyError, IndexError) as error:
            if isinstance(error, WorkspaceError) and error.retryable:
                pending = f"pending-update:{update['update_id']}"
                self.state.claim(pending, actor)
                if self.state.get(f"system:{actor}:{pending}") is None:
                    self.system(
                        actor,
                        pending,
                        "⏳ Обрабатываю действие. Можно оставить чат — результат появится здесь.",
                    )
                raise
            if isinstance(error, WorkspaceError) and error.status == 0:
                # Validation errors have no status too: expose only our sanitized message.
                self.say(actor, str(error))
            else:
                self.say(
                    actor,
                    str(error)
                    if isinstance(error, WorkspaceError)
                    else "Кнопка устарела или данные некорректны. Откройте /history.",
                )


def safe_error_text(error: Exception) -> str:
    """Log diagnostic text without token-bearing URLs or credential-like strings."""
    text = re.sub(r"https?://\S+", "[URL]", str(error))
    text = re.sub(r"[A-Za-z0-9_\-]{32,}", "[redacted]", text)
    return text[:1500]


def run_shared(
    bot: Any, *, max_updates: int | None = None, stop_after_idle_seconds: int | None = None
) -> Any:
    with single_instance(connection_path().parent / "shared-bot.lock"):
        return _run_shared(
            bot, max_updates=max_updates, stop_after_idle_seconds=stop_after_idle_seconds
        )


def poll_durable_updates(
    telegram: Any, controller: SharedBot, journal: OfflineJournal, *, limit: int | None = None
) -> int:
    """Never acknowledge Telegram before the update is durable and handled."""
    pending = journal.pending_telegram_updates()
    if not pending:
        response = telegram.get_updates(offset=journal.telegram_offset())
        journal.receive_telegram_updates(response.get("result", []))
        pending = journal.pending_telegram_updates()
    handled = 0
    for update in pending:
        controller.handle(update)
        complete_update = getattr(controller, "complete_update", None)
        if callable(complete_update):
            complete_update(update)
        journal.mark_telegram_update_handled(int(update["update_id"]))
        handled += 1
        if limit is not None and handled >= limit:
            break
    return handled


def _run_shared(
    bot: Any, *, max_updates: int | None = None, stop_after_idle_seconds: int | None = None
) -> Any:
    from src.outgoing.telegram_bot import PollingResult

    client = WorkspaceClient()
    state = State(connection_path().parent / "shared-state.sqlite")
    offline = OfflineJournal(connection_path().parent / "offline")
    offline.initialize_telegram_offset(state.get("telegram-offset"))
    from src.app.gui_support import effective_outgoing_referent_recipients

    controller = SharedBot(
        bot.client,
        client,
        state,
        offline,
        status_log=bot._status_log,
        operator_ids=effective_outgoing_referent_recipients(bot.service.settings),
    )
    worker = DeliveryWorker(bot.service, client, state)
    offline_preparer = OfflinePreparationWorker(worker, offline)
    coordinator = OfflineCoordinator(client, offline)
    prefetch = OfflineSnapshotSeeder(client, offline)
    try:
        bot.client.set_my_commands(
            [
                {"command": "start", "description": "🏠 Открыть меню"},
                {"command": "new", "description": "📤 Новое исходящее письмо"},
                {"command": "sign", "description": "✍️ Подписать DOCX без отправки"},
                {"command": "history", "description": "📚 История отправленных писем"},
                {"command": "pending", "description": "📬 Согласование и черновики"},
                {"command": "cancel", "description": "🛑 Отмена текущего действия"},
            ]
        )
    except Exception as error:
        bot._status_log("workspace_commands_failed", error=type(error).__name__)
    done = threading.Event()
    authority_lock = RLock()
    worker_ready = [False]
    last_authority_mode: str | None = None
    last_authority_error: tuple[str, str] | None = None
    next_authority_log = 0.0

    def advance_authority() -> str:
        nonlocal last_authority_mode, last_authority_error, next_authority_log
        with authority_lock:
            try:
                mode = coordinator.tick()
                if mode == "replay":
                    mode = coordinator.replay_tick()
                if mode != last_authority_mode:
                    bot._status_log("workspace_authority_mode", mode=mode)
                    last_authority_mode = mode
                last_authority_error = None
                return mode
            except Exception as error:
                reason = (type(error).__name__, safe_error_text(error))
                if reason != last_authority_error or time.monotonic() >= next_authority_log:
                    bot._status_log("workspace_authority_failed", error=reason[0], detail=reason[1])
                    next_authority_log = time.monotonic() + 60
                last_authority_error = reason
                return "blocked"

    def maintain_authority() -> None:
        while not done.is_set():
            if worker_ready[0] or offline.authority_state() is not None:
                advance_authority()
            done.wait(_AUTHORITY_REFRESH_SECONDS)

    def seed_offline_views() -> None:
        last_error: tuple[str, str] | None = None
        next_log = 0.0
        while not done.is_set():
            try:
                worked = prefetch.tick()
                last_error = None
            except Exception as error:
                worked = False
                reason = (type(error).__name__, safe_error_text(error))
                if reason != last_error or time.monotonic() >= next_log:
                    bot._status_log(
                        "workspace_offline_prefetch_failed", error=reason[0], detail=reason[1]
                    )
                    next_log = time.monotonic() + 60
                last_error = reason
            done.wait(2 if worked else 10)

    def check_documents() -> None:
        last_error: tuple[str, str] | None = None
        next_log = 0.0
        while not done.is_set():
            authority_state = offline.authority_state()
            if authority_state is not None and authority_state["phase"] == "offline":
                try:
                    controller.check_offline_documents(bot.service.facsimile)
                except Exception as error:
                    reason = (type(error).__name__, safe_error_text(error))
                    if reason != last_error or time.monotonic() >= next_log:
                        bot._status_log(
                            "workspace_offline_preflight_failed", error=reason[0], detail=reason[1]
                        )
                        next_log = time.monotonic() + 60
                    last_error = reason
                done.wait(5)
                continue
            if authority_state is not None and authority_state["phase"] != "online":
                done.wait(5)
                continue
            try:
                worker.check_documents()
                last_error = None
            except Exception as error:
                reason = (type(error).__name__, safe_error_text(error))
                if reason != last_error or time.monotonic() >= next_log:
                    bot._status_log("workspace_preflight_failed", error=reason[0], detail=reason[1])
                    next_log = time.monotonic() + 60
                last_error = reason
            done.wait(5)

    def execute() -> None:
        attempts = 0
        next_sync = 0.0
        last_prepare_error: tuple[str, str] | None = None
        next_prepare_log = 0.0
        while not done.is_set():
            authority_state = offline.authority_state()
            if authority_state is not None and authority_state["phase"] == "offline":
                try:
                    offline_preparer.run_once()
                    offline_preparer.run_dispatch_once()
                    offline_preparer.run_send_once()
                    last_prepare_error = None
                except Exception as error:
                    reason = (type(error).__name__, safe_error_text(error))
                    if reason != last_prepare_error or time.monotonic() >= next_prepare_log:
                        bot._status_log(
                            "workspace_offline_prepare_failed",
                            error=reason[0],
                            detail=reason[1],
                        )
                        next_prepare_log = time.monotonic() + 60
                    last_prepare_error = reason
                done.wait(5)
                continue
            if not worker_ready[0]:
                if authority_state is not None and authority_state["phase"] != "online":
                    if advance_authority() not in {"legacy", "online"}:
                        done.wait(5)
                        continue
                    authority_state = offline.authority_state()
                    if authority_state is not None and authority_state["phase"] != "online":
                        done.wait(5)
                        continue
                if time.monotonic() < next_sync:
                    done.wait(1)
                    continue
                attempts += 1
                next_sync = time.monotonic() + 60
                try:
                    worker.bootstrap()
                except Exception as error:
                    bot._status_log(
                        "workspace_bootstrap_failed",
                        error=type(error).__name__,
                        detail=safe_error_text(error),
                        attempts=attempts,
                    )
                    continue
                worker_ready[0] = True
                next_sync = time.monotonic() + 60
                bot._status_log("workspace_bootstrap_completed", attempts=attempts)
            if advance_authority() not in {"legacy", "online"}:
                done.wait(5)
                continue
            try:
                worker.tick()
                if time.monotonic() >= next_sync:
                    # Advance before the attempt: a failed archive must not retry every tick.
                    next_sync = time.monotonic() + 60
                    worker.sync.run()
            except Exception as error:
                bot._status_log(
                    "workspace_worker_error",
                    error=type(error).__name__,
                    detail=safe_error_text(error),
                )
            done.wait(5)

    check_thread = threading.Thread(
        target=check_documents, name="workspace-document-checks", daemon=True
    )
    authority_thread = threading.Thread(
        target=maintain_authority, name="workspace-authority", daemon=True
    )
    prefetch_thread = threading.Thread(
        target=seed_offline_views, name="workspace-offline-prefetch", daemon=True
    )
    thread = threading.Thread(target=execute, name="workspace-executor", daemon=True)
    check_thread.start()
    authority_thread.start()
    prefetch_thread.start()
    thread.start()
    seen, handled = 0, 0
    idle = time.monotonic()
    try:
        while max_updates is None or seen < max_updates:
            authority_state = offline.authority_state()
            if last_authority_mode != "waiting" and (
                authority_state is None or authority_state["phase"] == "online"
            ):
                try:
                    controller.flush_delivery_confirmations()
                    controller.notifications()
                except Exception as error:
                    bot._status_log(
                        "workspace_notifications_failed",
                        error=type(error).__name__,
                        detail=safe_error_text(error),
                    )
            elif authority_state is not None and authority_state["phase"] == "offline":
                try:
                    controller.offline_notifications()
                except Exception as error:
                    bot._status_log(
                        "workspace_offline_notifications_failed",
                        error=type(error).__name__,
                        detail=safe_error_text(error),
                    )
            if last_authority_mode == "waiting":
                done.wait(1)
                continue
            try:
                completed = poll_durable_updates(
                    bot.client,
                    controller,
                    offline,
                    limit=max_updates - seen if max_updates is not None else None,
                )
                if completed:
                    seen += completed
                    handled += completed
                    idle = time.monotonic()
            except WorkspaceError as error:
                if error.retryable:
                    advance_authority()
                bot._status_log(
                    "workspace_poll_error",
                    error=type(error).__name__,
                    detail=safe_error_text(error),
                )
                done.wait(1 if error.retryable else 5)
            except Exception as error:
                bot._status_log(
                    "workspace_poll_error",
                    error=type(error).__name__,
                    detail=safe_error_text(error),
                )
                done.wait(5)
            if (
                stop_after_idle_seconds is not None
                and time.monotonic() - idle >= stop_after_idle_seconds
            ):
                break
    finally:
        done.set()
        thread.join(timeout=45)
        authority_thread.join(timeout=45)
        prefetch_thread.join(timeout=45)
        check_thread.join(timeout=5)
    return PollingResult("stopped", seen, handled, [])
