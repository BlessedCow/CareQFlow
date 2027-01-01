from __future__ import annotations

import json
import logging
import math
import os
from collections.abc import Callable
from dataclasses import asdict, replace
from functools import partial
from multiprocessing import get_context
from multiprocessing.connection import Connection
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from time import monotonic
from typing import Literal, TypeVar

from pydantic import TypeAdapter, ValidationError

from authstatus_api.pdf_intake.extractor import (
    MAX_EXTRACTED_TEXT_CHARACTERS,
    MAX_FORM_FIELD_CHARACTERS,
    MAX_FORM_FIELDS,
    MAX_PDF_PAGES,
    MINIMUM_USABLE_TEXT_CHARACTERS,
    EncryptedPdfError,
    InvalidPdfError,
    OversizedPdfError,
    PdfExtractionError,
    PdfMarkedResponse,
    PdfTextExtractionResult,
    extract_pdf_text,
)
from authstatus_api.pdf_intake.ocr import (
    MAX_OCR_PAGES,
    MAX_OCR_TEXT_CHARACTERS,
    PdfOcrUnavailableError,
    recognize_pdf_pages,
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


_WORKER_RESULT_ADAPTER = TypeAdapter(
    tuple[PdfWorkerStatus, PdfTextExtractionResult | None]
)
_OCR_RESULT_ADAPTER = TypeAdapter(
    tuple[Literal["ok", "unavailable", "extraction_error"], tuple[tuple[int, str], ...]]
)
_MARK_RESULT_ADAPTER = TypeAdapter(tuple[PdfMarkedResponse, ...])
WorkerResult = TypeVar("WorkerResult")


class PdfExtractionTimeoutError(PdfExtractionError):
    pass


def _send_worker_result(
    connection: Connection,
    status: PdfWorkerStatus,
    result: PdfTextExtractionResult | None = None,
) -> None:
    try:
        try:
            payload = json.dumps(
                (status, asdict(result) if result is not None else None)
            ).encode("ascii")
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
    *,
    detect_images: bool = False,
) -> None:
    logging.getLogger("pypdf").setLevel(logging.CRITICAL + 1)
    try:
        apply_worker_memory_limit()
        result = extract_pdf_text(pdf_bytes, detect_images=detect_images)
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


def _silence_ocr_diagnostics() -> None:
    logging.disable(logging.CRITICAL)
    with open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)


def _extract_pdf_ocr_worker(
    pdf_bytes: bytes,
    page_numbers: tuple[int, ...],
    tessdata_path: Path,
    connection: Connection,
) -> None:
    try:
        apply_worker_memory_limit()
        _silence_ocr_diagnostics()
        os.environ["OMP_THREAD_LIMIT"] = "1"
        os.environ["OMP_NUM_THREADS"] = "1"
        texts = recognize_pdf_pages(
            pdf_bytes, page_numbers, tessdata_path=tessdata_path
        )
        payload = json.dumps(("ok", tuple(texts.items()))).encode("ascii")
        if len(payload) > MAX_WORKER_MESSAGE_BYTES:
            payload = b'["extraction_error", []]'
    except PdfOcrUnavailableError:
        payload = b'["unavailable", []]'
    except Exception:
        payload = b'["extraction_error", []]'
    try:
        connection.send_bytes(payload)
    except OSError:
        pass
    finally:
        connection.close()


def _receive_worker_payload(
    connection: Connection, messages: Queue[bytes | Exception]
) -> None:
    try:
        messages.put_nowait(connection.recv_bytes(maxlength=MAX_WORKER_MESSAGE_BYTES))
    except Exception as error:
        messages.put_nowait(error)


def _run_worker(
    target: Callable[..., None],
    args: tuple[object, ...],
    adapter: TypeAdapter[WorkerResult],
    *,
    deadline: float,
) -> WorkerResult:
    parent_connection, child_connection = _PROCESS_CONTEXT.Pipe(duplex=False)
    process = _PROCESS_CONTEXT.Process(
        target=target,
        args=(*args, child_connection),
    )
    reader: Thread | None = None
    completed = False

    try:
        process.start()
        child_connection.close()
        messages: Queue[bytes | Exception] = Queue(maxsize=1)
        reader = Thread(
            target=_receive_worker_payload,
            args=(parent_connection, messages),
            daemon=True,
        )
        reader.start()
        try:
            payload = messages.get(timeout=max(0.0, deadline - monotonic()))
        except Empty as error:
            raise PdfExtractionTimeoutError("PDF extraction timed out.") from error
        if monotonic() >= deadline:
            raise PdfExtractionTimeoutError("PDF extraction timed out.")
        if isinstance(payload, Exception):
            raise PdfExtractionError(
                "The uploaded PDF could not be processed."
            ) from payload
        result = adapter.validate_json(payload, strict=True)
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

    return result


