# ruff: noqa: RUF001
"""Check the configured 1C connection without saving anything: python -m yuksalish_api.onec_check"""

import asyncio
from collections import defaultdict
from decimal import Decimal

from .onec_client import OnecClient, OnecError
from .settings import get_settings

HINTS = {
    "configuration": "Проверьте адрес, логин и дату начала в YUKSALISH_ONEC_*.",
    "connection": "Сервер 1С недоступен с этого компьютера.",
    "http_401": "1С не приняла логин или у него нет прав на эти данные.",
    "http_403": "У логина нет прав на чтение.",
    "http_404": "OData не опубликован или в нём нет документа поступления.",
    "field_mapping": (
        "Поля в этой конфигурации 1С называются иначе: YUKSALISH_ONEC_FIELD_OVERRIDES."
    ),
}


async def check() -> int:
    try:
        async with OnecClient(get_settings()) as client:
            rows = await client.receipts()
    except OnecError as error:
        print(f"Ошибка: {error.code}. {HINTS.get(error.code, '')}")
        return 1
    totals: dict[str, Decimal] = defaultdict(Decimal)
    active = [row for row in rows if row.active]
    for row in active:
        totals[row.currency] += row.amount
    print(f"Документов: {len(rows)}, проведённых: {len(active)}, "
          f"с договором: {sum(row.contract_ref is not None for row in active)}")
    for currency, amount in sorted(totals.items()):
        print(f"{currency}: {amount:f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(check()))
