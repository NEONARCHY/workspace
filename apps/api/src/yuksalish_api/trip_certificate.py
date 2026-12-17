"""Subsidy travel certificate fields and rendering of the approved Word layout."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from html import escape
from io import BytesIO
from pathlib import Path
from typing import Annotated
from unicodedata import normalize
from zipfile import ZIP_DEFLATED, ZipFile

from pydantic import ConfigDict, Field, StringConstraints
from sqlalchemy.engine import RowMapping

from .trip_cyrillic import uzbek_cyrillic
from .workspace_schemas import ApiModel

TEMPLATE = Path(__file__).with_name("hr_assets") / "trip-certificate-template.docx"
MONTHS = (
    "январь", "февраль", "март", "апрель", "май", "июнь",
    "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
)
BLANK_DATE = "20 ___ й. «____» ______________"
SUBSIDY_WORD = r"субсиди(?:я|и|ю)(?:нинг|си|дан)?"
SUBSIDY_SOURCE = re.compile(
    rf"(?:(?:"
    rf"(?:за счет|из|(?:расходы )?покрыва(?:ется|ются)(?: за счет)?|покрытие(?: за счет)?) )?"
    rf"(?:средств )?{SUBSIDY_WORD}(?: маблағлари)?(?: ҳисобидан)?"
    rf"(?: қоплан(?:ади|син|иши))?)"
)
APPROVED_STATEMENT = re.compile(
    rf"(?:сафар )?харажатлари? {SUBSIDY_WORD}(?: маблағлари)? ҳисобидан "
    rf"қоплан(?:ади|син|иши)(?:ни)?(?: маълумот учун қабул қилинсин)?"
)
XML_CONTROLS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")
SLOT = re.compile(r"\[\[([a-z0-9_]+)\]\]")
Place = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100,
                                         pattern=r"^[^\x00-\x1f\x7f]*$")]


def covers_subsidy(source: str | None, brief: str | None = None) -> bool:
    def clean(value: str) -> str:
        return " ".join(uzbek_cyrillic(normalize("NFKC", value)).casefold()
                        .replace("\u0451", "\u0435").split()).strip(" .;:«»\"")

    if source and source.strip():
        return bool(SUBSIDY_SOURCE.fullmatch(clean(source)))
    for raw in (brief or "").splitlines():
        line = clean(raw)
        label, separator, value = line.partition(":")
        if separator and label in {
            "сафар харажатларини қоплаш манбаи", "харажатлар манбаи",
            "источник покрытия расходов", "источник расходов",
        } and SUBSIDY_SOURCE.fullmatch(value.strip()):
            return True
        if APPROVED_STATEMENT.fullmatch(line) or (
            line.startswith(("покрыва", "расходы покрыва"))
            and SUBSIDY_SOURCE.fullmatch(line)
        ):
            return True
    return False


def has_certificate(row: Mapping[str, object] | RowMapping) -> bool:
    source, brief = row.get("expense_source"), row.get("brief_text")
    return bool(
        row["status"] == "approved" and row.get("order_pdf_key")
        and row.get("order_number") and row.get("order_issued_at")
        and covers_subsidy(source if isinstance(source, str) else None,
                           brief if isinstance(brief, str) else None)
    )


class CertificateMark(ApiModel):
    model_config = ConfigDict(extra="forbid")
    departure_place: Place = ""
    departure_date: date | None = None
    arrival_place: Place = ""
    arrival_date: date | None = None


class CertificateState(ApiModel):
    order_version: str
    revision: int
    marks: list[CertificateMark]


class CertificateWrite(CertificateState):
    model_config = ConfigDict(extra="forbid")
    order_version: str = Field(pattern=r"^[0-9a-f]{64}$")
    revision: int = Field(ge=0, lt=2**31 - 1)
    marks: list[CertificateMark] = Field(min_length=3, max_length=3)


@dataclass(frozen=True)
class CertificateFront:
    number: str
    issued: date
    people: Sequence[str]
    chair: str
    destination: str
    start: date
    end: date


def certificate_date(value: date | None) -> str:
    if value is None:
        return BLANK_DATE
    return f"{value.year} йил «{value.day:02d}» {MONTHS[value.month - 1]}"


def _short_signer(full_name: str) -> str:
    chunks = full_name.split()
    if len(chunks) < 2:
        return full_name or "________________"
    return f"{chunks[1][0]}.{chunks[0]}"


def render_certificate(front: CertificateFront, marks: Sequence[CertificateMark]) -> bytes:
    values = {
        "issued_day": f"{front.issued.day:02d}",
        "issued_month": MONTHS[front.issued.month - 1],
        "issued_year": str(front.issued.year),
        "issued": certificate_date(front.issued),
        "number": front.number,
        "people": uzbek_cyrillic("; ".join(front.people)),
        "organisation": "«Юксалиш» ҳаракати",
        "destination": uzbek_cyrillic(front.destination),
        "days": str((front.end - front.start).days + 1),
        "start": certificate_date(front.start),
        "end": certificate_date(front.end),
        "chair": uzbek_cyrillic(_short_signer(front.chair)),
    }
    for index, mark in enumerate(marks):
        values.update({
            f"departure_place_{index}": mark.departure_place or "_____________________",
            f"departure_date_{index}": certificate_date(mark.departure_date),
            f"arrival_place_{index}": mark.arrival_place or "________________________",
            f"arrival_date_{index}": certificate_date(mark.arrival_date),
        })
    stream = BytesIO()
    with ZipFile(TEMPLATE) as source, ZipFile(stream, "w", ZIP_DEFLATED) as result:
        for path in source.namelist():
            content = source.read(path)
            if path == "word/document.xml":
                content = SLOT.sub(
                    lambda slot: escape(XML_CONTROLS.sub("", values[slot[1]]), quote=False),
                    content.decode("utf-8"),
                ).encode("utf-8")
            result.writestr(path, content)
    return stream.getvalue()
