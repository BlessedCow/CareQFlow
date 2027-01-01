from __future__ import annotations

import os
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

import pytest
from pypdf import PdfWriter
from pypdf.generic import (
    ContentStream,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
)

from authstatus_api.pdf_intake.extractor import InvalidPdfError
from authstatus_api.pdf_intake.ocr import (
    PdfOcrError,
    PdfOcrUnavailableError,
    recognize_pdf_pages,
)


def synthetic_pdf() -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)

    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/Font"): DictionaryObject(
                {
                    NameObject("/F1"): DictionaryObject(
                        {
                            NameObject("/Type"): NameObject("/Font"),
                            NameObject("/Subtype"): NameObject("/Type1"),
                            NameObject("/BaseFont"): NameObject("/Helvetica"),
                        }
                    )
                }
            )
        }
    )

    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 24 Tf 72 700 Td (PHQ-9 TOTAL SCORE 17) Tj ET")
    page.replace_contents(ContentStream(stream, writer))

    output = BytesIO()
    writer.write(output)

    return output.getvalue()


def test_ocr_returns_empty_result_without_selected_pages(tmp_path):
    assert (
        recognize_pdf_pages(
            synthetic_pdf(),
            (),
            tessdata_path=tmp_path,
        )
        == {}
    )


@pytest.mark.parametrize(
    "page_numbers",
    [
        (0,),
        (-1,),
        (501,),
        (1, 1),
        (1, 2, 3, 4, 5),
    ],
)
def test_ocr_rejects_invalid_page_selection(page_numbers, tmp_path):
    with pytest.raises(PdfOcrError, match="Invalid OCR page selection"):
        recognize_pdf_pages(
            synthetic_pdf(),
            page_numbers,
            tessdata_path=tmp_path,
        )


def test_ocr_rejects_invalid_pdf(tmp_path):
    with pytest.raises(InvalidPdfError):
        recognize_pdf_pages(
            b"invalid document",
            (1,),
            tessdata_path=tmp_path,
        )


def test_ocr_reports_missing_language_data(tmp_path):
    with pytest.raises(PdfOcrUnavailableError, match="language data"):
        recognize_pdf_pages(
            synthetic_pdf(),
            (1,),
            tessdata_path=tmp_path,
        )


def test_ocr_reports_missing_dependencies(tmp_path):
    (tmp_path / "eng.traineddata").touch()

    with (
        patch.dict("sys.modules", {"pypdfium2": None}),
        pytest.raises(PdfOcrUnavailableError, match="dependencies"),
    ):
        recognize_pdf_pages(
            synthetic_pdf(),
            (1,),
            tessdata_path=tmp_path,
        )


def test_local_ocr_recognizes_rendered_pdf_text():
    tessdata = os.environ.get("CAREQFLOW_OCR_TEST_TESSDATA")

    if tessdata is None:
        pytest.skip("Local OCR test language data is not configured.")

    result = recognize_pdf_pages(
        synthetic_pdf(),
        (1,),
        tessdata_path=Path(tessdata),
    )

    assert "PHQ-9" in result[1]
    assert "TOTAL SCORE 17" in result[1]
