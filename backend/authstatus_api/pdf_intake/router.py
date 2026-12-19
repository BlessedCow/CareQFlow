from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from threading import BoundedSemaphore
from typing import NoReturn, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.routing import APIRoute
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import ClientDisconnect

from authstatus_api.audit.service import record_audit_event
from authstatus_api.pdf_intake.assessment_preview import (
    AssessmentPdfPreviewResponse,
    parse_assessment_pdf,
)
from authstatus_api.pdf_intake.extractor import (
    EncryptedPdfError,
    InvalidPdfError,
    OversizedPdfError,
    PdfExtractionError,
    PdfTextExtractionResult,
)
from authstatus_api.pdf_intake.request_body import (
    PdfRequestBodyTooLargeError,
    read_pdf_request_body,
)
from authstatus_api.pdf_intake.schemas import (
    MAX_CANDIDATE_CHARACTERS,
    PdfIntakeCandidate,
    PdfIntakePreviewResponse,
)
from authstatus_api.pdf_intake.templates.models import ExtractedValue
from authstatus_api.pdf_intake.templates.registry import parse_pdf_intake
from authstatus_api.pdf_intake.worker import (
    PdfExtractionTimeoutError,
    extract_pdf_text_isolated,
)
from authstatus_api.security.dependencies import (
    extract_session_token,
    get_current_user,
    require_role,
)
from authstatus_api.security.users import get_user_for_session_token

MAX_CONCURRENT_PDF_PREVIEWS = 2
PDF_UPLOAD_TIMEOUT_SECONDS = 30.0
_pdf_preview_slots = BoundedSemaphore(MAX_CONCURRENT_PDF_PREVIEWS)

NO_STORE_HEADERS = {
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "Expires": "0",
}


class PdfIntakeRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                response = await handler(request)
            except StarletteHTTPException as error:
                error.headers = {**(error.headers or {}), **NO_STORE_HEADERS}
                raise
            response.headers.update(NO_STORE_HEADERS)
            return response

        return handle


router = APIRouter(
    prefix="/api/pdf-intake",
    tags=["pdf-intake"],
    route_class=PdfIntakeRoute,
)

PdfIntakeUser = Depends(require_role("Admin", "UR"))


def _raise_pdf_error(
    *,
    status_code: int,
    detail: str,
) -> NoReturn:
    raise HTTPException(
        status_code=status_code,
        detail=detail,
        headers=NO_STORE_HEADERS,
    )


def _candidate(
    extracted_value: ExtractedValue | None,
) -> PdfIntakeCandidate | None:
    if extracted_value is None:
        return None

    if not extracted_value.value.strip() or len(extracted_value.value) > MAX_CANDIDATE_CHARACTERS:
        _raise_pdf_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The uploaded PDF could not be processed.",
        )

    return PdfIntakeCandidate(
        value=extracted_value.value,
        source=extracted_value.source.value,
        confidence=extracted_value.confidence.value,
        needs_review=extracted_value.needs_review,
    )


def _candidate_count(
    preview: PdfIntakePreviewResponse,
) -> int:
    candidate_fields = (
        preview.facility,
        preview.client_name,
        preview.admit_date_range,
        preview.date_of_birth,
        preview.insurance,
        preview.insurance_phone,
        preview.authorization_phone,
        preview.medical_member_id,
        preview.medical_group_number,
        preview.behavioral_health_member_id,
        preview.behavioral_health_group_number,
    )

    return sum(candidate is not None for candidate in candidate_fields)


def _recheck_preview_access(request: Request, original_user: dict) -> dict:
    user = get_user_for_session_token(extract_session_token(request), touch=False)
    if user is None or user["id"] != original_user["id"]:
        raise HTTPException(status_code=401, detail="Authentication required.")
    user = get_current_user(user)
    if user["role"] not in {"Admin", "UR"}:
        raise HTTPException(status_code=403, detail="Operation not permitted for this role.")
    return user


PreviewResult = TypeVar("PreviewResult")


