"""Parse the 1C turnover report of a grant account; any doubt rejects the whole report."""

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from io import BytesIO
from zipfile import BadZipFile

from openpyxl import load_workbook  # type: ignore[import-untyped]

ZERO = Decimal(0)
ACCOUNT = re.compile(r"[0-9]{4}(?:\.[0-9]{1,3})?")


class OnecError(Exception):
    """A short code only: 1C pages and reports contain financial data."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class OnecContract:
    account: str
    donor: str
    contract: str
    opening: Decimal
    received: Decimal
    spent: Decimal


def _money(value: object) -> Decimal:
    if value is None or value == "":
        return ZERO
    try:
        # Excel stores binary floats; 1C amounts always have two decimal places.
        amount = Decimal(str(value))
    except InvalidOperation as error:
        raise OnecError("invalid_report") from error
    if not amount.is_finite():
        raise OnecError("invalid_report")
    return amount.quantize(Decimal("0.01"))


def _text(value: object) -> str:
    return " ".join(str(value or "").split())


def parse_statement(content: bytes, account: str) -> list[OnecContract]:
    try:
        sheet = load_workbook(BytesIO(content)).active
    except (BadZipFile, KeyError, ValueError, OSError) as error:
        raise OnecError("invalid_report") from error
    if sheet is None:
        raise OnecError("invalid_report")

    def cell(row: int, column: int) -> object:
        return sheet.cell(row, column).value

    headers = [_text(cell(row, 1)) for row in range(1, 12)]
    if not any(f"по счету {account} за" in title for title in headers):
        raise OnecError("wrong_report")
    # Columns: opening Dt/Kt (3, 4), turnover Dt/Kt (5, 6), closing Dt/Kt (8, 9).
    groups = next((row for row in range(1, 12) if _text(cell(row, 1)) == "Счет"), 0)
    if (
        not groups
        or [_text(cell(groups, column)) for column in (3, 5, 8)]
        != ["Сальдо на начало периода", "Обороты за период", "Сальдо на конец периода"]
        or [_text(cell(groups + 1, column)) for column in (3, 4, 5, 6, 8, 9)]
        != ["Дебет", "Кредит"] * 3
        or [_text(cell(groups + row, 1)) for row in (1, 2)] != ["Контрагенты", "Договоры"]
    ):
        raise OnecError("changed_report")
    found: dict[tuple[str, str], list[Decimal]] = {}
    total: list[Decimal] | None = None
    donor = ""
    for row in range(groups + 2, sheet.max_row + 1):
        name = _text(cell(row, 1))
        level = sheet.row_dimensions[row].outlineLevel
        if level not in {1, 2} and name != "Итого":
            continue
        opening = _money(cell(row, 4)) - _money(cell(row, 3))
        received, spent = _money(cell(row, 6)), _money(cell(row, 5))
        if opening + received - spent != _money(cell(row, 9)) - _money(cell(row, 8)):
            raise OnecError("inconsistent_report")
        if name == "Итого":
            total = [opening, received, spent]
        elif level == 1:
            donor = name
        else:
            values = found.setdefault((donor[:500], name[:500]), [ZERO, ZERO, ZERO])
            for index, value in enumerate((opening, received, spent)):
                values[index] += value
    if total is None or [
        sum((values[index] for values in found.values()), ZERO) for index in range(3)
    ] != total:
        raise OnecError("inconsistent_report")
    return [OnecContract(account, owner, contract, *values)
            for (owner, contract), values in found.items()]
