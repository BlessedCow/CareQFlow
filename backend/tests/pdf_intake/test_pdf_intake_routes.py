from __future__ import annotations

import json
from dataclasses import replace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from authstatus_api.crypto import generate_encryption_key
from authstatus_api.main import create_app
from authstatus_api.pdf_intake.extractor import (
    EncryptedPdfError,
    InvalidPdfError,
    PdfTextExtractionResult,
)
from authstatus_api.pdf_intake.ocr import DEFAULT_OCR_TESSDATA_PATH
from authstatus_api.pdf_intake.templates.models import (
    ExtractedValue,
    ExtractionConfidence,
    ExtractionSource,
    PdfTemplateExtraction,
)
from authstatus_api.pdf_intake.worker import PdfExtractionTimeoutError
from authstatus_api.persistence.connections import get_conn
from authstatus_api.security.sessions import revoke_session
from authstatus_api.security.users import create_user
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        generate_encryption_key(),
    )
    monkeypatch.setenv(
        "AUTHSTATUS_DATABASE_PATH",
        str(tmp_path / "auth_tracker.db"),
    )
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


@pytest.fixture
def client():
    with TestClient(create_app()) as test_client:
        yield test_client


def auth_headers_for(
    client: TestClient,
    username: str,
    password: str,
) -> dict[str, str]:
    response = client.post(
        "/api/security/login",
        json={
            "username": username,
            "password": password,
        },
    )

    assert response.status_code == 200

    assert client.cookies.get("carequeue_session")

    csrf_token = client.cookies.get("carequeue_csrf")

    assert csrf_token

    return {
        "X-CSRF-Token": csrf_token,
        "Content-Type": "application/pdf",
    }


def extraction_result(
    *,
    has_usable_text: bool = True,
) -> PdfTextExtractionResult:
    return PdfTextExtractionResult(
        page_count=1,
        page_texts=("sensitive full PDF text",),
        combined_text="sensitive full PDF text",
        has_usable_text=has_usable_text,
        form_fields=(),
    )


