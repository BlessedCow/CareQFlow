from __future__ import annotations

from io import BytesIO
from threading import Event
from unittest.mock import Mock, patch

import pytest
from pypdf import PdfWriter

from authstatus_api.pdf_intake.extractor import (
    EncryptedPdfError,
    InvalidPdfError,
    PdfExtractionError,
)
from authstatus_api.pdf_intake.worker import (
    PdfExtractionTimeoutError,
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
