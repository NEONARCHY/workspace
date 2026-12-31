"""Read-only 1C OData client. It has no method that can send anything except GET."""

import ipaddress
import json
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from types import TracebackType
from urllib.parse import quote, urlsplit

import httpx

from .settings import Settings

PAGE_SIZE = 500
MAX_PAGES = 400
EMPTY_REF = "00000000-0000-0000-0000-000000000000"
GUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
ENTITY = re.compile(r"[A-Za-z]+_\w+")
NUMERIC_CURRENCIES = {"860": "UZS", "840": "USD", "978": "EUR", "643": "RUB"}


class OnecError(Exception):
    """A short code only: upstream bodies may contain financial data."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class OnecReceipt:
    source_ref: str
    number: str
    received_on: date
    amount: Decimal
    currency: str
    counterparty: str
    contract_ref: str | None
    contract_title: str
    purpose: str
    active: bool


def base_url(settings: Settings) -> str:
    value = settings.onec_odata_url.strip().rstrip("/")
    try:
        parsed = urlsplit(value)
        host = parsed.hostname or ""
        _ = parsed.port
    except ValueError as error:
        raise OnecError("configuration") from error
    if (
        not host or parsed.username or parsed.password or parsed.query or parsed.fragment
        or not parsed.path.endswith("/odata/standard.odata")
        or not settings.onec_username
        or settings.onec_start_date is None
        or not settings.onec_receipt_entities
        or not all(ENTITY.fullmatch(entity) for entity in settings.onec_receipt_entities)
        or (settings.onec_ca_bundle is not None and not settings.onec_ca_bundle.is_file())
        or parsed.scheme not in {"https", "http"}
        or (parsed.scheme == "http" and not _office_host(host))
    ):
        raise OnecError("configuration")
    return value


def _office_host(host: str) -> bool:
    # Basic credentials may cross plain HTTP only inside the office network.
    try:
        return ipaddress.ip_address(host).is_private
    except ValueError:
        return "." not in host


def _ref(value: object) -> str | None:
    text = str(value or "").lower()
    return text if GUID.fullmatch(text) and text != EMPTY_REF else None


def _text(value: object, limit: int) -> str:
    return " ".join(str(value or "").replace("\x00", "").split())[:limit]


def _contract(row: Mapping[str, object], fields: Mapping[str, str]) -> str | None:
    direct = _ref(row.get(fields["contract"]))
    if direct:
        return direct
    details = row.get(fields["details"])
    if not isinstance(details, list):
        return None
    found = {ref for line in details if isinstance(line, dict)
             if (ref := _ref(line.get(fields["contract"])))}
    # A payment split between contracts must be assigned by a person.
    return found.pop() if len(found) == 1 else None


def _currency(code: object, title: object) -> str:
    number, name = str(code or "").strip(), str(title or "").strip().upper()
    if number in NUMERIC_CURRENCIES:
        return NUMERIC_CURRENCIES[number]
    if re.fullmatch(r"[A-Z]{3}", name):
        return name
    raise OnecError("unknown_currency")


class OnecClient:
    def __init__(
        self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._base = base_url(settings)
        self._settings = settings
        self._http = httpx.AsyncClient(
            auth=httpx.BasicAuth(
                settings.onec_username, settings.onec_password.get_secret_value(),
            ),
            verify=str(settings.onec_ca_bundle) if settings.onec_ca_bundle else True,
            follow_redirects=False, trust_env=False,
            timeout=httpx.Timeout(10, read=60), transport=transport,
        )

    async def __aenter__(self) -> "OnecClient":
        return self

    async def __aexit__(
        self, _type: type[BaseException] | None, _error: BaseException | None,
        _trace: TracebackType | None,
    ) -> None:
        await self._http.aclose()

    async def rows(self, entity: str, **options: str) -> list[dict[str, object]]:
        query = "&".join(f"${key}={quote(value, safe='')}" for key, value in options.items())
        url = f"{self._base}/{quote(entity)}?$format=json&{query}"
        try:
            response = await self._http.get(url, headers={"Accept": "application/json"})
        except httpx.RequestError as error:
            raise OnecError("connection") from error
        if response.status_code != 200:
            raise OnecError(f"http_{response.status_code}")
        try:
            # Decimal keeps sums exact; float would round them.
            value = json.loads(response.content, parse_float=Decimal)["value"]
        except (ValueError, KeyError, TypeError) as error:
            raise OnecError("invalid_response") from error
        if not isinstance(value, list) or not all(isinstance(row, dict) for row in value):
            raise OnecError("invalid_response")
        return value

    async def _names(self, entity: str, refs: Iterable[str]) -> dict[str, dict[str, object]]:
        ordered = sorted(set(refs))
        found: dict[str, dict[str, object]] = {}
        for start in range(0, len(ordered), 20):
            condition = " or ".join(
                f"Ref_Key eq guid'{ref}'" for ref in ordered[start:start + 20]
            )
            try:
                rows = await self.rows(entity, filter=condition)
            except OnecError as error:
                if error.code in {"http_403", "http_404"}:
                    return found  # This directory is closed to the login; the ref still works.
                raise
            found.update({ref: row for row in rows if (ref := _ref(row.get("Ref_Key")))})
        return found

    async def receipts(self) -> list[OnecReceipt]:
        """Complete snapshot since the start date; any failed page fails the snapshot."""
        fields = self._settings.onec_fields
        documents: dict[str, dict[str, object]] = {}
        for entity in self._settings.onec_receipt_entities:
            for page in range(MAX_PAGES):
                rows = await self.rows(
                    entity,
                    filter=f"Date ge datetime'{self._settings.onec_start_date}T00:00:00'",
                    orderby="Ref_Key", top=str(PAGE_SIZE), skip=str(page * PAGE_SIZE),
                )
                for row in rows:
                    ref = _ref(row.get("Ref_Key"))
                    if ref is None:
                        raise OnecError("invalid_response")
                    documents[f"{entity}:{ref}"] = row
                if len(rows) < PAGE_SIZE:
                    break
            else:
                raise OnecError("too_many_documents")
        contracts = {key: _contract(row, fields) for key, row in documents.items()}
        parties = {
            key: _ref(row.get(f"{fields['counterparty']}_Key") or row.get(fields["counterparty"]))
            for key, row in documents.items()
        }
        party_names = await self._names("Catalog_Контрагенты", filter(None, parties.values()))
        contract_names = await self._names(
            "Catalog_ДоговорыКонтрагентов", filter(None, contracts.values()),
        )
        currencies = await self._names("Catalog_Валюты", filter(None, (
            _ref(row.get(fields["currency"])) for row in documents.values()
        )))
        result = []
        for key, row in documents.items():
            active = row.get("Posted") is True and row.get("DeletionMark") is not True
            if not active:
                # Drafts may be incomplete. Only the fact that they do not count matters.
                result.append(OnecReceipt(
                    key, "", date.min, Decimal(0), "", "", None, "", "", False,
                ))
                continue
            try:
                amount = Decimal(str(row[fields["amount"]]))
                received_on = datetime.fromisoformat(str(row["Date"])).date()
            except (KeyError, InvalidOperation, ValueError) as error:
                raise OnecError("field_mapping") from error
            if not amount.is_finite() or amount < 0 or amount != round(amount, 2):
                raise OnecError("field_mapping")
            currency_row = currencies.get(_ref(row.get(fields["currency"])) or "", {})
            contract, party = contracts[key], parties[key]
            result.append(OnecReceipt(
                source_ref=key, number=_text(row.get("Number"), 64), received_on=received_on,
                amount=amount,
                currency=_currency(currency_row.get("Code"), currency_row.get("Description")),
                counterparty=_text(party_names.get(party or "", {}).get("Description"), 500),
                contract_ref=contract,
                contract_title=_text(contract_names.get(contract or "", {}).get("Description"),
                                     500),
                purpose=_text(row.get(fields["purpose"]), 4000), active=True,
            ))
        return result