def parsed_result() -> PdfTemplateExtraction:
    return PdfTemplateExtraction(
        template_id="standard_vob_v1",
        is_match=True,
        admit_date_range=ExtractedValue(
            value="01/15/2030 - 01/15/2030",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        facility=ExtractedValue(
            value="Example Facility",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        patient_name=ExtractedValue(
            value="Test Patient",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        patient_dob=ExtractedValue(
            value="01/02/1990",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        insurance_company=ExtractedValue(
            value="Example Health Plan",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        insurance_phone=ExtractedValue(
            value="844-555-0101",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        medical_member_id=ExtractedValue(
            value="TEST-MED-12345",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        medical_group_number=ExtractedValue(
            value="TEST-GROUP-100",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        behavioral_health_member_id=ExtractedValue(
            value="TEST-BH-67890",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        behavioral_health_group_number=ExtractedValue(
            value="TEST-BH-GROUP-200",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
        authorization_phone=ExtractedValue(
            value="800-555-0100",
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=False,
        ),
    )


@pytest.mark.parametrize("role", ["Admin", "UR"])
def test_authorized_role_can_preview_pdf(
    client,
    role,
):
    username = f"{role.lower()}@example.com"
    create_user(
        username,
        "password value",
        role=role,
    )

    with (
        patch(
            "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
            return_value=extraction_result(),
        ) as extract_mock,
        patch(
            "authstatus_api.pdf_intake.router.parse_pdf_intake",
            return_value=parsed_result(),
        ),
    ):
        response = client.post(
            "/api/pdf-intake/preview",
            content=b"%PDF-1.7 synthetic content",
            headers=auth_headers_for(
                client,
                username,
                "password value",
            ),
        )

    assert response.status_code == 200
    extract_mock.assert_called_once_with(
        b"%PDF-1.7 synthetic content", ocr_tessdata_path=DEFAULT_OCR_TESSDATA_PATH
    )

    data = response.json()

    assert data["template_id"] == "standard_vob_v1"
    assert data["template_matched"] is True
    assert data["facility"] == {
        "value": "Example Facility",
        "source": "form_field",
        "confidence": "high",
        "needs_review": False,
        "ocr_pages": [],
    }

    assert data["date_of_birth"] == {
        "value": "01/02/1990",
        "source": "form_field",
        "confidence": "high",
        "needs_review": False,
        "ocr_pages": [],
    }

    assert data["authorization_phone"] == {
        "value": "800-555-0100",
        "source": "form_field",
        "confidence": "high",
        "needs_review": False,
        "ocr_pages": [],
    }

    assert data["has_usable_text"] is True

    serialized_response = response.text

    assert "sensitive full PDF text" not in serialized_response
    assert "page_texts" not in data
    assert "combined_text" not in data
    assert "form_fields" not in data
    assert "rectangle" not in serialized_response

    assert response.headers["cache-control"] == ("no-store, private")
    assert response.headers["pragma"] == "no-cache"
    assert response.headers["expires"] == "0"


def test_pdf_preview_rejects_request_when_preview_capacity_is_full(client):
    create_user(
        "user@example.com",
        "password value",
        role="UR",
    )

    from authstatus_api.pdf_intake import router as pdf_router

    acquired_slots = 0

    try:
        for _ in range(pdf_router.MAX_CONCURRENT_PDF_PREVIEWS):
            assert pdf_router._pdf_preview_slots.acquire(blocking=False) is True
            acquired_slots += 1

        with patch(
            "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
        ) as extract_mock:
            response = client.post(
                "/api/pdf-intake/preview",
                content=b"%PDF-1.7 synthetic content",
                headers=auth_headers_for(
                    client,
                    "user@example.com",
                    "password value",
                ),
            )

        assert response.status_code == 503
        assert response.json() == {
            "detail": ("PDF preview capacity is temporarily unavailable."),
        }
        assert response.headers["retry-after"] == "1"
        assert response.headers["cache-control"] == ("no-store, private")
        extract_mock.assert_not_called()
    finally:
        for _ in range(acquired_slots):
            pdf_router._pdf_preview_slots.release()


def test_pdf_preview_requires_authentication(client):
    response = client.post(
        "/api/pdf-intake/preview",
        content=b"%PDF-1.7 synthetic content",
        headers={
            "Content-Type": "application/pdf",
        },
    )

    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store, private"


def test_read_only_user_cannot_preview_pdf(client):
    create_user(
        "readonly@example.com",
        "password value",
        role="Read Only",
    )

    response = client.post(
        "/api/pdf-intake/preview",
        content=b"%PDF-1.7 synthetic content",
        headers=auth_headers_for(
            client,
            "readonly@example.com",
            "password value",
        ),
    )

    assert response.status_code == 403
    assert response.headers["cache-control"] == "no-store, private"


def test_pdf_preview_requires_pdf_content_type(client):
    create_user(
        "user@example.com",
        "password value",
        role="UR",
    )

    headers = auth_headers_for(
        client,
        "user@example.com",
        "password value",
    )
    headers["Content-Type"] = "text/plain"

    response = client.post(
        "/api/pdf-intake/preview",
        content=b"%PDF-1.7 synthetic content",
        headers=headers,
    )

    assert response.status_code == 415
    assert response.json() == {
        "detail": "The request must contain a PDF.",
    }
    assert response.headers["cache-control"] == ("no-store, private")


def test_pdf_preview_rejects_invalid_pdf_safely(client):
    create_user(
        "user@example.com",
        "password value",
        role="UR",
    )

    with patch(
        "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
        side_effect=InvalidPdfError("sensitive parser internals"),
    ):
        response = client.post(
            "/api/pdf-intake/preview",
            content=b"%PDF-invalid",
            headers=auth_headers_for(
                client,
                "user@example.com",
                "password value",
            ),
        )

    assert response.status_code == 422
    assert response.json() == {
        "detail": "The uploaded PDF could not be read.",
    }
    assert "sensitive parser internals" not in response.text
    assert response.headers["cache-control"] == ("no-store, private")


def test_pdf_preview_rejects_encrypted_pdf_safely(client):
    create_user(
        "user@example.com",
        "password value",
        role="UR",
    )

    with patch(
        "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
        side_effect=EncryptedPdfError("sensitive encryption details"),
    ):
        response = client.post(
            "/api/pdf-intake/preview",
            content=b"%PDF-encrypted",
            headers=auth_headers_for(
                client,
                "user@example.com",
                "password value",
            ),
        )

    assert response.status_code == 422
    assert response.json() == {
        "detail": "Encrypted PDFs are not supported.",
    }
    assert "sensitive encryption details" not in response.text


def test_pdf_preview_rejects_extraction_timeout_safely(client):
    create_user(
        "user@example.com",
        "password value",
        role="UR",
    )

    with patch(
        "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
        side_effect=PdfExtractionTimeoutError("sensitive timeout details"),
    ):
        response = client.post(
            "/api/pdf-intake/preview",
            content=b"%PDF-timeout",
            headers=auth_headers_for(
                client,
                "user@example.com",
                "password value",
            ),
        )

    assert response.status_code == 422
    assert response.json() == {
        "detail": "The uploaded PDF could not be processed in time.",
    }
    assert "sensitive timeout details" not in response.text
    assert response.headers["cache-control"] == ("no-store, private")


def test_pdf_preview_audit_metadata_contains_no_phi(client):
    create_user(
        "user@example.com",
        "password value",
        role="UR",
    )

    with (
        patch(
            "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
            return_value=extraction_result(),
        ),
        patch(
            "authstatus_api.pdf_intake.router.parse_pdf_intake",
            return_value=parsed_result(),
        ),
    ):
        response = client.post(
            "/api/pdf-intake/preview",
            content=b"%PDF-1.7 synthetic content",
            headers=auth_headers_for(
                client,
                "user@example.com",
                "password value",
            ),
        )

    assert response.status_code == 200

    with get_conn() as conn:
        audit_row = conn.execute("""
            SELECT action, resource_type, metadata
            FROM audit_events
            WHERE action = 'pdf_intake.preview'
            ORDER BY id DESC
            LIMIT 1
            """).fetchone()

    assert audit_row is not None
    assert audit_row["resource_type"] == "pdf_intake"

    metadata = json.loads(audit_row["metadata"])

    assert metadata == {
        "candidate_count": 11,
        "has_usable_text": True,
        "ocr_status": "not_requested",
        "template_matched": True,
    }

    serialized_metadata = audit_row["metadata"]

    for sensitive_value in (
        "Test Patient",
        "01/02/1990",
        "TEST-MED-12345",
        "TEST-GROUP-100",
        "TEST-BH-67890",
        "TEST-BH-GROUP-200",
        "Example Facility",
        "Example Health Plan",
        "800-555-0100",
        "844-555-0101",
        "sensitive full PDF text",
    ):
        assert sensitive_value not in serialized_metadata


def test_pdf_preview_rejects_missing_csrf_before_reading_upload(client):
    create_user("user@example.com", "password value", role="UR")
    headers = auth_headers_for(client, "user@example.com", "password value")
    del headers["X-CSRF-Token"]
    with patch("authstatus_api.pdf_intake.router.read_pdf_request_body") as read_mock:
        response = client.post(
            "/api/pdf-intake/preview", content=b"%PDF-1.7", headers=headers
        )
    assert response.status_code == 403
    assert response.headers["cache-control"] == "no-store, private"
    read_mock.assert_not_called()


def test_pdf_preview_releases_capacity_after_upload_timeout(client):
    create_user("user@example.com", "password value", role="UR")
    headers = auth_headers_for(client, "user@example.com", "password value")
    with (
        patch(
            "authstatus_api.pdf_intake.router.read_pdf_request_body",
            side_effect=TimeoutError,
        ),
        patch(
            "authstatus_api.pdf_intake.router.extract_pdf_text_isolated"
        ) as extract_mock,
    ):
        response = client.post(
            "/api/pdf-intake/preview", content=b"%PDF-1.7", headers=headers
        )
    assert response.status_code == 408
    assert response.headers["cache-control"] == "no-store, private"
    extract_mock.assert_not_called()

    from authstatus_api.pdf_intake import router as pdf_router

    acquired = 0
    try:
        for _ in range(pdf_router.MAX_CONCURRENT_PDF_PREVIEWS):
            assert pdf_router._pdf_preview_slots.acquire(blocking=False)
            acquired += 1
    finally:
        for _ in range(acquired):
            pdf_router._pdf_preview_slots.release()


def test_pdf_preview_does_not_return_phi_after_session_revocation(client):
    create_user("user@example.com", "password value", role="UR")
    headers = auth_headers_for(client, "user@example.com", "password value")
    token = client.cookies.get("carequeue_session")
    assert token is not None

    def revoke_during_extraction(_pdf_bytes, **_kwargs):
        assert revoke_session(token)
        return extraction_result()

    with (
        patch(
            "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
            side_effect=revoke_during_extraction,
        ),
        patch(
            "authstatus_api.pdf_intake.router.parse_pdf_intake",
            return_value=parsed_result(),
        ),
    ):
        response = client.post(
            "/api/pdf-intake/preview", content=b"%PDF-1.7", headers=headers
        )
    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store, private"
    assert "Test Patient" not in response.text
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS count FROM audit_events WHERE action = 'pdf_intake.preview'"
        ).fetchone()
    assert row["count"] == 0


def test_pdf_preview_rejects_oversized_candidate_without_disclosing_value(client):
    create_user("user@example.com", "password value", role="UR")
    headers = auth_headers_for(client, "user@example.com", "password value")
    parsed = replace(
        parsed_result(),
        patient_name=ExtractedValue(
            value="Private synthetic value " * 250,
            source=ExtractionSource.FORM_FIELD,
            confidence=ExtractionConfidence.HIGH,
            needs_review=True,
        ),
    )
    with (
        patch(
            "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
            return_value=extraction_result(),
        ),
        patch("authstatus_api.pdf_intake.router.parse_pdf_intake", return_value=parsed),
    ):
        response = client.post(
            "/api/pdf-intake/preview", content=b"%PDF-1.7", headers=headers
        )
    assert response.status_code == 422
    assert response.headers["cache-control"] == "no-store, private"
    assert "Private synthetic value" not in response.text


@pytest.mark.parametrize("role", ["Admin", "UR"])
def test_assessment_pdf_preview_does_not_save_or_disclose_raw_text(client, role):
    username = f"{role.lower()}@example.com"
    create_user(username, "password value", role=role)
    text = "PHQ-9\nTotal Score: 15\nAssessment Date: 2026-12-01\nPatient: Synthetic Private Name"
    extracted = PdfTextExtractionResult(1, (text,), text, True, ())

    with patch(
        "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
        return_value=extracted,
    ):
        response = client.post(
            "/api/pdf-intake/assessment-preview",
            content=b"%PDF-1.7 synthetic content",
            headers=auth_headers_for(client, username, "password value"),
        )

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store, private"
    data = response.json()
    assert data["instrument"]["value"] == "PHQ-9"
    assert data["score"]["value"] == "15.0"
    assert data["assessed_at"]["value"] == "2026-12-01"
    assert data["score"]["needs_review"] is True
    assert "Synthetic Private Name" not in response.text
    assert "combined_text" not in data
    with get_conn() as conn:
        assert (
            conn.execute(
                "SELECT COUNT(*) AS count FROM clinical_assessments"
            ).fetchone()["count"]
            == 0
        )
        assert (
            conn.execute("SELECT COUNT(*) AS count FROM auth_documents").fetchone()[
                "count"
            ]
            == 0
        )
        row = conn.execute("""
            SELECT metadata FROM audit_events
            WHERE action = 'clinical_assessment.pdf_preview'
            """).fetchone()
    assert json.loads(row["metadata"]) == {
        "candidate_count": 3,
        "has_usable_text": True,
        "ocr_status": "not_requested",
        "ambiguous": False,
        "response_status": "not_detected",
    }


def test_assessment_preview_rejects_read_only_and_missing_csrf(client):
    path = "/api/pdf-intake/assessment-preview"
    create_user("readonly@example.com", "password value", role="Read Only")
    headers = auth_headers_for(client, "readonly@example.com", "password value")
    with patch("authstatus_api.pdf_intake.router.read_pdf_request_body") as read_mock:
        assert (
            client.post(path, content=b"%PDF-1.7", headers=headers).status_code == 403
        )
        read_mock.assert_not_called()

    assert client.post("/api/security/logout", headers=headers).status_code == 200
    create_user("ur@example.com", "password value", role="UR")
    headers = auth_headers_for(client, "ur@example.com", "password value")
    del headers["X-CSRF-Token"]
    with patch("authstatus_api.pdf_intake.router.read_pdf_request_body") as read_mock:
        assert (
            client.post(path, content=b"%PDF-1.7", headers=headers).status_code == 403
        )
        read_mock.assert_not_called()


def test_assessment_preview_rechecks_session_after_extraction(client):
    create_user("ur@example.com", "password value", role="UR")
    headers = auth_headers_for(client, "ur@example.com", "password value")
    token = client.cookies.get("carequeue_session")
    assert token is not None
    text = "PHQ-9\nTotal Score: 15"

    def revoke_during_extraction(_pdf_bytes, **_kwargs):
        assert revoke_session(token)
        return PdfTextExtractionResult(1, (text,), text, True, ())

    with patch(
        "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
        side_effect=revoke_during_extraction,
    ):
        response = client.post(
            "/api/pdf-intake/assessment-preview", content=b"%PDF-1.7", headers=headers
        )
    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store, private"
    assert "PHQ-9" not in response.text


@pytest.mark.parametrize("endpoint", ["preview", "assessment-preview"])
def test_preview_enables_local_ocr_without_exposing_raw_ocr_text(client, endpoint):
    create_user("ur@example.com", "password value", role="UR")
    headers = auth_headers_for(client, "ur@example.com", "password value")
    if endpoint == "assessment-preview":
        text = "PHQ-9\nTotal Score: 17\nPatient: Synthetic Private Text"
    else:
        text = (
            "ADMIT DATE RANGE:\nFACILITY: Example Facility\nPATIENT INFORMATION\n"
            "INSURANCE COMPANY: Example Plan\nMEDICAL ID#: TEST123\n"
            "PHONE NUMBER FOR AUTHORIZATION: 800-555-0100\nSynthetic Private Text"
        )
    extracted = PdfTextExtractionResult(
        1, ("",), "", False, (), ((1, text),), "completed"
    )
    with patch(
        "authstatus_api.pdf_intake.router.extract_pdf_text_isolated",
        return_value=extracted,
    ) as extract:
        response = client.post(
            f"/api/pdf-intake/{endpoint}", content=b"%PDF-1.7", headers=headers
        )
    assert response.status_code == 200
    extract.assert_called_once_with(
        b"%PDF-1.7",
        ocr_tessdata_path=DEFAULT_OCR_TESSDATA_PATH,
        **({"assessment_responses": True} if endpoint == "assessment-preview" else {}),
    )
    data = response.json()
    candidate = data["score" if endpoint == "assessment-preview" else "facility"]
    assert candidate["source"] == "ocr"
    assert candidate["needs_review"] is True
    assert candidate["confidence"] == "low"
    assert candidate["ocr_pages"] == [1]
    assert data["ocr_status"] == "completed"
    assert "ocr_page_texts" not in data
    assert "Synthetic Private Text" not in response.text
    assert response.headers["cache-control"] == "no-store, private"
