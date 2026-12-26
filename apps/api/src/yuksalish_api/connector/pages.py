# ruff: noqa: RUF001 - Russian user-facing connector text is intentional.
"""Pure HTML presentation for the connector's existing browser OAuth flow."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from html import escape
from urllib.parse import urlsplit
from uuid import UUID

from .contracts import ACTION_SCOPES, EXTRA_READ_SCOPES, MODULE_READ_SCOPES, SCOPE_LABELS

_STYLE = """
@font-face {
  font-family: Inter; src: url('/connector/InterVariable.woff2') format('woff2');
  font-weight: 100 900; font-style: normal; font-display: swap;
}
:root {
  color-scheme: light dark;
  --ws-canvas: #f1f5f8; --ws-surface: #fff; --ws-muted-surface: #f5f8fa;
  --ws-field: #eaf0f4; --ws-text: #293a55; --ws-muted: #53677b;
  --ws-link: #006779; --ws-selected: #e0f2f5; --ws-button: #293a55;
  --ws-button-text: #fff; --ws-danger: #a5253d; --ws-danger-surface: #fbedef;
  font: 14px/1.5 Inter, 'Segoe UI', sans-serif;
  color: var(--ws-text); background: var(--ws-canvas);
}
* { box-sizing: border-box; }
body { margin: 0; min-width: 0; }
button, input { font: inherit; }
button, a, input { -webkit-tap-highlight-color: transparent; }
a { color: var(--ws-link); text-underline-offset: 4px; }
a:hover { text-decoration-thickness: 2px; }
:is(button, a, input):focus-visible {
  outline: 3px solid var(--ws-link); outline-offset: 3px;
}
h1, h2, h3, p { margin: 0; }
h1 { font-size: 28px; line-height: 1.25; font-weight: 500; }
h2, legend { font-size: 18px; line-height: 1.4; font-weight: 500; }
h3 { font-size: 16px; line-height: 1.5; font-weight: 500; }
strong { font-weight: 500; }
small { font-size: 12px; line-height: 1.5; }
button {
  min-height: 44px; padding: 12px 20px; border: 0; border-radius: 12px;
  color: var(--ws-button-text); background: var(--ws-button); cursor: pointer;
  font-weight: 500; text-align: center;
}
button:hover { filter: brightness(1.12); }
button:active { filter: brightness(.96); }
.connector-shell { width: min(1160px, 100%); margin-inline: auto; padding: 32px; }
.brand { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 40px; }
.brand-name { font-size: 18px; font-weight: 600; }
.brand-context { color: var(--ws-muted); }
.page-layout { display: grid; grid-template-columns: 264px minmax(0, 1fr); gap: 40px; }
.page-context { align-self: start; position: sticky; top: 32px; display: grid; gap: 24px; }
.relationship {
  display: grid; grid-template-columns: minmax(0, 1fr) 24px minmax(0, 1fr);
  align-items: center; gap: 8px; padding: 20px 16px;
  border-radius: 16px; background: var(--ws-selected);
}
.relationship-name { font-size: 16px; font-weight: 500; }
.relationship small { display: block; color: var(--ws-muted); margin-top: 4px; }
.relationship-arrow { color: var(--ws-link); font-size: 24px; text-align: center; }
.context-copy { display: grid; gap: 8px; }
.context-copy p, .page-intro, .section-copy, .field-help, .footer-copy {
  color: var(--ws-muted);
}
.context-meta { display: grid; gap: 16px; margin: 0; }
.context-meta div { display: grid; gap: 4px; }
.context-meta dt { color: var(--ws-muted); font-size: 12px; }
.context-meta dd { margin: 0; overflow-wrap: anywhere; }
.page-content { min-width: 0; display: grid; align-content: start; gap: 24px; }
.page-heading { display: grid; gap: 8px; }
.page-intro { max-width: 56ch; }
.surface { padding: 24px; border-radius: 20px; background: var(--ws-surface); }
.login-form { display: grid; gap: 24px; }
.field { display: grid; gap: 8px; }
.field-label { font-weight: 500; }
.field input {
  width: 100%; min-width: 0; min-height: 48px; padding: 12px 16px;
  border: 0; border-radius: 12px; color: var(--ws-text); background: var(--ws-field);
}
.field input[autocomplete=one-time-code] { font-variant-numeric: tabular-nums; }
.field-help { font-size: 12px; }
.login-footer { display: grid; gap: 12px; }
.login-footer button { justify-self: start; min-width: 144px; }
.consent-form { display: grid; gap: 24px; }
.permission-group { min-width: 0; margin: 0; padding: 24px; border: 0; }
.permission-group legend { float: left; width: 100%; padding: 0; margin-bottom: 4px; }
.section-copy { clear: both; margin-bottom: 16px; }
.permission-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.permission {
  display: flex; align-items: flex-start; gap: 12px; min-width: 0;
  padding: 16px; border-radius: 12px; background: var(--ws-muted-surface); cursor: pointer;
}
.permission:hover { background: var(--ws-field); }
.permission:has(input:checked) { background: var(--ws-selected); }
.permission input {
  flex: none; width: 20px; height: 20px; margin: 0; margin-top: 2px;
  accent-color: var(--ws-link); cursor: pointer;
}
.permission-copy { display: grid; gap: 4px; min-width: 0; overflow-wrap: anywhere; }
.permission-title { font-weight: 500; }
.permission-description { color: var(--ws-muted); font-size: 13px; line-height: 1.5; }
.session-group .permission-list { grid-template-columns: 1fr; }
.form-footer { display: grid; gap: 16px; }
.footer-copy { font-size: 13px; }
.footer-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 12px 20px; }
.footer-actions a { display: inline-flex; align-items: center; min-height: 44px; }
.connection-list { display: grid; gap: 16px; }
.connection { display: grid; gap: 20px; }
.connection-heading { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.connection-heading p { color: var(--ws-muted); margin-top: 4px; font-size: 12px; }
.connection-heading time { font-variant-numeric: tabular-nums; }
.rights-group { display: grid; gap: 8px; }
.rights-group h3 { font-size: 14px; }
.rights-list { display: grid; gap: 8px; margin: 0; padding-left: 20px; }
.rights-list li { padding-left: 4px; color: var(--ws-muted); overflow-wrap: anywhere; }
.revoke { justify-self: start; color: var(--ws-danger); background: var(--ws-danger-surface); }
.quiet-button { color: var(--ws-text); background: var(--ws-field); }
.empty-state { display: grid; gap: 8px; padding-block: 32px; }
.empty-state p { color: var(--ws-muted); max-width: 48ch; }
.account-footer { display: grid; gap: 12px; justify-items: start; }
@media (prefers-color-scheme: dark) {
  :root {
    --ws-canvas: #141a21; --ws-surface: #1b232e; --ws-muted-surface: #222d39;
    --ws-field: #2c3948; --ws-text: #ecf1f7; --ws-muted: #b2bfcd;
    --ws-link: #7bd1df; --ws-selected: #243e48; --ws-button: #ecf1f7;
    --ws-button-text: #293a55; --ws-danger: #ffb3bf; --ws-danger-surface: #422b34;
  }
}
@media (max-width: 900px) {
  .connector-shell { padding: 24px; }
  .brand { margin-bottom: 32px; }
  .page-layout { grid-template-columns: 220px minmax(0, 1fr); gap: 24px; }
  .permission-list { grid-template-columns: 1fr; }
}
@media (max-width: 680px) {
  .connector-shell { padding: 16px; }
  .brand { margin-bottom: 24px; }
  .brand-context { font-size: 12px; }
  .page-layout { grid-template-columns: minmax(0, 1fr); gap: 24px; }
  .page-context { position: static; gap: 16px; }
  .relationship { padding: 16px; }
  .context-copy { display: none; }
  .context-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .surface, .permission-group { padding: 20px; border-radius: 16px; }
  .page-content { gap: 20px; }
  h1 { font-size: 24px; }
  .permission { padding: 12px; }
  .form-footer { gap: 12px; }
  .footer-actions { align-items: stretch; flex-direction: column; gap: 4px; }
  .footer-actions a { justify-content: center; text-align: center; }
}
@media (max-width: 360px) {
  .connector-shell { padding: 12px; }
  .surface, .permission-group { padding: 16px; }
  .context-meta { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .brand { gap: 4px 8px; }
}
@media (forced-colors: active) {
  .permission input { forced-color-adjust: auto; }
  .field input, button { border: 1px solid ButtonText; }
  .permission:has(input:checked) { outline: 1px solid Highlight; }
  .relationship-arrow { color: LinkText; }
}
"""

_SCOPE_TITLES = {
    "workspace.identity.read": "Мой аккаунт",
    "workspace.tasks.read": "Задачи",
    "workspace.decisions.read": "Ожидающие решения",
    "workspace.overview.read": "Сводка",
    "workspace.calendar.read": "Мои встречи",
    "workspace.payments.read": "Оплаты",
    "workspace.projects.read": "Проекты",
    "workspace.referent.read": "AI Referent",
    "workspace.referent.signatures.read": "Письма на подпись",
    "workspace.referent.signatures.content.read": "Оригиналы писем на подпись",
    "workspace.reports.monthly.read": "Месячные отчёты",
    "workspace.reports.annual.read": "Годовые отчёты",
    "workspace.hisobot.read": "AI Hisobot",
    "workspace.messenger.read": "Чаты и сообщения",
    "workspace.trips.read": "Командировки",
    "workspace.leaves.read": "Отпуска",
    "workspace.grants.read": "Гранты",
    "workspace.calendar.events.read": "Общий календарь",
    "workspace.people.read": "Сотрудники",
    "workspace.tasks.write": "Задачи",
    "workspace.tasks.deadlines.write": "Сроки задач",
    "workspace.payments.write": "Оплаты",
    "workspace.messenger.write": "Сообщения",
    "workspace.absences.write": "Отсутствия",
    "workspace.leaves.write": "Отпуска",
    "workspace.trips.write": "Командировки",
    "workspace.referent.write": "AI Referent",
    "workspace.mail.send": "Моя почта",
    "workspace.projects.write": "Проекты",
    "workspace.grants.write": "Гранты",
    "workspace.calendar.write": "Календарь",
    "offline_access": "Срок подключения",
}


@dataclass(frozen=True, slots=True)
class GrantView:
    """Persisted active grant, selected and authorized by the caller."""

    id: UUID
    scopes: tuple[str, ...]
    expires_at: datetime


def document(body: str, *, title: str = "Подключение Claude") -> str:
    """Wrap trusted renderer markup; all external values are escaped by page functions."""
    return (
        '<!doctype html><html lang="ru"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f"<title>{escape(title)} · Yuksalish Workspace</title><style>{_STYLE}</style>"
        '</head><body><main class="connector-shell">'
        '<header class="brand"><span class="brand-name">Yuksalish Workspace</span>'
        '<span class="brand-context">Подключение Claude</span></header>'
        f"{body}</main></body></html>"
    )


def _context(*, full_name: str | None = None, redirect_uri: str | None = None) -> str:
    metadata = ""
    if full_name is not None:
        metadata += f"<div><dt>Ваш аккаунт</dt><dd>{escape(full_name)}</dd></div>"
    if redirect_uri is not None:
        host = urlsplit(redirect_uri).netloc
        metadata += f"<div><dt>Возврат в Claude</dt><dd>{escape(host)}</dd></div>"
    return (
        '<aside class="page-context" aria-label="Контекст подключения">'
        '<div class="relationship" aria-label="Доступ Claude к Workspace">'
        '<div><span class="relationship-name">Workspace</span><small>Ваши данные</small></div>'
        '<span class="relationship-arrow" aria-hidden="true">→</span>'
        '<div><span class="relationship-name">Claude</span><small>Ваш помощник</small></div>'
        '</div><div class="context-copy"><h2>Рабочий контекст для Claude</h2>'
        '<p>Задачи, встречи и рабочие процессы в пределах вашего доступа в Workspace.</p>'
        '</div>'
        + (f'<dl class="context-meta">{metadata}</dl>' if metadata else "")
        + "</aside>"
    )


def _hidden_csrf(csrf: str) -> str:
    return f'<input type="hidden" name="csrf" value="{escape(csrf)}">'


def login_page(csrf: str, request_id: UUID | None = None) -> str:
    """Render login without changing the pre-login nonce or authorization request."""
    intro = (
        "Войдите в рабочий аккаунт. На следующем шаге выберите, что разрешить Claude."
        if request_id
        else "Войдите в рабочий аккаунт, чтобы управлять доступом Claude к Workspace."
    )
    return (
        '<div class="page-layout">'
        + _context()
        + '<section class="page-content" aria-labelledby="page-title">'
        '<div class="page-heading"><h1 id="page-title">Вход в Workspace</h1>'
        f'<p class="page-intro">{intro}</p></div>'
        '<form class="surface login-form" method="post" action="/connector/login">'
        + _hidden_csrf(csrf)
        + f'<input type="hidden" name="requestId" value="{request_id or ""}">'
        '<label class="field"><span class="field-label">Логин</span>'
        '<input name="username" required autocomplete="username" autocapitalize="none" '
        'spellcheck="false"></label>'
        '<label class="field"><span class="field-label">Пароль</span>'
        '<input name="password" type="password" required autocomplete="current-password"></label>'
        '<div class="field"><label class="field-label" for="totp">Код 2FA</label>'
        '<input id="totp" name="totp" inputmode="numeric" pattern="[0-9]{6}" '
        'autocomplete="one-time-code" aria-describedby="totp-help">'
        '<p class="field-help" id="totp-help">Заполните, если для аккаунта настроена '
        'двухфакторная аутентификация</p></div>'
        '<div class="login-footer"><button type="submit">Войти</button>'
        '<p class="footer-copy">Вход сам по себе не даёт Claude доступ к вашим данным</p>'
        '</div></form></section></div>'
    )


def _permission(scope: str) -> str:
    optional = scope in MODULE_READ_SCOPES or scope in ACTION_SCOPES or scope in EXTRA_READ_SCOPES
    checked = "" if optional else " checked"
    label = SCOPE_LABELS[scope]
    title = _SCOPE_TITLES.get(scope, label)
    return (
        '<label class="permission">'
        f'<input type="checkbox" name="scope" value="{escape(scope)}"{checked}>'
        f'<span class="permission-copy"><span class="permission-title">{escape(title)}</span>'
        f'<span class="permission-description">{escape(label)}</span></span></label>'
    )


def _permission_group(title: str, description: str, scopes: Sequence[str]) -> str:
    if not scopes:
        return ""
    return (
        '<fieldset class="surface permission-group'
        + (' session-group' if scopes == ["offline_access"] else "")
        + f'"><legend>{title}</legend><p class="section-copy">{description}</p>'
        '<div class="permission-list">'
        + "".join(_permission(scope) for scope in scopes)
        + "</div></fieldset>"
    )


def consent_page(
    *,
    full_name: str,
    csrf: str,
    request_id: UUID,
    scopes: Sequence[str],
    redirect_uri: str,
) -> str:
    """Render only requested scopes; optional reads and all actions start unselected."""
    read = [scope for scope in scopes if scope not in ACTION_SCOPES and scope != "offline_access"]
    actions = [scope for scope in scopes if scope in ACTION_SCOPES]
    session = [scope for scope in scopes if scope == "offline_access"]
    return (
        '<div class="page-layout">'
        + _context(full_name=full_name, redirect_uri=redirect_uri)
        + '<section class="page-content" aria-labelledby="page-title">'
        '<div class="page-heading"><h1 id="page-title">Доступ Claude к Workspace</h1>'
        '<p class="page-intro">Проверьте список и оставьте только нужные разрешения. '
        'Выбранные данные будут передаваться в Claude.</p></div>'
        f'<form class="consent-form" method="post" action="/connector/approve/{request_id}">'
        + _hidden_csrf(csrf)
        + _permission_group(
            "Чтение данных", "Claude увидит только то, что доступно вам в Workspace", read
        )
        + _permission_group(
            "Действия от вашего имени",
            "Выключены по умолчанию. Включите отдельно те, которые хотите поручать Claude",
            actions,
        )
        + _permission_group("Подключение", "Повторный вход и срок доступа", session)
        + '<footer class="surface form-footer"><p class="footer-copy">'
        'При выполнении действий сохраняются ваши обычные права, согласования и подписи Workspace. '
        'Доступ можно отозвать в любой момент в разделе «Мои подключения».</p>'
        '<div class="footer-actions"><button type="submit">Разрешить выбранный доступ</button>'
        '<a href="/connector/account">Не подключать</a></div></footer>'
        '</form></section></div>'
    )


def _rights(title: str, scopes: Sequence[str]) -> str:
    if not scopes:
        return ""
    return (
        f'<section class="rights-group"><h3>{title}</h3><ul class="rights-list">'
        + "".join(f"<li>{escape(SCOPE_LABELS[scope])}</li>" for scope in scopes)
        + "</ul></section>"
    )


def _connection(connection: GrantView, csrf: str) -> str:
    expiry = connection.expires_at.astimezone(UTC)
    reads = [scope for scope in connection.scopes if scope not in ACTION_SCOPES]
    actions = [scope for scope in connection.scopes if scope in ACTION_SCOPES]
    return (
        '<article class="surface connection"><header class="connection-heading">'
        '<div><h2>Claude</h2><p>Доступ к Yuksalish Workspace</p></div>'
        f'<p>Действует до <time datetime="{escape(expiry.isoformat())}">'
        f'{expiry:%d.%m.%Y, %H:%M} UTC</time></p></header>'
        + _rights("Чтение и подключение", reads)
        + _rights("Действия от вашего имени", actions)
        + f'<form method="post" action="/connector/grants/{connection.id}/revoke">'
        + _hidden_csrf(csrf)
        + '<button class="revoke" type="submit">Отозвать доступ</button></form></article>'
    )


def account_page(*, full_name: str, csrf: str, connections: Sequence[GrantView]) -> str:
    """Render actual caller-supplied grants without inferring a connected state."""
    logout_help = (
        "Выход завершает вход в этот кабинет. Чтобы отключить Claude, отзовите его доступ выше."
        if connections
        else "Выход завершает вход в этот кабинет"
    )
    content = (
        '<div class="connection-list">'
        + "".join(_connection(connection, csrf) for connection in connections)
        + "</div>"
        if connections
        else '<div class="surface empty-state"><h2>Активных подключений нет</h2>'
        '<p>Сейчас у Claude нет доступа через это подключение. Чтобы подключить Workspace, '
        'начните подключение в Claude и выберите разрешения.</p></div>'
    )
    return (
        '<div class="page-layout">'
        + _context(full_name=full_name)
        + '<section class="page-content" aria-labelledby="page-title">'
        '<div class="page-heading"><h1 id="page-title">Мои подключения</h1>'
        '<p class="page-intro">Проверьте выданные права или отзовите доступ приложения.</p></div>'
        + content
        + '<footer class="account-footer"><form method="post" action="/connector/logout">'
        + _hidden_csrf(csrf)
        + '<button class="quiet-button" type="submit">Выйти из аккаунта</button></form>'
        f'<p class="footer-copy">{logout_help}</p></footer></section></div>'
    )
