from __future__ import annotations

import asyncio
from base64 import b64decode
from threading import BoundedSemaphore
from typing import Any, NoReturn
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from authstatus_api.audit.service import audit_field_names, record_audit_event
from authstatus_api.authorizations.assessment_evidence import MAX_ASSESSMENT_PDF_BYTES
from authstatus_api.authorizations.assessment_instruments import (
    ASSESSMENT_INSTRUMENTS,
)
from authstatus_api.authorizations.clinical_assessments import (
    ClinicalAssessmentHasDocumentsError,
    InvalidClinicalAssessmentError,
    create_clinical_assessment,
    delete_clinical_assessment,
    list_clinical_assessments,
    update_clinical_assessment,
)
from authstatus_api.authorizations.data_quality import review_decisions
from authstatus_api.authorizations.decision_snapshots import (
    InvalidAuthDecisionSnapshotError,
    create_auth_decision_snapshot,
    list_auth_decision_snapshots,
)
from authstatus_api.authorizations.documents import (
    ASSESSMENT_DOCUMENT_TYPE,
    AuthDocumentLimitError,
    InvalidAuthDocumentError,
    InvalidAuthDocumentTypeError,
    RequiredAssessmentDocumentError,
    create_auth_document,
    delete_auth_document,
    get_auth_document_pdf,
    list_auth_documents,
)
from authstatus_api.authorizations.events import (
    create_auth_event,
    delete_auth_event,
    list_auth_events,
    update_auth_event,
)
from authstatus_api.authorizations.loc_episodes import (
    InvalidAuthLocEpisodeError,
    OverlappingAuthLocEpisodeError,
    create_auth_loc_episode,
    delete_auth_loc_episode,
    list_auth_loc_episodes,
    update_auth_loc_episode,
)
from authstatus_api.authorizations.quality_alert_management import (
    QualityReviewRequest,
    manage_quality_alerts,
)
from authstatus_api.authorizations.quality_alerts import attach_quality_alerts
from authstatus_api.authorizations.records import (
    create_auth,
    delete_auth,
    get_auth,
    list_auths,
    restore_voided_auth,
    update_auth,
    void_auth,
)
from authstatus_api.authorizations.state import VoidedAuthorizationError
from authstatus_api.notes.registered_name_reviews import queue_registered_name_reviews
from authstatus_api.pdf_intake.request_body import (
    PdfRequestBodyTooLargeError,
    read_pdf_request_body,
)
from authstatus_api.pdf_intake.score_provenance import ImportedScore, verify_score_proof
from authstatus_api.schemas import (
    AssessmentDocumentListResponse,
    AssessmentDocumentRecord,
    AuthCreate,
    AuthDecisionHistoryRecord,
    AuthDecisionSnapshotCreate,
    AuthDecisionSnapshotListResponse,
    AuthDecisionSnapshotRecord,
    AuthDeleteRequest,
    AuthDocumentListResponse,
    AuthDocumentRecord,
    AuthEventCreate,
    AuthEventListResponse,
    AuthEventRecord,
    AuthEventUpdate,
    AuthListResponse,
    AuthLocEpisodeCreate,
    AuthLocEpisodeListResponse,
    AuthLocEpisodeRecord,
    AuthLocEpisodeUpdate,
    AuthRecord,
    AuthUpdate,
    AuthVoidRequest,
    ClinicalAssessmentCreate,
    ClinicalAssessmentHistoryRecord,
    ClinicalAssessmentInstrument,
    ClinicalAssessmentInstrumentListResponse,
    ClinicalAssessmentListResponse,
    ClinicalAssessmentRecord,
    ClinicalAssessmentUpdate,
    DeleteResponse,
)
from authstatus_api.security.auth_delete_challenges import (
    AuthDeleteChallengeError,
    authorize_auth_delete_in_transaction,
    create_auth_delete_challenge,
    find_auth_delete_totp_step,
    get_active_auth_delete_challenge,
    record_failed_auth_delete_attempt,
)
from authstatus_api.security.dependencies import (
    extract_session_token,
    get_current_user,
    require_role,
)
from authstatus_api.security.mfa import get_user_mfa_secret
from authstatus_api.security.users import get_user_for_session_token

router = APIRouter(prefix="/api/auths", tags=["auths"])
ReadAuthUser = Depends(get_current_user)
WriteAuthUser = Depends(require_role("Admin", "UR"))
AdminAuthUser = Depends(require_role("Admin"))


NO_STORE_HEADERS = {
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "Expires": "0",
}


