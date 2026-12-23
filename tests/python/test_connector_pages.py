"""HTML form, consent-state and escaping regressions without a browser or database."""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta, timezone
from html.parser import HTMLParser
from uuid import UUID

import pytest

from yuksalish_api.connector import pages
from yuksalish_api.connector.contracts import (
    ACTION_SCOPES,
    ALL_SCOPES,
    EXTRA_READ_SCOPES,
    MODULE_READ_SCOPES,
    SCOPE_LABELS,
)
from yuksalish_api.connector.pages import (
    GrantView,
    account_page,
    consent_page,
    document,
    login_page,
)

REQUEST_ID = UUID("b656ed1f-5962-455d-a9de-5226c49cb008")
GRANT_ID = UUID("487cc7aa-dbe7-4ff0-96f3-61db2ce158da")


@dataclass
class Form:
    attributes: dict[str, str | None]
    inputs: list[dict[str, str | None]] = field(default_factory=list)


class Parsed(HTMLParser):
    def __init__(self, markup: str) -> None:
        super().__init__(convert_charrefs=True)
        self.forms: list[Form] = []
        self.elements: list[tuple[str, dict[str, str | None]]] = []
        self.text: list[str] = []
        self._form: Form | None = None
        self.feed(markup)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        self.elements.append((tag, attributes))
        if tag == "form":
            self._form = Form(attributes)
            self.forms.append(self._form)
        elif tag == "input" and self._form:
            self._form.inputs.append(attributes)

    def handle_endtag(self, tag: str) -> None:
        if tag == "form":
            self._form = None

    def handle_data(self, data: str) -> None:
        self.text.append(data)


def render_consent(scopes: list[str], **kwargs: str) -> Parsed:
    return Parsed(
        consent_page(
            full_name=kwargs.get("full_name", "Test Employee"),
            csrf=kwargs.get("csrf", "synthetic-nonce"),
            request_id=REQUEST_ID,
            scopes=scopes,
            redirect_uri=kwargs.get("redirect_uri", "https://claude.ai/api/mcp/auth_callback"),
        )
    )


@pytest.mark.parametrize("request_id", [None, REQUEST_ID])
def test_login_preserves_form_contract_and_optional_totp(request_id: UUID | None) -> None:
    parsed = Parsed(login_page('nonce<&"', request_id))
    assert len(parsed.forms) == 1
    form = parsed.forms[0]
    assert form.attributes["action"] == "/connector/login"
    assert form.attributes["method"] == "post"
    inputs = {element["name"]: element for element in form.inputs}
    assert set(inputs) == {"csrf", "requestId", "username", "password", "totp"}
    assert inputs["csrf"]["value"] == 'nonce<&"'
    assert inputs["requestId"]["value"] == (str(request_id) if request_id else "")
    assert inputs["username"]["autocomplete"] == "username"
    assert "required" in inputs["username"]
    assert inputs["password"]["type"] == "password"
    assert inputs["password"]["autocomplete"] == "current-password"
    assert "required" in inputs["password"]
    assert inputs["totp"]["pattern"] == "[0-9]{6}"
    assert inputs["totp"]["autocomplete"] == "one-time-code"
    assert "required" not in inputs["totp"]


def test_consent_all_optional_reads_and_actions_start_unchecked() -> None:
    parsed = render_consent(sorted(ALL_SCOPES))
    form = parsed.forms[0]
    assert form.attributes["method"] == "post"
    assert form.attributes["action"] == f"/connector/approve/{REQUEST_ID}"
    assert form.inputs[0] == {"type": "hidden", "name": "csrf", "value": "synthetic-nonce"}
    checkboxes = {
        element["value"]: element for element in form.inputs if element["name"] == "scope"
    }
    assert set(checkboxes) == ALL_SCOPES
    optional = set(MODULE_READ_SCOPES) | set(EXTRA_READ_SCOPES) | set(ACTION_SCOPES)
    for scope, element in checkboxes.items():
        assert ("checked" in element) == (scope not in optional), scope
        assert element["type"] == "checkbox"
    assert len([tag for tag, _ in parsed.elements if tag == "fieldset"]) == 3
    text = " ".join(parsed.text)
    for label in SCOPE_LABELS.values():
        assert label in text


def test_consent_renders_only_requested_scopes_with_full_explanations() -> None:
    requested = ["workspace.projects.write", "workspace.identity.read"]
    parsed = render_consent(requested)
    values = [item["value"] for item in parsed.forms[0].inputs if item["name"] == "scope"]
    assert set(values) == set(requested)
    assert len(values) == 2
    assert SCOPE_LABELS[requested[0]] in parsed.text
    assert len([tag for tag, _ in parsed.elements if tag == "fieldset"]) == 2
    assert ("a", {"href": "/connector/account"}) in parsed.elements


