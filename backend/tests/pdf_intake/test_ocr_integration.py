from __future__ import annotations

import hashlib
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

from authstatus_api.pdf_intake.assessment_preview import parse_assessment_pdf
from authstatus_api.pdf_intake.extractor import extract_pdf_text
from authstatus_api.pdf_intake.ocr import (
    DEFAULT_OCR_TESSDATA_PATH,
    OCR_LANGUAGE_DATA_SHA256,
    validate_ocr_runtime,
)
from authstatus_api.pdf_intake.worker import extract_pdf_text_isolated


def _font_resources() -> DictionaryObject:
    return DictionaryObject(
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


def _vector_pdf() -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=200)
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): _font_resources()}
    )
    stream = DecodedStreamObject()
    stream.set_data(
        b"BT /F1 22 Tf 30 148 Td (PHQ-9) Tj 0 -35 Td (Total Score: 17) Tj ET"
    )
    page.replace_contents(ContentStream(stream, writer))
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _raster_pdf(*, mixed: bool) -> bytes:
    with closing(PdfDocument(_vector_pdf())) as source, closing(
        source[0]
    ) as source_page:
        with closing(source_page.render(scale=2, grayscale=True)) as bitmap:
            width, height = bitmap.width, bitmap.height
            data = bytes(bitmap.buffer)
            pixels = b"".join(
                data[row * bitmap.stride : row * bitmap.stride + width]
                for row in range(height)
            )

    image = DecodedStreamObject()
    image.set_data(pixels)
    image.update(
        {
            NameObject("/Type"): NameObject("/XObject"),
            NameObject("/Subtype"): NameObject("/Image"),
            NameObject("/Width"): NumberObject(width),
            NameObject("/Height"): NumberObject(height),
            NameObject("/ColorSpace"): NameObject("/DeviceGray"),
            NameObject("/BitsPerComponent"): NumberObject(8),
        }
    )
    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=240)
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/Font"): _font_resources(),
            NameObject("/XObject"): DictionaryObject(
                {NameObject("/Im0"): writer._add_object(image.flate_encode())}
            ),
        }
    )
    stream = DecodedStreamObject()
    operations = b"q 300 0 0 200 0 0 cm /Im0 Do Q"
    if mixed:
        operations += (
            b" BT /F1 12 Tf 15 220 Td (Synthetic assessment cover information) Tj ET"
        )
    stream.set_data(operations)
    page.replace_contents(ContentStream(stream, writer))
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def test_bundled_ocr_model_integrity_and_runtime():
    model = DEFAULT_OCR_TESSDATA_PATH / "eng.traineddata"
    assert hashlib.sha256(model.read_bytes()).hexdigest() == OCR_LANGUAGE_DATA_SHA256
    assert (DEFAULT_OCR_TESSDATA_PATH / "LICENSE.txt").is_file()
    assert (DEFAULT_OCR_TESSDATA_PATH / "NOTICE.txt").is_file()
    validate_ocr_runtime()


def test_native_image_detection_does_not_mark_text_only_pdf():
    result = extract_pdf_text(_vector_pdf(), detect_images=True)
    assert result.image_pages == ()


def test_native_image_detection_marks_mixed_pdf():
    result = extract_pdf_text(_raster_pdf(mixed=True), detect_images=True)
    assert result.has_usable_text
    assert result.image_pages == (1,)
    assert "Total Score" not in result.combined_text


@pytest.mark.parametrize("mixed", [False, True])
def test_isolated_worker_recognizes_scanned_and_mixed_assessments(mixed):
    pdf = _raster_pdf(mixed=mixed)
    result = extract_pdf_text_isolated(pdf, ocr_tessdata_path=DEFAULT_OCR_TESSDATA_PATH)
    assert result.ocr_status == "completed"
    assert result.has_usable_text is mixed
    assert "Total Score" not in result.combined_text
    assert result.ocr_page_texts[0][0] == 1

    preview = parse_assessment_pdf(result)
    assert preview.instrument is not None
    assert preview.instrument.value == "PHQ-9"
    assert preview.score is not None
    assert preview.score.value == "17.0"
    assert preview.score.source == "ocr"
    assert preview.score.ocr_pages == [1]
    assert preview.score.needs_review