def _read_native_result(
    pdf_bytes: bytes,
    *,
    deadline: float,
    detect_images: bool,
) -> PdfTextExtractionResult:
    status, result = _run_worker(
        partial(_extract_pdf_text_worker, detect_images=detect_images),
        (pdf_bytes,),
        _WORKER_RESULT_ADAPTER,
        deadline=deadline,
    )
    if status == "ok" and result is not None:
        if (
            result.ocr_status != "not_requested"
            or bool(result.ocr_page_texts)
            or bool(result.marked_responses)
            or result.page_count != len(result.page_texts)
            or tuple(sorted(set(result.image_pages))) != result.image_pages
            or any(
                not 1 <= number <= result.page_count for number in result.image_pages
            )
            or (not detect_images and bool(result.image_pages))
            or not 0 <= result.page_count <= MAX_PDF_PAGES
            or sum(map(len, result.page_texts)) > MAX_EXTRACTED_TEXT_CHARACTERS
            or result.combined_text
            != "\n\n".join(text for text in result.page_texts if text)
            or len(result.form_fields) > MAX_FORM_FIELDS
            or sum(
                len(field.name) + len(field.value) + len(field.field_type)
                for field in result.form_fields
            )
            > MAX_EXTRACTED_TEXT_CHARACTERS
            or any(
                max(len(field.name), len(field.value), len(field.field_type))
                > MAX_FORM_FIELD_CHARACTERS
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


def _extract_pdf_text_with_ocr(
    pdf_bytes: bytes,
    *,
    timeout_seconds: float = DEFAULT_PDF_EXTRACTION_TIMEOUT_SECONDS,
    ocr_tessdata_path: Path | None = None,
) -> PdfTextExtractionResult:
    if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be finite and greater than zero.")

    deadline = monotonic() + timeout_seconds
    result = _read_native_result(
        pdf_bytes, deadline=deadline, detect_images=ocr_tessdata_path is not None
    )
    if ocr_tessdata_path is None:
        return result

    sparse_pages = tuple(
        number
        for number, text in enumerate(result.page_texts, start=1)
        if sum(character.isalnum() for character in text)
        < MINIMUM_USABLE_TEXT_CHARACTERS
    )
    eligible_pages = (
        tuple(number for number in sparse_pages if number in result.image_pages)
        + tuple(number for number in result.image_pages if number not in sparse_pages)
        + tuple(number for number in sparse_pages if number not in result.image_pages)
    )
    if not eligible_pages:
        return replace(result, ocr_status="not_needed")

    page_numbers = tuple(sorted(eligible_pages[:MAX_OCR_PAGES]))
    if monotonic() >= deadline:
        return replace(result, ocr_status="timed_out")

    try:
        status, texts = _run_worker(
            _extract_pdf_ocr_worker,
            (pdf_bytes, page_numbers, ocr_tessdata_path),
            _OCR_RESULT_ADAPTER,
            deadline=deadline,
        )
        if status != "ok":
            return replace(
                result,
                ocr_status="unavailable" if status == "unavailable" else "failed",
            )
        if (
            tuple(number for number, _ in texts) != page_numbers
            or sum(len(text) for _, text in texts) > MAX_OCR_TEXT_CHARACTERS
        ):
            return replace(result, ocr_status="failed")
    except PdfExtractionTimeoutError:
        return replace(result, ocr_status="timed_out")
    except Exception:
        return replace(result, ocr_status="failed")

    return replace(
        result,
        ocr_page_texts=texts,
        ocr_status="limited" if len(eligible_pages) > MAX_OCR_PAGES else "completed",
    )


def _extract_assessment_marks_worker(
    pdf_bytes: bytes,
    instrument: str,
    tessdata_path: Path,
    raster_pages: tuple[int, ...],
    connection: Connection,
) -> None:
    try:
        apply_worker_memory_limit()
        _silence_ocr_diagnostics()
        os.environ["OMP_THREAD_LIMIT"] = "1"
        os.environ["OMP_NUM_THREADS"] = "1"
        from authstatus_api.pdf_intake.assessment_marks import (
            recognize_assessment_marks,
        )

        marks = recognize_assessment_marks(
            pdf_bytes, instrument, tessdata_path, raster_pages
        )
        payload = json.dumps([asdict(mark) for mark in marks]).encode("ascii")
        if len(payload) > MAX_WORKER_MESSAGE_BYTES:
            payload = b"[]"
    except Exception:
        payload = b"[]"
    try:
        connection.send_bytes(payload)
    except OSError:
        pass
    finally:
        connection.close()


def extract_pdf_text_isolated(
    pdf_bytes: bytes,
    *,
    timeout_seconds: float = DEFAULT_PDF_EXTRACTION_TIMEOUT_SECONDS,
    ocr_tessdata_path: Path | None = None,
    assessment_responses: bool = False,
) -> PdfTextExtractionResult:
    deadline = monotonic() + timeout_seconds
    extraction = _extract_pdf_text_with_ocr(
        pdf_bytes, timeout_seconds=timeout_seconds, ocr_tessdata_path=ocr_tessdata_path
    )
    if not assessment_responses or ocr_tessdata_path is None or monotonic() >= deadline:
        return extraction

    from authstatus_api.pdf_intake.assessment_preview import parse_assessment_pdf
    from authstatus_api.pdf_intake.assessment_responses import response_rule

    preview = parse_assessment_pdf(extraction)
    if preview.instrument is None or preview.calculated_score is not None:
        return extraction
    rule = response_rule(preview.instrument.value)
    if (
        rule is None
        or preview.response_status == "ambiguous"
        or extraction.page_count > MAX_OCR_PAGES
        or monotonic() >= deadline
    ):
        return extraction
    try:
        marks = _run_worker(
            _extract_assessment_marks_worker,
            (
                pdf_bytes,
                preview.instrument.value,
                ocr_tessdata_path,
                extraction.image_pages,
            ),
            _MARK_RESULT_ADAPTER,
            deadline=deadline,
        )
    except PdfExtractionError:
        return extraction
    if (
        len(marks) != rule.item_count
        or tuple(mark.item for mark in marks) != tuple(range(1, rule.item_count + 1))
        or any(not 1 <= mark.page_number <= extraction.page_count for mark in marks)
        or any(
            mark.answer not in {None, "yes", "no", "0", "1", "2", "3", "4"}
            for mark in marks
        )
        or any(mark.ambiguous and mark.answer is not None for mark in marks)
    ):
        return extraction
    return replace(extraction, marked_responses=marks)
