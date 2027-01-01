from __future__ import annotations

import os
from dataclasses import replace
from io import BytesIO
from pathlib import Path
from threading import Event
from unittest.mock import Mock, patch

import pytest
from pypdf import PdfWriter
from pypdf.generic import (
    ContentStream,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
)

from authstatus_api.pdf_intake.extractor import (
    EncryptedPdfError,
    InvalidPdfError,
    PdfExtractionError,
    PdfTextExtractionResult,
)
from authstatus_api.pdf_intake.worker import (
    PdfExtractionTimeoutError,
    _extract_pdf_ocr_worker,
    _extract_pdf_text_worker,
    extract_pdf_text_isolated,
)


def synthetic_pdf(*, encrypted: bool = False) -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    if encrypted:
        writer.encrypt("synthetic-test-password")
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def test_isolated_worker_reads_a_real_synthetic_pdf():
    result = extract_pdf_text_isolated(synthetic_pdf())
    assert result.page_count == 1
    assert not result.has_usable_text
    assert result.form_fields == ()


def test_isolated_worker_rejects_an_encrypted_pdf():
    with pytest.raises(EncryptedPdfError):
        extract_pdf_text_isolated(synthetic_pdf(encrypted=True))


def test_isolated_worker_rejects_malformed_pdf():
    with pytest.raises(InvalidPdfError):
        extract_pdf_text_isolated(b"%PDF-invalid")


def test_worker_converts_unexpected_parser_exception_to_safe_status():
    connection = Mock()
    with (
        patch("authstatus_api.pdf_intake.worker.apply_worker_memory_limit"),
        patch(
            "authstatus_api.pdf_intake.worker.extract_pdf_text",
            side_effect=RuntimeError("private parser diagnostic"),
        ),
    ):
        _extract_pdf_text_worker(b"%PDF-synthetic", connection)
    connection.send_bytes.assert_called_once_with(b'["extraction_error", null]')
    connection.close.assert_called_once()


def test_worker_handles_eof_without_leaking_details():
    parent, child = Mock(), Mock()
    parent.recv_bytes.side_effect = EOFError("private worker detail")
    process = Mock()
    process.is_alive.return_value = False
    with (
        patch(
            "authstatus_api.pdf_intake.worker._PROCESS_CONTEXT.Pipe",
            return_value=(parent, child),
        ),
        patch(
            "authstatus_api.pdf_intake.worker._PROCESS_CONTEXT.Process",
            return_value=process,
        ),
        pytest.raises(
            PdfExtractionError, match="The uploaded PDF could not be processed"
        ),
    ):
        extract_pdf_text_isolated(b"%PDF-synthetic")
    parent.close.assert_called_once()
    process.close.assert_called_once()


def test_worker_timeout_terminates_and_kills_if_needed():
    parent, child = Mock(), Mock()
    released = Event()
    parent.recv_bytes.side_effect = lambda **kwargs: released.wait(2)
    process = Mock()
    process.is_alive.side_effect = [True, True, False]
    process.kill.side_effect = released.set
    with (
        patch(
            "authstatus_api.pdf_intake.worker._PROCESS_CONTEXT.Pipe",
            return_value=(parent, child),
        ),
        patch(
            "authstatus_api.pdf_intake.worker._PROCESS_CONTEXT.Process",
            return_value=process,
        ),
        pytest.raises(PdfExtractionTimeoutError),
    ):
        extract_pdf_text_isolated(b"%PDF-synthetic", timeout_seconds=0.5)
    parent.recv_bytes.assert_called_once()
    process.terminate.assert_called_once()
    process.kill.assert_called_once()
    process.close.assert_called_once()


