"""Physical compose operations, on the single workspace-executor thread only."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from email.utils import getaddresses
from pathlib import Path
from typing import Any

from .client import WorkspaceError

WEBMAIL_SENT_NOTICE = re.compile(
    r"^\s*(?:сообщение отправлено|письмо отправлено|message sent(?: successfully)?|"
    r"message has been sent|sent successfully)[.!]?\s*$",
    re.IGNORECASE,
)
EMAIL = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._%+-]*@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}")


def grouped_addresses(value: str) -> tuple[str, ...]:
    addresses = tuple(part.strip().casefold() for part in value.split(";"))
    if (
        not 2 <= len(addresses) <= 50
        or len(set(addresses)) != len(addresses)
        or any(not EMAIL.fullmatch(address) for address in addresses)
    ):
        raise WorkspaceError("Группа должна содержать от 2 до 50 разных почтовых адресов.")
    return addresses


@contextmanager
def prepare_only(service: Any):
    """Copy adapter flags temporarily; never change GUI configuration on disk."""
    exat = service.exat_compose.exat_send
    webmail = service.webmail_sender.webmail_send
    webmail_exat = service.webmail_sender.exat_send
    service.exat_compose.exat_send = {**exat, "allow_real_send": False}
    service.webmail_sender.webmail_send = {**webmail, "allow_real_send": False}
    service.webmail_sender.exat_send = {**webmail_exat, "allow_real_send": False}
    try:
        yield
    finally:
        service.exat_compose.exat_send = exat
        service.webmail_sender.webmail_send = webmail
        service.webmail_sender.exat_send = webmail_exat


def compose_identity(service: Any, row: Any) -> int | None:
    """Only reuse an exact prepared E-XAT window, never an arbitrary foreground window."""
    from pywinauto import Desktop
    from src.outgoing.exat_compose import (
        _active_or_latest_compose_window,
        _find_compose_recipient_control,
        _find_compose_subject_control,
    )

    window = _active_or_latest_compose_window(Desktop(backend="uia"))
    if window is None:
        return None

    def value(control: Any) -> str:
        if control is None:
            return ""
        return str(
            control.get_value() if hasattr(control, "get_value") else control.window_text()
        ).strip()

    subject = value(_find_compose_subject_control(window))
    recipient = value(_find_compose_recipient_control(window))
    expected = str(row["destination_address"]).strip()
    if ";" in expected:
        try:
            matches = grouped_addresses(recipient) == grouped_addresses(expected)
        except WorkspaceError:
            matches = False
    else:
        matches = recipient.casefold() == expected.casefold()
    if subject != str(row["subject"]).strip() or not matches:
        return None
    return int(window.handle)


def prepare_compose(service: Any, local_id: int) -> int | None:
    with prepare_only(service):
        service.retry_outgoing_send(local_id)
    row = service.database.get_outgoing_letter(local_id)
    if row["status"] not in {"exat_compose_prepared", "webmail_dry_run_prepared"}:
        detail = ""
        if row["destination_route"] == "exat":
            try:
                details = json.loads(row["dry_run_json"] or "{}")
                detail = str(details.get("exat_compose", {}).get("warning") or "")[:700]
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
        raise WorkspaceError(
            "Окно отправки не подготовлено полностью. Отправка остановлена."
            + (" Причина E-XAT: " + detail if detail else "")
        )
    return compose_identity(service, row) if row["destination_route"] == "exat" else None


@contextmanager
def mailing_exat_attachments(
    adapter: Any, approved: dict[Path, str],
) -> Iterator[Callable[[], None]]:
    from src.outgoing.exat_compose import _ascii_safe_attachment_name

    allowed = {path.resolve(): digest for path, digest in approved.items()}
    staged: dict[Path, Path] = {}
    outgoing = adapter.settings.get("outgoing", {}) or {}
    staging_root = Path(str(
        outgoing.get("staging_root") or r"C:\EXAT_ROBOT_MALUMOTLAR\chiquvchi_vaqtinchalik"
    )) / "exat_send" / "workspace-mailing"
    original = adapter._dialog_safe_attachment

    def matches(path: Path, digest: str) -> bool:
        if not path.is_file():
            return False
        with path.open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest() == digest

    def stage(attachment: Path) -> Path:
        source = attachment.resolve()
        digest = allowed.get(source)
        if digest is None:
            raise WorkspaceError("E-XAT получил файл вне утверждённого пакета рассылки.")
        content = source.read_bytes()
        if hashlib.sha256(content).hexdigest() != digest:
            raise WorkspaceError("Контрольная сумма файла рассылки для E-XAT изменилась.")
        # The legacy cache compares file sizes. Revisions can reuse the same official name.
        target = staging_root / digest / _ascii_safe_attachment_name(source)
        if not matches(target, digest):
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = target.with_suffix(".workspace-tmp")
            temporary.write_bytes(content)
            temporary.replace(target)
        staged[source] = target
        return target

    def verify_staged() -> None:
        if staged.keys() != allowed.keys() or any(
            not matches(staged[path], digest) for path, digest in allowed.items()
        ):
            raise WorkspaceError("Состав утверждённых вложений в E-XAT изменился.")

    adapter._dialog_safe_attachment = stage
    try:
        yield verify_staged
    finally:
        adapter._dialog_safe_attachment = original


def prepared_open(service: Any, row: Any, handle: int | None) -> bool:
    if row["destination_route"] == "webmail":
        return any(
            session.get("outgoing_id") == row["id"] and not session["page"].is_closed()
            for session in service.webmail_sender._manual_browser_sessions
        )
    return handle is not None and compose_identity(service, row) == handle


def _webmail_click_once(page: Any, row: Any, fence: Callable[[], None]) -> bool:
    # Roundcube keeps the combined addresses in the original field under the chip editor.
    fields = page.locator(
        "textarea#_to, input#_to, textarea#compose_to, input#compose_to, "
        "textarea[name='_to'], input[name='_to'], input[name='to'], "
        "#compose_to .recipient-input input"
    )
    address = str(row["destination_address"]).strip().casefold()
    grouped = ";" in address
    expected = sorted(grouped_addresses(address)) if grouped else [address]
    values = [field.input_value().strip().rstrip(",") for field in fields.all()]
    recipients = [
        sorted(
            mailbox.casefold()
            for _, mailbox in getaddresses([value.replace(";", ",") if grouped else value])
        )
        for value in values
        if value
    ]
    if not recipients or any(field != expected for field in recipients):
        raise WorkspaceError("Получатели Webmail отличаются от утверждённого списка.")
    copies = page.locator(
        "input:is(#_cc, #_bcc, #compose_cc, #compose_bcc, [name='_cc'], [name='_bcc'], "
        "[name='cc'], [name='bcc']), "
        "textarea:is(#_cc, #_bcc, #compose_cc, #compose_bcc, [name='_cc'], [name='_bcc']), "
        ":is(#compose_cc, #compose_bcc) .recipient-input input"
    )
    if any(field.input_value().strip() for field in copies.all()):
        raise WorkspaceError("Webmail содержит дополнительных получателей копии письма.")
    controls = page.locator(
        "#compose-content .formbuttons button[onclick*=\"rcmail.command('send',\"], "
        "[data-command='send'], #compose-send, #rcmbtn-send, "
        "#messagetoolbar .send, a.command-send, button.command-send"
    ).all()
    for role in ("button", "link"):
        controls += page.get_by_role(role, name=re.compile(r"^(Отправить|Send)$", re.I)).all()
    button = next(
        (control for control in controls if control.is_visible() and control.is_enabled()), None
    )
    if button is None:
        raise WorkspaceError(
            "Кнопка отправки Roundcube не найдена или недоступна. Отправка не начиналась."
        )
    if _webmail_confirmation(page).is_visible():
        raise WorkspaceError("Webmail уже показывает подтверждение другой отправки.")
    button.click(trial=True, timeout=10000)
    fence()
    button.click(timeout=10000)
    return True


def _webmail_confirmation(page: Any) -> Any:
    return page.locator("[role='alert']:is(.confirmation, .alert-success):visible").filter(
        has_text=WEBMAIL_SENT_NOTICE,
    ).first


def _wait_for_webmail_confirmation(adapter: Any, page: Any) -> bool:
    # Leaving the compose page can also mean a lost session or a server error.
    timeout = adapter.webmail_send.get(
        "send_complete_timeout_ms", adapter.webmail_send.get("send_wait_timeout_ms", 20000)
    )
    _webmail_confirmation(page).wait_for(state="visible", timeout=max(1, int(timeout)))
    return True


def _exat_click_once(
    desktop: Any,
    window: Any,
    warnings: list[str],
    handle: int | None,
    fence: Callable[[], None],
    timeout: object,
    *,
    expected_recipients: str | None = None,
) -> tuple[bool, str | None, int, bool]:
    from src.outgoing.exat_compose import (
        _click_control_body,
        _click_window_ok,
        _find_send_button,
        _positive_float,
        _post_send_contacts_windows,
        _wait_for_exat_send_outcome,
    )

    if handle is None or int(window.handle) != handle:
        raise WorkspaceError("Окно E-XAT изменилось перед отправкой.")
    if _post_send_contacts_windows():
        raise WorkspaceError("Перед отправкой E-XAT закройте окно выбора контактов.")
    button = _find_send_button(window)
    if button is None:
        return False, None, 0, False
    rectangle = str(button.rectangle())
    if expected_recipients is not None:
        from src.outgoing.exat_compose import _compose_group_matches

        if not _compose_group_matches(window, expected_recipients):
            raise WorkspaceError("Получатели E-XAT отличаются от утверждённого списка.")
    fence()
    _click_control_body(button)
    outcome, error = _wait_for_exat_send_outcome(
        desktop, handle, timeout_seconds=_positive_float(timeout, 3.0)
    )
    if outcome == "server_error" and error is not None:
        _click_window_ok(error)
    if outcome != "closed":
        warnings.append("E-XAT did not confirm the single send attempt.")
    return outcome == "closed", rectangle, 1, outcome == "server_error"


@contextmanager
def guarded_send(
    service: Any,
    row: Any,
    handle: int | None,
    fence: Callable[[], None],
    *,
    single_attempt: bool = False,
    grouped: bool = False,
):
    """Run the final check inside the adapter's GUI lock, immediately before sending."""
    webmail = row["destination_route"] == "webmail"
    adapter = service.webmail_sender if webmail else service.exat_compose
    original = adapter.click_prepared_send

    def click(local_id: int, **kwargs: Any):
        if local_id != row["id"] or not prepared_open(service, row, handle):
            raise WorkspaceError("Подготовленное окно изменилось. Отправка остановлена.")
        if not single_attempt:
            fence()
            return original(local_id, **kwargs)

        def before_click() -> None:
            if not prepared_open(service, row, handle):
                raise WorkspaceError("Подготовленное окно изменилось. Отправка остановлена.")
            fence()

        invoked = False

        def once() -> None:
            nonlocal invoked
            if invoked:
                raise WorkspaceError("Повторное нажатие заблокировано. Сверьте журнал.")
            before_click()
            invoked = True

        if webmail:
            original_click = adapter._click_send
            original_wait = adapter._wait_for_send_completion
            original_group_wait = adapter._wait_for_group_send_completion if grouped else None

            def wait_for_confirmation(page: Any) -> bool:
                return _wait_for_webmail_confirmation(adapter, page)

            adapter._click_send = lambda page: _webmail_click_once(page, row, once)
            adapter._wait_for_send_completion = wait_for_confirmation
            if grouped:
                adapter._wait_for_group_send_completion = wait_for_confirmation
            try:
                return original(local_id, **kwargs)
            finally:
                adapter._click_send = original_click
                adapter._wait_for_send_completion = original_wait
                if grouped:
                    adapter._wait_for_group_send_completion = original_group_wait
        original_click = adapter._click_send_with_result_guard

        def click_exat(
            desktop: Any,
            window: Any,
            warnings: list[str],
            *,
            expected_recipients: str | None = None,
        ):
            # Legacy click_prepared_send ORs this cached flag with the current result.
            adapter._last_send_clicked = False
            if grouped and expected_recipients != row["destination_address"]:
                raise WorkspaceError("Получатели E-XAT отличаются от утверждённого списка.")
            return _exat_click_once(
                desktop,
                window,
                warnings,
                handle,
                once,
                adapter.exat_send.get("send_result_wait_seconds"),
                expected_recipients=expected_recipients,
            )

        adapter._click_send_with_result_guard = click_exat
        if grouped:
            kwargs["expected_recipients"] = row["destination_address"]
        try:
            return original(local_id, **kwargs)
        finally:
            adapter._click_send_with_result_guard = original_click

    adapter.click_prepared_send = click
    try:
        yield
    finally:
        adapter.click_prepared_send = original


def close_prepared(service: Any, row: Any, handle: int | None) -> dict[str, Any]:
    local_id = int(row["id"])
    with service.automation.gui_lock(
        operation="workspace_close_prepared",
        priority=True,
        extra={"outgoing_id": local_id},
        timeout_seconds=45,
    ):
        if row["destination_route"] == "webmail":
            result = service.webmail_sender.cancel_prepared_send(local_id)
        else:
            from pywinauto import Desktop
            from src.outgoing.exat_compose import _active_or_latest_compose_window

            window = _active_or_latest_compose_window(Desktop(backend="uia"))
            if window is None:
                result = {"status": "not_open"}
            elif prepared_open(service, row, handle):
                result = service.exat_compose.cancel_prepared_send(
                    local_id, logs_root=service.diagnostics_root
                )
            else:
                raise WorkspaceError(
                    "Открытое окно E-XAT не соответствует ожидаемому письму. "
                    "Закройте окно вручную и повторите действие."
                )
        if result["status"] not in {"not_open", "cancelled", "cancelled_with_warnings"}:
            raise WorkspaceError(
                "Закрытие подготовленного письма не завершено. Проверьте окно E-XAT/Webmail."
            )
    service._clear_manual_send_hold(local_id)
    return result