async def _extract_and_parse_preview(
    request: Request,
    parser: Callable[[PdfTextExtractionResult], PreviewResult],
) -> tuple[PdfTextExtractionResult, PreviewResult]:
    content_type = (
        request.headers.get("content-type", "").partition(";")[0].strip().lower()
    )

    if content_type != "application/pdf":
        _raise_pdf_error(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="The request must contain a PDF.",
        )

    if not _pdf_preview_slots.acquire(blocking=False):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PDF preview capacity is temporarily unavailable.",
            headers={"Retry-After": "1"},
        )

    try:
        async with asyncio.timeout(PDF_UPLOAD_TIMEOUT_SECONDS):
            pdf_bytes = await read_pdf_request_body(request)
        extraction_result = await run_in_threadpool(extract_pdf_text_isolated, pdf_bytes)
        parsed = await run_in_threadpool(parser, extraction_result)
    except TimeoutError:
        _raise_pdf_error(
            status_code=status.HTTP_408_REQUEST_TIMEOUT,
            detail="The PDF upload timed out.",
        )
    except ClientDisconnect:
        _raise_pdf_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The PDF upload was interrupted.",
        )
    except (
        PdfRequestBodyTooLargeError,
        OversizedPdfError,
    ):
        _raise_pdf_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The uploaded PDF exceeds the allowed file size.",
        )
    except EncryptedPdfError:
        _raise_pdf_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Encrypted PDFs are not supported.",
        )
    except InvalidPdfError:
        _raise_pdf_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The uploaded PDF could not be read.",
        )
    except PdfExtractionTimeoutError:
        _raise_pdf_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The uploaded PDF could not be processed in time.",
        )
    except PdfExtractionError:
        _raise_pdf_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The uploaded PDF could not be processed.",
        )
    finally:
        _pdf_preview_slots.release()

    return extraction_result, parsed


@router.post(
    "/preview",
    response_model=PdfIntakePreviewResponse,
)
async def preview_pdf_intake(
    request: Request,
    response: Response,
    current_user: dict = PdfIntakeUser,
) -> PdfIntakePreviewResponse:
    extraction_result, parsed = await _extract_and_parse_preview(request, parse_pdf_intake)

    preview = PdfIntakePreviewResponse(
        template_id=parsed.template_id,
        template_matched=parsed.is_match,
        facility=_candidate(parsed.facility),
        client_name=_candidate(parsed.patient_name),
        admit_date_range=_candidate(parsed.admit_date_range),
        date_of_birth=_candidate(parsed.patient_dob),
        insurance=_candidate(parsed.insurance_company),
        insurance_phone=_candidate(parsed.insurance_phone),
        authorization_phone=_candidate(parsed.authorization_phone),
        medical_member_id=_candidate(parsed.medical_member_id),
        medical_group_number=_candidate(parsed.medical_group_number),
        behavioral_health_member_id=_candidate(parsed.behavioral_health_member_id),
        behavioral_health_group_number=_candidate(
            parsed.behavioral_health_group_number
        ),
        has_usable_text=extraction_result.has_usable_text,
    )

    current_user = await run_in_threadpool(_recheck_preview_access, request, current_user)
    response.headers.update(NO_STORE_HEADERS)

    record_audit_event(
        action="pdf_intake.preview",
        resource_type="pdf_intake",
        user=current_user,
        metadata={
            "template_matched": preview.template_matched,
            "candidate_count": _candidate_count(preview),
            "has_usable_text": preview.has_usable_text,
        },
        request=request,
    )

    return preview



@router.post(
    "/assessment-preview",
    response_model=AssessmentPdfPreviewResponse,
)
async def preview_assessment_pdf(
    request: Request,
    response: Response,
    current_user: dict = PdfIntakeUser,
) -> AssessmentPdfPreviewResponse:
    _, preview = await _extract_and_parse_preview(request, parse_assessment_pdf)
    current_user = await run_in_threadpool(_recheck_preview_access, request, current_user)
    response.headers.update(NO_STORE_HEADERS)

    record_audit_event(
        action="clinical_assessment.pdf_preview",
        resource_type="clinical_assessment",
        user=current_user,
        metadata={
            "candidate_count": sum(
                candidate is not None
                for candidate in (
                    preview.instrument, preview.score, preview.assessed_at,
                    preview.instrument_version, preview.scoring_method,
                )
            ) + len(preview.results),
            "has_usable_text": preview.has_usable_text,
            "ambiguous": preview.ambiguous,
        },
        request=request,
    )
    return preview