def test_consent_escapes_employee_callback_csrf_and_scope_labels(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    injected = '<img src=x onerror="alert(1)"> & Employee'
    scope = "workspace.projects.write"
    monkeypatch.setitem(pages.SCOPE_LABELS, scope, injected)
    parsed = render_consent(
        [scope],
        full_name=injected,
        csrf='"><input name="injected" value="1',
        redirect_uri='https://claude.ai"><script>alert(1)</script>/callback',
    )
    assert injected in parsed.text
    assert parsed.forms[0].inputs[0]["value"] == '"><input name="injected" value="1'
    assert len(parsed.forms[0].inputs) == 2
    assert not {"img", "script"} & {tag for tag, _ in parsed.elements}
    assert not any(name.startswith("on") for _, attrs in parsed.elements for name in attrs)
    assert [attrs["href"] for tag, attrs in parsed.elements if tag == "a"] == ["/connector/account"]


@pytest.mark.parametrize("redirect_uri", ["javascript:alert(1)", "//claude.ai/callback"])
def test_callback_is_display_only_and_cannot_become_an_unsafe_link(redirect_uri: str) -> None:
    parsed = render_consent(["workspace.tasks.read"], redirect_uri=redirect_uri)
    destinations = [attrs["href"] for tag, attrs in parsed.elements if tag == "a"]
    assert destinations == ["/connector/account"]
    assert not any(tag == "script" for tag, _ in parsed.elements)


def test_account_lists_actual_rights_expiry_and_existing_post_actions() -> None:
    expiry = datetime(2027, 1, 15, 15, 30, tzinfo=timezone(timedelta(hours=5)))
    rights = ("workspace.tasks.read", "workspace.calendar.write", "offline_access")
    parsed = Parsed(
        account_page(
            full_name="Test Employee",
            csrf='csrf<&"',
            connections=[GrantView(id=GRANT_ID, scopes=rights, expires_at=expiry)],
        )
    )
    assert [form.attributes for form in parsed.forms] == [
        {"method": "post", "action": f"/connector/grants/{GRANT_ID}/revoke"},
        {"method": "post", "action": "/connector/logout"},
    ]
    for form in parsed.forms:
        assert form.inputs == [{"type": "hidden", "name": "csrf", "value": 'csrf<&"'}]
    assert ("time", {"datetime": "2027-01-15T10:30:00+00:00"}) in parsed.elements
    assert "15.01.2027, 10:30 UTC" in " ".join(parsed.text)
    for scope in rights:
        assert SCOPE_LABELS[scope] in parsed.text
    assert SCOPE_LABELS["workspace.payments.write"] not in parsed.text
    assert not any(attrs.get("type") == "checkbox" for _, attrs in parsed.elements)


def test_empty_account_has_no_revoke_form_or_connected_claim() -> None:
    parsed = Parsed(account_page(full_name="Test Employee", csrf="nonce", connections=[]))
    assert len(parsed.forms) == 1
    assert parsed.forms[0].attributes["action"] == "/connector/logout"
    assert "Активных подключений нет" in parsed.text
    assert not any(tag in {"article", "time"} for tag, _ in parsed.elements)


def test_account_escapes_identity_and_stored_permission_labels(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    injected = '<script>alert("account")</script>'
    monkeypatch.setitem(pages.SCOPE_LABELS, "workspace.tasks.read", injected)
    parsed = Parsed(
        account_page(
            full_name=injected,
            csrf="nonce",
            connections=[
                GrantView(
                    id=GRANT_ID,
                    scopes=("workspace.tasks.read",),
                    expires_at=datetime(2027, 1, 1, tzinfo=UTC),
                )
            ],
        )
    )
    assert injected in parsed.text
    assert not any(tag == "script" for tag, _ in parsed.elements)


def test_document_preserves_trusted_body_but_escapes_page_title() -> None:
    rendered = document(login_page("nonce"), title='<img src=x onerror="alert(1)">')
    parsed = Parsed(rendered)
    assert ("html", {"lang": "ru"}) in parsed.elements
    assert ("meta", {"name": "viewport", "content": "width=device-width, initial-scale=1"}) in (
        parsed.elements
    )
    assert len(parsed.forms) == 1
    assert not any(tag in {"img", "script"} for tag, _ in parsed.elements)
    assert not any(name.startswith("on") for _, attrs in parsed.elements for name in attrs)