MAX_ASSESSMENT_PDF_BASE64_LENGTH = 4 * ((MAX_ASSESSMENT_PDF_BYTES + 2) // 3)
MAX_ASSESSMENT_UPLOAD_BYTES = MAX_ASSESSMENT_PDF_BASE64_LENGTH + 64 * 1024
ASSESSMENT_UPLOAD_TIMEOUT_SECONDS = 30.0
_assessment_upload_slots = BoundedSemaphore(2)


class AssessmentWithDocumentUpload(BaseModel):
    assessment: ClinicalAssessmentCreate
    filename: str = Field(max_length=160)
    score_proof: str | None = Field(default=None, max_length=2048)
    pdf_base64: str = Field(min_length=1, max_length=MAX_ASSESSMENT_PDF_BASE64_LENGTH)

    model_config = ConfigDict(extra="forbid")


def _raise_document_error(
    *,
    status_code: int,
    detail: str,
) -> NoReturn:
    raise HTTPException(
        status_code=status_code,
        detail=detail,
        headers=NO_STORE_HEADERS,
    )


def _validate_pdf_content_type(request: Request) -> None:
    content_type = (
        request.headers.get("content-type", "").partition(";")[0].strip().lower()
    )

    if content_type != "application/pdf":
        _raise_document_error(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="The request must contain a PDF.",
        )


def _download_headers(filename: str) -> dict[str, str]:
    safe_filename = (
        filename.replace("\\", "_")
        .replace("/", "_")
        .replace('"', "")
        .replace("\r", "")
        .replace("\n", "")
        .strip()
    )

    if not safe_filename:
        safe_filename = "authorization-document.pdf"

    return {
        **NO_STORE_HEADERS,
        "Content-Disposition": (
            "attachment; " f"filename*=UTF-8''{quote(safe_filename)}"
        ),
    }


@router.get("", response_model=AuthListResponse)
def read_auths(
    request: Request,
    response: Response,
    current_user: dict = ReadAuthUser,
) -> AuthListResponse:
    records = list_auths()
    response.headers.update(NO_STORE_HEADERS)

    record_audit_event(
        action="auth.list",
        resource_type="auth",
        user=current_user,
        metadata={"result_count": len(records)},
        request=request,
    )

    return AuthListResponse(
        auths=[AuthRecord.model_validate(record) for record in records]
    )


@router.post("", response_model=AuthRecord, status_code=status.HTTP_201_CREATED)
def create_auth_record(
    payload: AuthCreate,
    request: Request,
    response: Response,
    current_user: dict = WriteAuthUser,
) -> AuthRecord:
    payload_data = payload.model_dump()

    def audit_create(
        conn: object,
        record: dict,
    ) -> None:
        queue_registered_name_reviews(conn, record, payload_data, current_user, request)
        record_audit_event(
            action="auth.create",
            resource_type="auth",
            resource_id=record["id"],
            user=current_user,
            metadata=audit_field_names(payload_data),
            request=request,
            conn=conn,
        )

    record = create_auth(
        payload_data,
        before_commit=audit_create,
    )

    response.headers.update(NO_STORE_HEADERS)
    return AuthRecord(**attach_quality_alerts([record])[0])


@router.post("/quality-alerts/review")
def review_quality_alerts(
    request: Request,
    response: Response,
    payload: QualityReviewRequest | None = None,
    current_user: dict = AdminAuthUser,
) -> dict[str, Any]:
    response.headers.update(NO_STORE_HEADERS)
    return {"alerts": manage_quality_alerts(current_user, request, payload)}


@router.get(
    "/clinical-assessments/instruments",
    response_model=ClinicalAssessmentInstrumentListResponse,
    dependencies=[ReadAuthUser],
)
def read_clinical_assessment_instruments() -> ClinicalAssessmentInstrumentListResponse:
    return ClinicalAssessmentInstrumentListResponse(
        instruments=[
            ClinicalAssessmentInstrument.model_validate(
                instrument,
                from_attributes=True,
            )
            for instrument in ASSESSMENT_INSTRUMENTS
        ]
    )


@router.get("/{auth_id}", response_model=AuthRecord)
def read_auth(
    auth_id: int,
    request: Request,
    response: Response,
    current_user: dict = ReadAuthUser,
) -> AuthRecord:
    record = get_auth(auth_id)

    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    record_audit_event(
        action="auth.read",
        resource_type="auth",
        resource_id=auth_id,
        user=current_user,
        request=request,
    )

    response.headers.update(NO_STORE_HEADERS)
    return AuthRecord(**attach_quality_alerts([record])[0])


@router.get("/{auth_id}/documents", response_model=AuthDocumentListResponse)
def read_auth_document_records(
    auth_id: int,
    request: Request,
    current_user: dict = ReadAuthUser,
) -> AuthDocumentListResponse:
    documents = list_auth_documents(auth_id)

    if documents is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    record_audit_event(
        action="auth_document.list",
        resource_type="auth_document",
        user=current_user,
        metadata={
            "auth_id": auth_id,
            "result_count": len(documents),
        },
        request=request,
    )

    return AuthDocumentListResponse(
        documents=[AuthDocumentRecord(**document) for document in documents]
    )


@router.post(
    "/{auth_id}/documents",
    response_model=AuthDocumentRecord,
    status_code=status.HTTP_201_CREATED,
)
async def create_auth_document_record(
    auth_id: int,
    document_type: str,
    request: Request,
    filename: str = "",
    current_user: dict = WriteAuthUser,
) -> AuthDocumentRecord:
    _validate_pdf_content_type(request)

    def audit_create_document(
        conn: object,
        document: dict,
    ) -> None:
        record_audit_event(
            action="auth_document.create",
            resource_type="auth_document",
            resource_id=document["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                "document_type": document["document_type"],
                "file_size_bytes": document["file_size_bytes"],
            },
            request=request,
            conn=conn,
        )

    try:
        pdf_bytes = await read_pdf_request_body(request)
        document = create_auth_document(
            auth_id,
            document_type=document_type,
            original_filename=filename,
            pdf_bytes=pdf_bytes,
            before_commit=audit_create_document,
        )
    except PdfRequestBodyTooLargeError:
        _raise_document_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The uploaded PDF exceeds the allowed file size.",
        )
    except AuthDocumentLimitError:
        _raise_document_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Authorization document storage limit exceeded.",
        )
    except InvalidAuthDocumentTypeError:
        _raise_document_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid authorization document type.",
        )
    except InvalidAuthDocumentError:
        _raise_document_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The uploaded document must be a PDF.",
        )

    except (ClinicalAssessmentHasDocumentsError, VoidedAuthorizationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if document is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    return AuthDocumentRecord(**document)


@router.get("/{auth_id}/documents/{document_id}/pdf")
def download_auth_document_pdf(
    auth_id: int,
    document_id: int,
    request: Request,
    current_user: dict = ReadAuthUser,
) -> Response:
    result = get_auth_document_pdf(auth_id, document_id)

    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Authorization document not found.",
        )

    document, pdf_bytes = result

    record_audit_event(
        action="auth_document.download",
        resource_type="auth_document",
        resource_id=document_id,
        user=current_user,
        metadata={
            "auth_id": auth_id,
            "document_type": document["document_type"],
        },
        request=request,
    )

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers=_download_headers(document["original_filename"]),
    )


