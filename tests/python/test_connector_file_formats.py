from io import BytesIO
from zipfile import ZipFile

import openpyxl  # type: ignore[import-untyped]
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from yuksalish_api.connector.file_tools import TEXT_LIMIT, _extract


def test_text_and_word_return_bounded_text_with_offsets() -> None:
    text = "я" * TEXT_LIMIT + " следующий фрагмент"
    result = _extract("file.txt", text.encode(), 0, 0)
    assert result["status"] == "ok"
    assert result["nextOffset"] == TEXT_LIMIT
    assert result["text"] == text[:TEXT_LIMIT]
    assert _extract("file.txt", text.encode(), TEXT_LIMIT, 0)["text"] == text[TEXT_LIMIT:]

    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            '<w:body><w:p><w:r><w:t>Годовой отчёт</w:t></w:r></w:p></w:body></w:document>',
        )
    assert _extract("report.docx", stream.getvalue(), 0, 0)["text"] == "Годовой отчёт"


def test_excel_reads_the_selected_sheet_at_a_row_offset() -> None:
    workbook = openpyxl.Workbook()
    workbook.active.title = "First"
    sheet = workbook.create_sheet("Second")
    sheet.append(["First row"])
    sheet.append(["Second row", "=1+1"])
    stream = BytesIO()
    workbook.save(stream)

    result = _extract("file.xlsx", stream.getvalue(), 1, 1)
    assert result["sheets"] == ["First", "Second"]
    assert result["text"] == "Second row\t=1+1"
    assert result["nextOffset"] is None


def test_pdf_reads_one_page_at_a_time() -> None:
    writer = PdfWriter()
    for line in (b"First page", b"Second page"):
        page = writer.add_blank_page(width=240, height=120)
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({
                NameObject("/F1"): DictionaryObject({
                    NameObject("/Type"): NameObject("/Font"),
                    NameObject("/Subtype"): NameObject("/Type1"),
                    NameObject("/BaseFont"): NameObject("/Helvetica"),
                }),
            }),
        })
        content = DecodedStreamObject()
        content.set_data(b"BT /F1 11 Tf 10 30 Td (" + line + b") Tj ET")
        page.replace_contents(content)
    stream = BytesIO()
    writer.write(stream)

    first = _extract("file.pdf", stream.getvalue(), 0, 0)
    assert first["text"] == "First page"
    assert first["nextOffset"] == 1
    last = _extract("file.pdf", stream.getvalue(), 1, 0)
    assert last["text"] == "Second page"
    assert last["nextOffset"] is None
