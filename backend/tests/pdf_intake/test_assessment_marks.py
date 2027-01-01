from __future__ import annotations

from contextlib import closing
from io import BytesIO

import pytest
from pypdf import PdfWriter
from pypdf.generic import (
    ContentStream,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    NumberObject,
)
from pypdfium2 import PdfDocument

from authstatus_api.pdf_intake.assessment_marks import recognize_assessment_marks
from authstatus_api.pdf_intake.assessment_preview import parse_assessment_pdf
from authstatus_api.pdf_intake.assessment_responses import calculate_responses
from authstatus_api.pdf_intake.ocr import DEFAULT_OCR_TESSDATA_PATH
from authstatus_api.pdf_intake.worker import extract_pdf_text_isolated


def _text(x: int, y: int, text: str) -> str:
    return f"BT /F1 12 Tf {x} {y} Td ({text}) Tj ET"


def _ellipse(x: float, y: float, rx: float, ry: float, filled: bool = False) -> str:
    a, b = rx * 0.55228475, ry * 0.55228475
    return (
        f"{x + rx} {y} m {x + rx} {y + b} {x + a} {y + ry} {x} {y + ry} c "
        f"{x - a} {y + ry} {x - rx} {y + b} {x - rx} {y} c "
        f"{x - rx} {y - b} {x - a} {y - ry} {x} {y - ry} c "
        f"{x + a} {y - ry} {x + rx} {y - b} {x + rx} {y} c " + ("f" if filled else "S")
    )


def _document(
    *,
    style: str,
    reverse: bool = False,
    blank: int = 0,
    double: int = 0,
    pages: int = 1,
) -> bytes:
    writer = PdfWriter()
    instrument = "PHQ-9" if style == "bubble" else "DAST-10"
    count = 9 if style == "bubble" else 10
    per_page = (count + pages - 1) // pages
    for page_index in range(pages):
        page = writer.add_blank_page(width=400, height=420)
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
        ops = [_text(32, 390, instrument), "1.3 w"]
        if style == "bubble":
            for option in range(4):
                ops.append(_text(235 + 45 * option, 360, str(option)))
        for index in range(per_page):
            item = page_index * per_page + index + 1
            if item > count:
                break
            y = 335 - index * (54 if style == "vertical" else 28)
            ops.append(_text(32, y, f"{item}. Example question"))
            if style == "bubble":
                for option in range(4):
                    x = 238.3 + 45 * option
                    ops.append(_ellipse(x, y + 4, 4.5, 4.5))
                    if item != blank and (
                        option == item % 4 or item == double and option == 0
                    ):
                        ops.append(_ellipse(x, y + 4, 3.3, 3.3, True))
            else:
                for position, (option, x) in enumerate(
                    zip(
                        ("No", "Yes") if reverse else ("Yes", "No"),
                        (245, 325),
                        strict=True,
                    )
                ):
                    option_y = y
                    if style == "vertical":
                        x = 245
                        option_y = y - 16 - position * 17
                    ops.append(_text(x, option_y, option))
                    if style == "checkbox":
                        ops.append(f"{x - 13} {option_y} 8 8 re S")
                    wanted = "Yes" if item % 2 else "No"
                    if item != blank and (option == wanted or item == double):
                        if style == "checkbox":
                            ops.append(f"{x - 12} {option_y + 1} 6 6 re f")
                        else:
                            ops.append(_ellipse(x + 9, option_y + 4, 13, 8))
        stream = DecodedStreamObject()
        stream.set_data("\n".join(ops).encode())
        page.replace_contents(ContentStream(stream, writer))
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _scanned(pdf: bytes) -> bytes:
    writer = PdfWriter()
    with closing(PdfDocument(pdf)) as document, closing(document[0]) as page:
        with closing(page.render(scale=3, grayscale=True)) as bitmap:
            raw = bytes(bitmap.buffer)
            pixels = b"".join(
                raw[i * bitmap.stride : i * bitmap.stride + bitmap.width]
                for i in range(bitmap.height)
            )
            image = DecodedStreamObject()
            image.set_data(pixels)
            image.update(
                {
                    NameObject("/Type"): NameObject("/XObject"),
                    NameObject("/Subtype"): NameObject("/Image"),
                    NameObject("/Width"): NumberObject(bitmap.width),
                    NameObject("/Height"): NumberObject(bitmap.height),
                    NameObject("/ColorSpace"): NameObject("/DeviceGray"),
                    NameObject("/BitsPerComponent"): NumberObject(8),
                }
            )
    page = writer.add_blank_page(width=400, height=420)
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/XObject"): DictionaryObject(
                {NameObject("/Im0"): writer._add_object(image.flate_encode())}
            )
        }
    )
    stream = DecodedStreamObject()
    stream.set_data(b"q 400 0 0 420 0 0 cm /Im0 Do Q")
    page.replace_contents(ContentStream(stream, writer))
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


@pytest.mark.parametrize(
    ("style", "reverse", "pages"),
    [
        ("circle", False, 1),
        ("circle", True, 2),
        ("checkbox", True, 1),
        ("vertical", True, 2),
    ],
)
def test_reads_marked_binary_responses_without_fixed_coordinates(style, reverse, pages):
    marks = recognize_assessment_marks(
        _document(style=style, reverse=reverse, pages=pages),
        "DAST-10",
        DEFAULT_OCR_TESSDATA_PATH,
    )
    result = calculate_responses("DAST-10", (), marks)
    assert result.score == 4


def test_reads_radial_bubbles_beneath_numeric_column_headers():
    marks = recognize_assessment_marks(
        _document(style="bubble"), "PHQ-9", DEFAULT_OCR_TESSDATA_PATH
    )
    assert calculate_responses("PHQ-9", (), marks).score == 13


@pytest.mark.parametrize(
    ("blank", "double", "status"), [(3, 0, "incomplete"), (0, 3, "ambiguous")]
)
def test_withholds_scores_for_blank_or_multiple_marks(blank, double, status):
    marks = recognize_assessment_marks(
        _document(style="circle", blank=blank, double=double),
        "DAST-10",
        DEFAULT_OCR_TESSDATA_PATH,
    )
    assert calculate_responses("DAST-10", (), marks).status == status


def test_isolated_assessment_mark_recognition():
    result = extract_pdf_text_isolated(
        _document(style="circle"),
        ocr_tessdata_path=DEFAULT_OCR_TESSDATA_PATH,
        assessment_responses=True,
    )
    preview = parse_assessment_pdf(result)
    assert preview.instrument is not None and preview.instrument.value == "DAST-10"
    assert preview.score is not None and preview.score.value == "4.0"
    assert preview.score.source == "visual_mark" and preview.score.mark_pages == [1]


def test_image_only_bubble_grid_uses_local_text_and_mark_recognition():
    result = extract_pdf_text_isolated(
        _scanned(_document(style="bubble")),
        ocr_tessdata_path=DEFAULT_OCR_TESSDATA_PATH,
        assessment_responses=True,
    )
    preview = parse_assessment_pdf(result)
    assert preview.instrument is not None and preview.instrument.value == "PHQ-9"
    assert preview.score is not None and preview.score.value == "13.0"
    assert preview.score.source == "visual_mark"