@router.delete("/{auth_id}/documents/{document_id}", response_model=DeleteResponse)
def delete_auth_document_record(
    auth_id: int,
    document_id: int,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> DeleteResponse:
    def audit_delete_document(conn: object) -> None:
        record_audit_event(
            action="auth_document.delete",
            resource_type="auth_document",
            resource_id=document_id,
            user=current_user,
            metadata={"auth_id": auth_id},
            request=request,
            conn=conn,
        )

    try:
        deleted = delete_auth_document(
            auth_id,
            document_id,
            before_commit=audit_delete_document,
        )
    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Authorization document not found.",
        )

    return DeleteResponse(deleted=True, id=document_id)


@router.patch("/{auth_id}", response_model=AuthRecord)
def update_auth_record(
    auth_id: int,
    payload: AuthUpdate,
    request: Request,
    response: Response,
    current_user: dict = WriteAuthUser,
) -> AuthRecord:
    payload_data = payload.model_dump(exclude_unset=True)

    def audit_update(
        conn: object,
        record: dict,
    ) -> None:
        queue_registered_name_reviews(conn, record, payload_data, current_user, request)
        record_audit_event(
            action="auth.update",
            resource_type="auth",
            resource_id=record["id"],
            user=current_user,
            metadata=audit_field_names(payload_data),
            request=request,
            conn=conn,
        )

    try:
        record = update_auth(
            auth_id,
            payload_data,
            before_commit=audit_update,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    response.headers.update(NO_STORE_HEADERS)
    return AuthRecord(**attach_quality_alerts([record])[0])


@router.get("/{auth_id}/events", response_model=AuthEventListResponse)
def read_auth_events(
    auth_id: int,
    request: Request,
    current_user: dict = ReadAuthUser,
) -> AuthEventListResponse:
    events = list_auth_events(auth_id)

    if events is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    record_audit_event(
        action="auth_event.list",
        resource_type="auth_event",
        user=current_user,
        metadata={
            "auth_id": auth_id,
            "result_count": len(events),
        },
        request=request,
    )

    return AuthEventListResponse(events=[AuthEventRecord(**event) for event in events])


@router.post(
    "/{auth_id}/events",
    response_model=AuthEventRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_auth_event_record(
    auth_id: int,
    payload: AuthEventCreate,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> AuthEventRecord:
    payload_data = payload.model_dump()

    def audit_create_event(
        conn: object,
        event: dict,
    ) -> None:
        record_audit_event(
            action="auth_event.create",
            resource_type="auth_event",
            resource_id=event["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                **audit_field_names(payload_data),
            },
            request=request,
            conn=conn,
        )

    try:
        event = create_auth_event(
            auth_id,
            payload_data,
            before_commit=audit_create_event,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    return AuthEventRecord(**event)


@router.patch("/{auth_id}/events/{event_id}", response_model=AuthEventRecord)
def update_auth_event_record(
    auth_id: int,
    event_id: int,
    payload: AuthEventUpdate,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> AuthEventRecord:
    payload_data = payload.model_dump(exclude_unset=True)

    def audit_update_event(
        conn: object,
        event: dict,
    ) -> None:
        record_audit_event(
            action="auth_event.update",
            resource_type="auth_event",
            resource_id=event["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                **audit_field_names(payload_data),
            },
            request=request,
            conn=conn,
        )

    try:
        event = update_auth_event(
            auth_id,
            event_id,
            payload_data,
            before_commit=audit_update_event,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth event not found.",
        )

    return AuthEventRecord(**event)


@router.delete("/{auth_id}/events/{event_id}", response_model=DeleteResponse)
def delete_auth_event_record(
    auth_id: int,
    event_id: int,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> DeleteResponse:
    def audit_delete_event(conn: object) -> None:
        record_audit_event(
            action="auth_event.delete",
            resource_type="auth_event",
            resource_id=event_id,
            user=current_user,
            metadata={"auth_id": auth_id},
            request=request,
            conn=conn,
        )

    try:
        deleted = delete_auth_event(
            auth_id,
            event_id,
            before_commit=audit_delete_event,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth event not found.",
        )

    return DeleteResponse(deleted=True, id=event_id)


@router.get(
    "/{auth_id}/loc-episodes",
    response_model=AuthLocEpisodeListResponse,
)
def read_auth_loc_episodes(
    auth_id: int,
    request: Request,
    current_user: dict = ReadAuthUser,
) -> AuthLocEpisodeListResponse:
    episodes = list_auth_loc_episodes(auth_id)

    if episodes is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    record_audit_event(
        action="auth_loc_episode.list",
        resource_type="auth_loc_episode",
        user=current_user,
        metadata={
            "auth_id": auth_id,
            "result_count": len(episodes),
        },
        request=request,
    )

    return AuthLocEpisodeListResponse(
        episodes=[AuthLocEpisodeRecord(**episode) for episode in episodes]
    )


@router.post(
    "/{auth_id}/loc-episodes",
    response_model=AuthLocEpisodeRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_auth_loc_episode_record(
    auth_id: int,
    payload: AuthLocEpisodeCreate,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> AuthLocEpisodeRecord:
    payload_data = payload.model_dump()

    def audit_create_loc_episode(
        conn: object,
        episode: dict,
    ) -> None:
        record_audit_event(
            action="auth_loc_episode.create",
            resource_type="auth_loc_episode",
            resource_id=episode["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                **audit_field_names(payload_data),
            },
            request=request,
            conn=conn,
        )

    try:
        episode = create_auth_loc_episode(
            auth_id,
            payload_data,
            before_commit=audit_create_loc_episode,
        )
    except InvalidAuthLocEpisodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OverlappingAuthLocEpisodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if episode is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    return AuthLocEpisodeRecord(**episode)


@router.patch(
    "/{auth_id}/loc-episodes/{episode_id}",
    response_model=AuthLocEpisodeRecord,
)
def update_auth_loc_episode_record(
    auth_id: int,
    episode_id: int,
    payload: AuthLocEpisodeUpdate,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> AuthLocEpisodeRecord:
    payload_data = payload.model_dump(exclude_unset=True)

    def audit_update_loc_episode(
        conn: object,
        episode: dict,
    ) -> None:
        record_audit_event(
            action="auth_loc_episode.update",
            resource_type="auth_loc_episode",
            resource_id=episode["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                **audit_field_names(payload_data),
            },
            request=request,
            conn=conn,
        )

    try:
        episode = update_auth_loc_episode(
            auth_id,
            episode_id,
            payload_data,
            before_commit=audit_update_loc_episode,
        )
    except InvalidAuthLocEpisodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OverlappingAuthLocEpisodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if episode is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Authorization LOC episode not found.",
        )

    return AuthLocEpisodeRecord(**episode)


@router.delete(
    "/{auth_id}/loc-episodes/{episode_id}",
    response_model=DeleteResponse,
)
def delete_auth_loc_episode_record(
    auth_id: int,
    episode_id: int,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> DeleteResponse:
    def audit_delete_loc_episode(conn: object) -> None:
        record_audit_event(
            action="auth_loc_episode.delete",
            resource_type="auth_loc_episode",
            resource_id=episode_id,
            user=current_user,
            metadata={"auth_id": auth_id},
            request=request,
            conn=conn,
        )

    try:
        deleted = delete_auth_loc_episode(
            auth_id,
            episode_id,
            before_commit=audit_delete_loc_episode,
        )
    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Authorization LOC episode not found.",
        )

    return DeleteResponse(
        deleted=True,
        id=episode_id,
    )


@router.get(
    "/{auth_id}/clinical-assessments",
    response_model=ClinicalAssessmentListResponse,
)
def read_clinical_assessments(
    auth_id: int,
    request: Request,
    current_user: dict = ReadAuthUser,
) -> ClinicalAssessmentListResponse:
    assessments = list_clinical_assessments(auth_id, include_quality=True, include_documents=True)

    if assessments is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    record_audit_event(
        action="clinical_assessment.list",
        resource_type="clinical_assessment",
        user=current_user,
        metadata={
            "auth_id": auth_id,
            "result_count": len(assessments),
            "document_metadata_count": sum(len(row.get("documents", [])) for row in assessments),
        },
        request=request,
    )

    return ClinicalAssessmentListResponse(
        assessments=[
            ClinicalAssessmentHistoryRecord(**assessment) for assessment in assessments
        ]
    )


@router.post(
    "/{auth_id}/clinical-assessments",
    response_model=ClinicalAssessmentRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_clinical_assessment_record(
    auth_id: int,
    payload: ClinicalAssessmentCreate,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> ClinicalAssessmentRecord:
    return _create_clinical_assessment_response(auth_id, payload, request, current_user)


def _create_clinical_assessment_response(
    auth_id: int,
    payload: ClinicalAssessmentCreate,
    request: Request,
    current_user: dict,
    *,
    pdf_bytes: bytes | None = None,
    filename: str | None = None,
    imported_score: ImportedScore | None = None,
) -> ClinicalAssessmentRecord:
    payload_data = payload.model_dump()

    def audit_create_clinical_assessment(
        conn: object,
        assessment: dict,
    ) -> None:
        record_audit_event(
            action="clinical_assessment.create",
            resource_type="clinical_assessment",
            resource_id=assessment["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                **audit_field_names(payload_data),
            },
            request=request,
            conn=conn,
        )

    def audit_create_document(conn: object, document: dict) -> None:
        record_audit_event(
            action="clinical_assessment_document.create",
            resource_type="clinical_assessment_document",
            resource_id=document["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                "assessment_id": document["assessment_id"],
                "file_size_bytes": document["file_size_bytes"],
            },
            request=request,
            conn=conn,
        )

    try:
        assessment = create_clinical_assessment(
            auth_id,
            payload_data,
            pdf_bytes=pdf_bytes,
            original_filename=filename,
            imported_score=imported_score,
            before_commit=audit_create_clinical_assessment,
            document_before_commit=audit_create_document,
        )
    except AuthDocumentLimitError:
        _raise_document_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Authorization document storage limit exceeded.",
        )
    except InvalidAuthDocumentError:
        _raise_document_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The uploaded document must be a PDF.",
        )
    except InvalidClinicalAssessmentError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if assessment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    return ClinicalAssessmentRecord(**assessment)


def _save_assessment_upload(
    auth_id: int,
    body: bytes,
    request: Request,
    original_user: dict,
) -> ClinicalAssessmentRecord:
    try:
        upload = AssessmentWithDocumentUpload.model_validate_json(body)
        pdf_bytes = b64decode(upload.pdf_base64, validate=True)
    except (ValidationError, ValueError):
        _raise_document_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid assessment upload.",
        )

    if len(pdf_bytes) > MAX_ASSESSMENT_PDF_BYTES:
        _raise_document_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The uploaded PDF exceeds the allowed file size.",
        )

    user = get_user_for_session_token(extract_session_token(request), touch=False)
    if user is None or user["id"] != original_user["id"]:
        _raise_document_error(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    user = get_current_user(user)
    if user["role"] not in {"Admin", "UR"}:
        _raise_document_error(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operation not permitted for this role.",
        )

    imported_score = None
    if upload.score_proof:
        try:
            imported_score = verify_score_proof(upload.score_proof, user["id"], pdf_bytes)
        except ValueError:
            _raise_document_error(
                status_code=422, detail="Invalid or expired assessment preview. Extract again."
            )

    return _create_clinical_assessment_response(
        auth_id,
        upload.assessment,
        request,
        user,
        pdf_bytes=pdf_bytes,
        filename=upload.filename,
        imported_score=imported_score,
    )


@router.post(
    "/{auth_id}/clinical-assessments/with-document",
    response_model=ClinicalAssessmentRecord,
    status_code=status.HTTP_201_CREATED,
)
async def create_clinical_assessment_with_document(
    auth_id: int,
    request: Request,
    response: Response,
    current_user: dict = WriteAuthUser,
) -> ClinicalAssessmentRecord:
    content_type = request.headers.get("content-type", "").partition(";")[0].strip().lower()
    if content_type != "application/json":
        _raise_document_error(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="The request must contain an assessment and PDF.",
        )

    if not _assessment_upload_slots.acquire(blocking=False):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Assessment upload capacity is temporarily unavailable.",
            headers={**NO_STORE_HEADERS, "Retry-After": "1"},
        )

    try:
        async with asyncio.timeout(ASSESSMENT_UPLOAD_TIMEOUT_SECONDS):
            body = await read_pdf_request_body(
                request,
                max_size_bytes=MAX_ASSESSMENT_UPLOAD_BYTES,
            )

        assessment = await run_in_threadpool(
            _save_assessment_upload,
            auth_id,
            body,
            request,
            current_user,
        )
    except TimeoutError:
        _raise_document_error(
            status_code=status.HTTP_408_REQUEST_TIMEOUT,
            detail="The assessment upload timed out.",
        )
    except ClientDisconnect:
        _raise_document_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The assessment upload was interrupted.",
        )
    except PdfRequestBodyTooLargeError:
        _raise_document_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The assessment upload exceeds the allowed size.",
        )
    except HTTPException as exc:
        exc.headers = {**(exc.headers or {}), **NO_STORE_HEADERS}
        raise
    finally:
        _assessment_upload_slots.release()

    response.headers.update(NO_STORE_HEADERS)
    return assessment


@router.patch(
    "/{auth_id}/clinical-assessments/{assessment_id}",
    response_model=ClinicalAssessmentRecord,
)
def update_clinical_assessment_record(
    auth_id: int,
    assessment_id: int,
    payload: ClinicalAssessmentUpdate,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> ClinicalAssessmentRecord:
    payload_data = payload.model_dump(exclude_unset=True)

    def audit_update_clinical_assessment(
        conn: object,
        assessment: dict,
    ) -> None:
        record_audit_event(
            action="clinical_assessment.update",
            resource_type="clinical_assessment",
            resource_id=assessment["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                **audit_field_names(payload_data),
            },
            request=request,
            conn=conn,
        )

    try:
        assessment = update_clinical_assessment(
            auth_id,
            assessment_id,
            payload_data,
            before_commit=audit_update_clinical_assessment,
        )
    except InvalidClinicalAssessmentError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if assessment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinical assessment not found.",
        )

    return ClinicalAssessmentRecord(**assessment)


@router.delete(
    "/{auth_id}/clinical-assessments/{assessment_id}",
    response_model=DeleteResponse,
)
def delete_clinical_assessment_record(
    auth_id: int,
    assessment_id: int,
    request: Request,
    delete_documents: bool = False,
    current_user: dict = WriteAuthUser,
) -> DeleteResponse:
    def audit_delete_clinical_assessment(conn: object) -> None:
        record_audit_event(
            action="clinical_assessment.delete",
            resource_type="clinical_assessment",
            resource_id=assessment_id,
            user=current_user,
            metadata={"auth_id": auth_id},
            request=request,
            conn=conn,
        )

    def audit_delete_document(conn: object, document_id: int) -> None:
        record_audit_event(
            action="clinical_assessment_document.delete",
            resource_type="clinical_assessment_document",
            resource_id=document_id,
            user=current_user,
            metadata={"auth_id": auth_id, "assessment_id": assessment_id},
            request=request,
            conn=conn,
        )

    try:
        deleted = delete_clinical_assessment(
            auth_id,
            assessment_id,
            delete_documents=delete_documents,
            before_commit=audit_delete_clinical_assessment,
            document_before_commit=audit_delete_document,
        )
    except (
        ClinicalAssessmentHasDocumentsError,
        VoidedAuthorizationError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinical assessment not found.",
        )

    return DeleteResponse(
        deleted=True,
        id=assessment_id,
    )


@router.get(
    "/{auth_id}/clinical-assessments/{assessment_id}/documents",
    response_model=AssessmentDocumentListResponse,
)
def read_assessment_document_records(
    auth_id: int,
    assessment_id: int,
    request: Request,
    response: Response,
    current_user: dict = ReadAuthUser,
) -> AssessmentDocumentListResponse:
    documents = list_auth_documents(auth_id, assessment_id=assessment_id)

    if documents is None:
        _raise_document_error(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinical assessment not found.",
        )

    record_audit_event(
        action="clinical_assessment_document.list",
        resource_type="clinical_assessment_document",
        user=current_user,
        metadata={
            "auth_id": auth_id,
            "assessment_id": assessment_id,
            "result_count": len(documents),
        },
        request=request,
    )
    response.headers.update(NO_STORE_HEADERS)
    return AssessmentDocumentListResponse(
        documents=[
            AssessmentDocumentRecord.model_validate(document) for document in documents
        ]
    )


@router.post(
    "/{auth_id}/clinical-assessments/{assessment_id}/documents",
    response_model=AssessmentDocumentRecord,
    status_code=status.HTTP_201_CREATED,
)
async def create_assessment_document_record(
    auth_id: int,
    assessment_id: int,
    request: Request,
    response: Response,
    filename: str = "",
    current_user: dict = WriteAuthUser,
) -> AssessmentDocumentRecord:
    _validate_pdf_content_type(request)

    def audit_create_document(conn: object, document: dict) -> None:
        record_audit_event(
            action="clinical_assessment_document.create",
            resource_type="clinical_assessment_document",
            resource_id=document["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                "assessment_id": assessment_id,
                "file_size_bytes": document["file_size_bytes"],
            },
            request=request,
            conn=conn,
        )

    try:
        pdf_bytes = await read_pdf_request_body(request)
        document = create_auth_document(
            auth_id,
            assessment_id=assessment_id,
            document_type=ASSESSMENT_DOCUMENT_TYPE,
            original_filename=filename,
            pdf_bytes=pdf_bytes,
            before_commit=audit_create_document,
        )
    except PdfRequestBodyTooLargeError:
        _raise_document_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The uploaded PDF exceeds the allowed file size.",
        )
    except AuthDocumentLimitError:
        _raise_document_error(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Authorization document storage limit exceeded.",
        )
    except InvalidAuthDocumentError:
        _raise_document_error(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The uploaded document must be a PDF.",
        )
    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
            headers=NO_STORE_HEADERS,
        ) from exc

    if document is None:
        _raise_document_error(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinical assessment not found.",
        )

    response.headers.update(NO_STORE_HEADERS)
    return AssessmentDocumentRecord.model_validate(document)


@router.get(
    "/{auth_id}/clinical-assessments/{assessment_id}/documents/{document_id}/pdf"
)
def download_assessment_document_pdf(
    auth_id: int,
    assessment_id: int,
    document_id: int,
    request: Request,
    current_user: dict = ReadAuthUser,
) -> Response:
    result = get_auth_document_pdf(auth_id, document_id, assessment_id=assessment_id)
    if result is None:
        _raise_document_error(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinical assessment document not found.",
        )

    document, pdf_bytes = result
    record_audit_event(
        action="clinical_assessment_document.download",
        resource_type="clinical_assessment_document",
        resource_id=document_id,
        user=current_user,
        metadata={"auth_id": auth_id, "assessment_id": assessment_id},
        request=request,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers=_download_headers(document["original_filename"]),
    )


@router.delete(
    "/{auth_id}/clinical-assessments/{assessment_id}/documents/{document_id}",
    response_model=DeleteResponse,
)
def delete_assessment_document_record(
    auth_id: int,
    assessment_id: int,
    document_id: int,
    request: Request,
    response: Response,
    current_user: dict = WriteAuthUser,
) -> DeleteResponse:
    def audit_delete_document(conn: object) -> None:
        record_audit_event(
            action="clinical_assessment_document.delete",
            resource_type="clinical_assessment_document",
            resource_id=document_id,
            user=current_user,
            metadata={"auth_id": auth_id, "assessment_id": assessment_id},
            request=request,
            conn=conn,
        )

    try:
        deleted = delete_auth_document(
            auth_id,
            document_id,
            assessment_id=assessment_id,
            before_commit=audit_delete_document,
        )
    except RequiredAssessmentDocumentError as exc:
        _raise_document_error(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        )
    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
            headers=NO_STORE_HEADERS,
        ) from exc

    if not deleted:
        _raise_document_error(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinical assessment document not found.",
        )

    response.headers.update(NO_STORE_HEADERS)
    return DeleteResponse(deleted=True, id=document_id)


@router.get(
    "/{auth_id}/decision-snapshots",
    response_model=AuthDecisionSnapshotListResponse,
)
def read_auth_decision_snapshots(
    auth_id: int,
    request: Request,
    current_user: dict = ReadAuthUser,
) -> AuthDecisionSnapshotListResponse:
    snapshots = list_auth_decision_snapshots(auth_id)

    if snapshots is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    record_audit_event(
        action="auth_decision_snapshot.list",
        resource_type="auth_decision_snapshot",
        user=current_user,
        metadata={
            "auth_id": auth_id,
            "result_count": len(snapshots),
        },
        request=request,
    )

    return AuthDecisionSnapshotListResponse(
        snapshots=[AuthDecisionHistoryRecord(**snapshot) for snapshot in review_decisions(snapshots)]
    )


@router.post(
    "/{auth_id}/decision-snapshots",
    response_model=AuthDecisionSnapshotRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_auth_decision_snapshot_record(
    auth_id: int,
    payload: AuthDecisionSnapshotCreate,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> AuthDecisionSnapshotRecord:
    payload_data = payload.model_dump()

    def audit_create_decision_snapshot(
        conn: object,
        snapshot: dict,
    ) -> None:
        record_audit_event(
            action="auth_decision_snapshot.create",
            resource_type="auth_decision_snapshot",
            resource_id=snapshot["id"],
            user=current_user,
            metadata={
                "auth_id": auth_id,
                **audit_field_names(payload_data),
            },
            request=request,
            conn=conn,
        )

    try:
        snapshot = create_auth_decision_snapshot(
            auth_id,
            payload_data,
            before_commit=audit_create_decision_snapshot,
        )
    except InvalidAuthDecisionSnapshotError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    except VoidedAuthorizationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    if snapshot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    return AuthDecisionSnapshotRecord(**snapshot)


@router.post(
    "/{auth_id}/delete-challenge",
    response_model=dict[str, str],
)
def create_auth_delete_challenge_endpoint(
    auth_id: int,
    response: Response,
    current_user: dict = AdminAuthUser,
) -> dict[str, str]:
    response.headers.update(NO_STORE_HEADERS)

    if not current_user["mfa_enabled"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Multi-factor authentication is required to delete authorizations.",
        )

    if get_user_mfa_secret(current_user["id"]) is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Multi-factor authentication is unavailable for this account.",
        )

    if get_auth(auth_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    try:
        challenge = create_auth_delete_challenge(
            user_id=current_user["id"],
            auth_id=auth_id,
        )
    except AuthDeleteChallengeError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
        ) from exc

    return {
        "challenge_token": challenge["token"],
        "expires_at": challenge["expires_at"],
    }


@router.post("/{auth_id}/void", response_model=dict[str, bool | int])
def void_auth_record(
    auth_id: int,
    payload: AuthVoidRequest,
    request: Request,
    current_user: dict = WriteAuthUser,
) -> dict[str, bool | int]:
    def audit_void(conn: object) -> None:
        record_audit_event(
            action="auth.void",
            resource_type="auth",
            resource_id=auth_id,
            user=current_user,
            metadata={
                "reason": payload.reason.strip(),
            },
            request=request,
            conn=conn,
        )

    try:
        voided = void_auth(
            auth_id,
            user_id=current_user["id"],
            reason=payload.reason,
            before_commit=audit_void,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    if not voided:
        if get_auth(auth_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Auth record not found.",
            )

        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Authorization is already voided.",
        )

    return {"voided": True, "id": auth_id}


@router.post("/{auth_id}/restore", response_model=dict[str, bool | int])
def restore_voided_auth_record(
    auth_id: int,
    request: Request,
    current_user: dict = AdminAuthUser,
) -> dict[str, bool | int]:
    def audit_restore(conn: Any) -> None:
        row = conn.execute(
            """
            SELECT status, is_voided
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        record_audit_event(
            action="auth.restore",
            resource_type="auth",
            resource_id=auth_id,
            user=current_user,
            metadata={
                "original_status": row["status"],
                "restored_from_void": True,
            },
            request=request,
            conn=conn,
        )

    restored = restore_voided_auth(
        auth_id,
        before_commit=audit_restore,
    )

    if not restored:
        if get_auth(auth_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Auth record not found.",
            )

        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Authorization is not voided.",
        )

    return {"restored": True, "id": auth_id}


@router.delete("/{auth_id}", response_model=DeleteResponse)
def delete_auth_record(
    auth_id: int,
    payload: AuthDeleteRequest,
    request: Request,
    current_user: dict = AdminAuthUser,
) -> DeleteResponse:
    if not current_user["mfa_enabled"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Multi-factor authentication is required to delete authorizations.",
        )

    secret = get_user_mfa_secret(current_user["id"])

    if secret is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Multi-factor authentication is unavailable for this account.",
        )

    challenge = get_active_auth_delete_challenge(
        payload.challenge_token,
        current_user["id"],
        auth_id,
    )

    if challenge is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authorization deletion challenge.",
        )

    time_step = find_auth_delete_totp_step(secret, payload.code)

    if time_step is None:

        def audit_failed_attempt(conn: object, locked: bool) -> None:
            record_audit_event(
                action="security.auth_delete_mfa_failed",
                resource_type="auth",
                resource_id=auth_id,
                user=current_user,
                metadata={
                    "operation": "auth.delete",
                    "verification": "totp",
                },
                request=request,
                conn=conn,
            )

            if locked:
                record_audit_event(
                    action="security.auth_delete_mfa_locked",
                    resource_type="auth",
                    resource_id=auth_id,
                    user=current_user,
                    metadata={
                        "operation": "auth.delete",
                        "reason": "failed_mfa_attempt_limit",
                        "window_minutes": 15,
                    },
                    request=request,
                    conn=conn,
                )

        recorded = record_failed_auth_delete_attempt(
            payload.challenge_token,
            current_user["id"],
            auth_id,
            on_recorded=audit_failed_attempt,
        )

        if not recorded:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Deletion MFA verification is unavailable or temporarily limited.",
            )

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication code.",
        )

    def audit_delete(conn: object) -> None:
        authorize_auth_delete_in_transaction(
            conn,
            token=payload.challenge_token,
            user_id=current_user["id"],
            auth_id=auth_id,
            time_step=time_step,
        )
        record_audit_event(
            action="security.auth_delete_mfa_verified",
            resource_type="auth",
            resource_id=auth_id,
            user=current_user,
            metadata={
                "operation": "auth.delete",
                "verification": "totp",
            },
            request=request,
            conn=conn,
        )
        record_audit_event(
            action="auth.delete",
            resource_type="auth",
            resource_id=auth_id,
            user=current_user,
            metadata={
                "reason": payload.reason,
                "mfa_verified": True,
            },
            request=request,
            conn=conn,
        )

    try:
        deleted = delete_auth(
            auth_id,
            before_commit=audit_delete,
        )
    except AuthDeleteChallengeError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Auth record not found.",
        )

    return DeleteResponse(deleted=True, id=auth_id)