@pytest.mark.parametrize("payload", [b"invalid JSON", b'["ok", null]', b'["ok", {}]'])
def test_worker_rejects_invalid_serialized_results(payload):
    parent, child = Mock(), Mock()
    parent.recv_bytes.return_value = payload
    process = Mock()
    process.is_alive.return_value = False
    with (
        patch(
            "authstatus_api.pdf_intake.worker._PROCESS_CONTEXT.Pipe",
            return_value=(parent, child),
        ),
        patch(
            "authstatus_api.pdf_intake.worker._PROCESS_CONTEXT.Process",
            return_value=process,
        ),
        pytest.raises(PdfExtractionError),
    ):
        extract_pdf_text_isolated(b"%PDF-synthetic")
    parent.recv_bytes.assert_called_once_with(maxlength=40 * 1024 * 1024)
    parent.recv.assert_not_called()
    process.close.assert_called_once()


def test_worker_does_not_parse_when_memory_limit_fails():
    connection = Mock()
    with (
        patch(
            "authstatus_api.pdf_intake.worker.apply_worker_memory_limit",
            side_effect=OSError,
        ),
        patch("authstatus_api.pdf_intake.worker.extract_pdf_text") as extract,
    ):
        _extract_pdf_text_worker(b"%PDF-synthetic", connection)
    extract.assert_not_called()
    connection.send_bytes.assert_called_once_with(b'["extraction_error", null]')


@pytest.mark.parametrize("timeout", [0, -1, float("inf"), float("nan")])
def test_worker_rejects_invalid_timeout(timeout):
    with pytest.raises(ValueError):
        extract_pdf_text_isolated(b"%PDF-synthetic", timeout_seconds=timeout)


def native_result(*pages: str) -> PdfTextExtractionResult:
    combined = "\n\n".join(text for text in pages if text)
    return PdfTextExtractionResult(
        len(pages),
        pages,
        combined,
        sum(character.isalnum() for character in combined) >= 20,
        (),
    )


def test_no_ocr_without_explicit_configuration():
    native = native_result("")
    with patch(
        "authstatus_api.pdf_intake.worker._run_worker", return_value=("ok", native)
    ) as run:
        result = extract_pdf_text_isolated(b"%PDF-synthetic")
    assert result == native
    run.assert_called_once()


def test_ocr_skips_pages_with_usable_native_text(tmp_path):
    native = native_result("A synthetic paragraph of machine-readable text")
    with patch(
        "authstatus_api.pdf_intake.worker._run_worker", return_value=("ok", native)
    ) as run:
        result = extract_pdf_text_isolated(
            b"%PDF-synthetic", ocr_tessdata_path=tmp_path
        )
    assert result.ocr_status == "not_needed"
    assert result.ocr_page_texts == ()
    run.assert_called_once()


def test_ocr_preserves_native_text_and_uses_shared_deadline(tmp_path):
    native = native_result(
        "A synthetic paragraph of machine-readable text", "", "TOTAL"
    )
    ocr_texts = ((2, "PHQ-9 TOTAL SCORE 17"), (3, "TOTAL 17"))
    with patch(
        "authstatus_api.pdf_intake.worker._run_worker",
        side_effect=[("ok", native), ("ok", ocr_texts)],
    ) as run:
        result = extract_pdf_text_isolated(
            b"%PDF-synthetic", ocr_tessdata_path=tmp_path
        )

    assert result.page_texts == native.page_texts
    assert result.combined_text == native.combined_text
    assert result.has_usable_text == native.has_usable_text
    assert result.form_fields == native.form_fields
    assert result.ocr_page_texts == ocr_texts
    assert result.ocr_status == "completed"
    assert run.call_args_list[1].args[:2] == (
        _extract_pdf_ocr_worker,
        (b"%PDF-synthetic", (2, 3), tmp_path),
    )
    assert (
        run.call_args_list[0].kwargs["deadline"]
        == run.call_args_list[1].kwargs["deadline"]
    )


