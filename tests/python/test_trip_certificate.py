from datetime import date
from io import BytesIO
from zipfile import ZipFile

import pytest
from defusedxml.ElementTree import fromstring

from yuksalish_api.trip_certificate import (
    CertificateFront,
    CertificateMark,
    covers_subsidy,
    render_certificate,
)


@pytest.mark.parametrize(("source", "brief", "expected"), [
    ("Покрывается субсидия", "", True),
    ("за счёт средств субсидии", "", True),
    ("subsidiya mablag\u02bblari hisobidan", "", True),
    ("субсидия маблағлари ҳисобидан", "", True),
    ("", "Safar xarajatlarini qoplash manbai: subsidiya mablag\u02bblari.", True),
    ("", "Расходы покрываются за счёт субсидии.", True),
    ("", "Сафар харажатлари субсидия маблағлари ҳисобидан қоплансин.", True),
    ("грант", "Расходы покрываются за счёт субсидии.", False),
    ("субсидия и собственные средства", "", False),
    ("субсидия не покрывает расходы", "", False),
    ("", "Обсудили субсидию. Решения пока нет.", False),
    (None, None, False),
])
def test_only_explicit_subsidy_funding_is_eligible(source, brief, expected):
    assert covers_subsidy(source, brief) is expected


def test_one_word_copy_has_the_order_facts_and_only_saved_back_marks():
    front = CertificateFront(
        "004-WS", date(2026, 12, 17), ["Тестов Али", "Тестова Дина"],
        "Тестов Бахтиёр", "Тошкент & Навоий", date(2026, 12, 20), date(2026, 12, 21),
    )

    def text(mark):
        with ZipFile(BytesIO(render_certificate(front, [mark, CertificateMark(),
                                                       CertificateMark()]))) as file:
            source = fromstring(file.read("word/document.xml"))
        assert "[[" not in "".join(source.itertext())
        return "".join(source.itertext())

    blank = text(CertificateMark())
    assert blank.count("ХИЗМАТ САФАРИ ГУВОҲНОМАСИ") == 1
    assert blank.count("Белгиланган манзилга етиб бориш") == 1
    assert "Тестов Али; Тестова Дина" in blank
    assert "«2» кун" in blank and blank.count("004-WS") == 2
    assert "Тошкент & Навоий" in blank
    assert "Б.Тестов" in blank and "Бекмуродов" not in blank
    assert "__________ серия _____________" in blank
    edited = text(CertificateMark(departure_place="Нукус", departure_date=date(2026, 12, 22)))
    assert "Нукус" in edited and "«22» декабрь" in edited
    assert blank.count("Муҳр, имзо") == edited.count("Муҳр, имзо") == 6
