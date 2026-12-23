"""Sign verified signer rows without Exat delivery or outgoing numbering."""

from __future__ import annotations

from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from zipfile import is_zipfile

from .client import WorkspaceError


def signature_page_placements(
    document: Any,
    image: Path,
    reviewer_name: str,
    width: float,
    offset: float,
) -> list[tuple[int, Any]]:
    """Use the same signer and collision checks for preflight and final output."""
    import fitz
    from src.outgoing.facsimile import _signature_placement

    if not reviewer_name.strip():
        raise ValueError("A selected reviewer is required")
    if not 1 <= len(document) <= 100:
        raise ValueError("Document must contain from 1 to 100 pages")
    placements = []
    for number in range(len(document)):
        with fitz.open() as page:
            page.insert_pdf(document, from_page=number, to_page=number)
            try:
                _, rect, warning = _signature_placement(
                    page,
                    image,
                    width,
                    offset,
                    reviewer_name=reviewer_name,
                )
            except ValueError:
                continue
            if warning is None:
                placements.append((number, fitz.Rect(rect)))
    if not placements:
        raise ValueError("No confident signature row for the selected reviewer")
    return placements


def sign_document_pages(
    facsimile: Any, draft: Path, target_folder: Path, reviewer_name: str
) -> list[Path]:
    """Sign only verified rows, retaining continuation pages without a stamp.

    Independent one-page letters still produce separate PDFs. If some pages are
    continuations or annexes, retain the whole document in one PDF.
    This deliberately does not call OutgoingService.handle_review(), which can
    allocate an outgoing number and later trigger an external send.
    """
    if draft.suffix.lower() != ".docx" or not is_zipfile(draft):
        raise WorkspaceError("Для подписи нужен корректный DOCX.")
    if not facsimile.enabled:
        raise WorkspaceError("Факсимильная подпись не настроена на ПК референта.")
    signature = facsimile._resolve_signature_image(reviewer_name)
    if signature is None or not signature.is_file():
        raise WorkspaceError("Для выбранного согласующего не найдена подпись.")

    try:
        import fitz  # type: ignore[import-not-found]
        from src.outgoing.facsimile import (  # type: ignore[import-not-found]
            _convert_docx_to_pdf,
            _prepare_signature_image,
        )
    except ImportError as error:
        raise WorkspaceError("Для подготовки подписанных PDF не установлен PyMuPDF.") from error

    target_folder.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="sign-only-", dir=target_folder) as temporary:
        staging = Path(temporary)
        source_pdf = staging / "word-export.pdf"
        _convert_docx_to_pdf(draft, source_pdf, require_word=True)
        if not source_pdf.is_file() or source_pdf.stat().st_size == 0:
            raise WorkspaceError("Microsoft Word не создал PDF.")

        staged: list[Path] = []
        with fitz.open(source_pdf) as document:
            image = _prepare_signature_image(signature, staging)
            try:
                placements = signature_page_placements(
                    document,
                    image,
                    reviewer_name,
                    facsimile.signature_width_points,
                    facsimile.signature_vertical_offset_points,
                )
            except ValueError as error:
                raise WorkspaceError(
                    "Безопасная строка выбранного подписанта не найдена. "
                    "Ни один документ не опубликован."
                ) from error
            for number, rect in placements:
                document[number].insert_image(
                    rect,
                    filename=str(image),
                    keep_proportion=True,
                    overlay=True,
                )
            if len(placements) == len(document):
                for index in range(len(document)):
                    page_pdf = staging / f"{index + 1:03d}.pdf"
                    with fitz.open() as single:
                        single.insert_pdf(document, from_page=index, to_page=index)
                        single.save(page_pdf, garbage=4, deflate=True)
                    staged.append(page_pdf)
            else:
                combined = staging / "001.pdf"
                document.save(combined, garbage=4, deflate=True)
                staged.append(combined)

        published: list[Path] = []
        for index, page_pdf in enumerate(staged, 1):
            destination = target_folder / f"{index:03d}.pdf"
            page_pdf.replace(destination)
            published.append(destination)
        return published