def test_ocr_reports_page_limit(tmp_path):
    native = native_result("", "", "", "", "")
    texts = tuple((number, "") for number in range(1, 5))
    with patch(
        "authstatus_api.pdf_intake.worker._run_worker",
        side_effect=[("ok", native), ("ok", texts)],
    ):
        result = extract_pdf_text_isolated(
            b"%PDF-synthetic", ocr_tessdata_path=tmp_path
        )
    assert result.ocr_status == "limited"
    assert result.ocr_page_texts == texts


@pytest.mark.parametrize(
    ("ocr_response", "expected_status"),
    [
        (("unavailable", ()), "unavailable"),
        (("extraction_error", ()), "failed"),
        (PdfExtractionTimeoutError("timeout"), "timed_out"),
        (PdfExtractionError("invalid worker response"), "failed"),
        (("ok", ((2, "unexpected page"),)), "failed"),
        (("ok", ((1, "x" * 40_001),)), "failed"),
        (("ok", ()), "failed"),
    ],
)
def test_ocr_failure_preserves_native_result(tmp_path, ocr_response, expected_status):
    native = native_result("TOTAL", "A synthetic paragraph of machine-readable text")
    with patch(
        "authstatus_api.pdf_intake.worker._run_worker",
        side_effect=[("ok", native), ocr_response],
    ):
        result = extract_pdf_text_isolated(
            b"%PDF-synthetic", ocr_tessdata_path=tmp_path
        )
    assert result.ocr_status == expected_status
    assert result.ocr_page_texts == ()
    assert result.page_texts == native.page_texts
    assert result.combined_text == native.combined_text


def test_ocr_worker_does_not_recognize_when_memory_limit_fails(tmp_path):
    connection = Mock()
    with (
        patch(
            "authstatus_api.pdf_intake.worker.apply_worker_memory_limit",
            side_effect=OSError,
        ),
        patch("authstatus_api.pdf_intake.worker.recognize_pdf_pages") as recognize,
    ):
        _extract_pdf_ocr_worker(b"%PDF-synthetic", (1,), tmp_path, connection)
    recognize.assert_not_called()
    connection.send_bytes.assert_called_once_with(b'["extraction_error", []]')
    connection.close.assert_called_once()


def test_isolated_ocr_reports_missing_model(tmp_path):
    result = extract_pdf_text_isolated(synthetic_pdf(), ocr_tessdata_path=tmp_path)
    assert result.page_count == 1
    assert result.ocr_status == "unavailable"
    assert result.ocr_page_texts == ()


def test_isolated_ocr_recognizes_sparse_pdf_text():
    tessdata = os.environ.get("CAREQFLOW_OCR_TEST_TESSDATA")
    if tessdata is None:
        pytest.skip("Local OCR test language data is not configured.")

    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=200)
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
    stream.set_data(b"BT /F1 24 Tf 30 130 Td (TOTAL 17) Tj ET")
    page.replace_contents(ContentStream(stream, writer))
    output = BytesIO()
    writer.write(output)

    result = extract_pdf_text_isolated(
        output.getvalue(), ocr_tessdata_path=Path(tessdata)
    )
    assert result.ocr_status == "completed"
    assert result.page_texts == ("TOTAL 17",)
    assert result.ocr_page_texts == ((1, "TOTAL 17"),)


def test_ocr_prioritizes_raster_pages_over_blank_pages(tmp_path):
    native = replace(
        native_result(
            "", "", "", "", "A synthetic paragraph of machine-readable text", ""
        ),
        image_pages=(5, 6),
    )
    texts = ((1, ""), (2, ""), (5, "Mixed text"), (6, "Scanned text"))
    with patch(
        "authstatus_api.pdf_intake.worker._run_worker",
        side_effect=[("ok", native), ("ok", texts)],
    ) as run:
        result = extract_pdf_text_isolated(
            b"%PDF-synthetic", ocr_tessdata_path=tmp_path
        )
    assert result.ocr_status == "limited"
    assert result.ocr_page_texts == texts
    assert run.call_args_list[1].args[1][1] == (1, 2, 5, 6)
