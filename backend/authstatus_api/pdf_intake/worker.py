from __future__ import annotations

import json
import logging
import math
from dataclasses import asdict
from multiprocessing import get_context
from multiprocessing.connection import Connection
from queue import Empty, Queue
from threading import Thread
from time import monotonic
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
from authstatus_api.pdf_intake.worker_limits import apply_worker_memory_limit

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
        apply_worker_memory_limit()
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


def _receive_worker_payload(connection: Connection, messages: Queue[bytes | Exception]) -> None:
    try:
        messages.put_nowait(connection.recv_bytes(maxlength=MAX_WORKER_MESSAGE_BYTES))
    except Exception as error:
        messages.put_nowait(error)


def extract_pdf_text_isolated(
    pdf_bytes: bytes,
    *,
    timeout_seconds: float = DEFAULT_PDF_EXTRACTION_TIMEOUT_SECONDS,
) -> PdfTextExtractionResult:
    if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be finite and greater than zero.")

    deadline = monotonic() + timeout_seconds
    parent_connection, child_connection = _PROCESS_CONTEXT.Pipe(duplex=False)
    process = _PROCESS_CONTEXT.Process(
        target=_extract_pdf_text_worker,
        args=(pdf_bytes, child_connection),
    )
    reader: Thread | None = None
    completed = False

    try:
        process.start()
        child_connection.close()
        messages: Queue[bytes | Exception] = Queue(maxsize=1)
        reader = Thread(target=_receive_worker_payload, args=(parent_connection, messages), daemon=True)
        reader.start()
        try:
            payload = messages.get(timeout=max(0.0, deadline - monotonic()))
        except Empty as error:
            raise PdfExtractionTimeoutError("PDF extraction timed out.") from error
        if monotonic() >= deadline:
            raise PdfExtractionTimeoutError("PDF extraction timed out.")
        if isinstance(payload, Exception):
            raise PdfExtractionError("The uploaded PDF could not be processed.") from payload
        status, result = _WORKER_RESULT_ADAPTER.validate_json(payload, strict=True)
        completed = True
    except (EOFError, OSError, ValidationError) as error:
        raise PdfExtractionError("The uploaded PDF could not be processed.") from error
    finally:
        child_connection.close()
        if process.pid is not None:
            if completed:
                process.join(timeout=min(1.0, max(0.0, deadline - monotonic())))
            if process.is_alive():
                process.terminate()
                process.join(timeout=1)
            if process.is_alive():
                process.kill()
                process.join(timeout=1)
        if reader is not None:
            reader.join(timeout=1)
        parent_connection.close()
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
