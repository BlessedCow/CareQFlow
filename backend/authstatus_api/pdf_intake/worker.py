from __future__ import annotations

import json
import logging
from dataclasses import asdict
from multiprocessing import get_context
from multiprocessing.connection import Connection
from typing import Literal

from pydantic import TypeAdapter, ValidationError

from authstatus_api.pdf_intake.extractor import (
    MAX_EXTRACTED_TEXT_CHARACTERS,
    MAX_FORM_FIELD_CHARACTERS,
    MAX_FORM_FIELDS,
    MAX_PDF_PAGES,
    EncryptedPdfError,
    InvalidPdfError,
    OversizedPdfError,
    PdfExtractionError,
    PdfTextExtractionResult,
    extract_pdf_text,
)

DEFAULT_PDF_EXTRACTION_TIMEOUT_SECONDS = 10.0
MAX_WORKER_MESSAGE_BYTES = 40 * 1024 * 1024
_PROCESS_CONTEXT = get_context("spawn")

PdfWorkerStatus = Literal[
    "ok",
    "encrypted",
    "invalid",
    "oversized",
    "extraction_error",
]


_WORKER_RESULT_ADAPTER = TypeAdapter(tuple[PdfWorkerStatus, PdfTextExtractionResult | None])


class PdfExtractionTimeoutError(PdfExtractionError):
    pass


def _send_worker_result(
    connection: Connection,
    status: PdfWorkerStatus,
    result: PdfTextExtractionResult | None = None,
) -> None:
    try:
        try:
            payload = json.dumps((status, asdict(result) if result is not None else None)).encode("ascii")
        except (TypeError, ValueError):
            payload = b'["extraction_error", null]'
        if len(payload) > MAX_WORKER_MESSAGE_BYTES:
            payload = b'["extraction_error", null]'
        connection.send_bytes(payload)
    except OSError:
        # The request may have timed out and closed its pipe.
        pass
    finally:
        connection.close()


def _extract_pdf_text_worker(
    pdf_bytes: bytes,
    connection: Connection,
) -> None:
    logging.getLogger("pypdf").setLevel(logging.CRITICAL + 1)
    try:
        result = extract_pdf_text(pdf_bytes)
    except EncryptedPdfError:
        _send_worker_result(connection, "encrypted")
    except InvalidPdfError:
        _send_worker_result(connection, "invalid")
    except OversizedPdfError:
        _send_worker_result(connection, "oversized")
    except Exception:
        _send_worker_result(connection, "extraction_error")
    else:
        _send_worker_result(connection, "ok", result)


def extract_pdf_text_isolated(
    pdf_bytes: bytes,
    *,
    timeout_seconds: float = DEFAULT_PDF_EXTRACTION_TIMEOUT_SECONDS,
) -> PdfTextExtractionResult:
    if timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be greater than zero.")

    parent_connection, child_connection = _PROCESS_CONTEXT.Pipe(duplex=False)
    process = _PROCESS_CONTEXT.Process(
        target=_extract_pdf_text_worker,
        args=(pdf_bytes, child_connection),
    )

    try:
        process.start()
        child_connection.close()
        if not parent_connection.poll(timeout_seconds):
            raise PdfExtractionTimeoutError("PDF extraction timed out.")
        payload = parent_connection.recv_bytes(maxlength=MAX_WORKER_MESSAGE_BYTES)
        status, result = _WORKER_RESULT_ADAPTER.validate_json(payload, strict=True)
    except (EOFError, OSError, ValidationError) as error:
        raise PdfExtractionError("The uploaded PDF could not be processed.") from error
    finally:
        parent_connection.close()
        child_connection.close()
        if process.pid is not None:
            process.join(timeout=1)
            if process.is_alive():
                process.terminate()
                process.join(timeout=1)
            if process.is_alive():
                process.kill()
                process.join(timeout=1)
        if not process.is_alive():
            process.close()

    if status == "ok" and result is not None:
        if (
            result.page_count != len(result.page_texts)
            or not 0 <= result.page_count <= MAX_PDF_PAGES
            or sum(map(len, result.page_texts)) > MAX_EXTRACTED_TEXT_CHARACTERS
            or result.combined_text != "\n\n".join(text for text in result.page_texts if text)
            or len(result.form_fields) > MAX_FORM_FIELDS
            or sum(
                len(field.name) + len(field.value) + len(field.field_type)
                for field in result.form_fields
            ) > MAX_EXTRACTED_TEXT_CHARACTERS
            or any(
                max(len(field.name), len(field.value), len(field.field_type)) > MAX_FORM_FIELD_CHARACTERS
                or not 1 <= field.page_number <= result.page_count
                for field in result.form_fields
            )
        ):
            raise PdfExtractionError("The uploaded PDF could not be processed.")
        return result

    if status == "encrypted":
        raise EncryptedPdfError("Encrypted PDFs are not supported.")

    if status == "invalid":
        raise InvalidPdfError("The uploaded PDF could not be read.")

    if status == "oversized":
        raise OversizedPdfError("The uploaded PDF exceeds the allowed file size.")

    raise PdfExtractionError("The uploaded PDF could not be processed.")
