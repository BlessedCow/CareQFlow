from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime
from math import isfinite
from typing import Any

from authstatus_api.authorizations.assessment_evidence import (
    assessment_has_documents,
    is_pre_admission_assessment,
)
from authstatus_api.authorizations.assessment_instruments import (
    get_assessment_instrument,
    validate_registered_assessment,
)
from authstatus_api.authorizations.assessment_results import (
    load_assessment_results,
    normalize_assessment_metadata,
    normalize_assessment_results,
    replace_assessment_results,
)
from authstatus_api.authorizations.data_quality import validate_assessment_history
from authstatus_api.authorizations.documents import (
    ASSESSMENT_DOCUMENT_TYPE,
    _document_row_to_dict,
    insert_auth_document,
)
from authstatus_api.authorizations.state import (
    current_timestamp,
    require_writable_auth,
)
from authstatus_api.crypto import decrypt_text
from authstatus_api.pdf_intake.score_provenance import ImportedScore
from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db


class ClinicalAssessmentError(ValueError):
    pass


class InvalidClinicalAssessmentError(ClinicalAssessmentError):
    pass


class ClinicalAssessmentHasDocumentsError(ClinicalAssessmentError):
    pass


def _parse_timestamp(value: str) -> str:
    normalized = value.strip()

    if not normalized:
        raise InvalidClinicalAssessmentError("assessed_at is required.")

    try:
        datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise InvalidClinicalAssessmentError(
            "assessed_at must be a valid ISO 8601 timestamp."
        ) from exc

    return normalized


def _validate_assessment_date(
    conn: Any,
    auth_id: int,
    assessed_at: str,
    *,
    has_supporting_pdf: bool = False,
) -> None:
    assessed_date = datetime.fromisoformat(assessed_at).date()

    if assessed_date > date.today():
        raise InvalidClinicalAssessmentError("Assessment date cannot be in the future.")

    patient = conn.execute(
        "SELECT date_of_birth FROM auths WHERE id = ?", (auth_id,)
    ).fetchone()
    birth = decrypt_text(patient["date_of_birth"]) if patient else ""
    try:
        birth_date = date.fromisoformat(birth) if birth else None
    except ValueError:
        birth_date = None

    if birth_date and assessed_date < birth_date:
        raise InvalidClinicalAssessmentError("Assessment date cannot precede date of birth.")

    if not has_supporting_pdf and is_pre_admission_assessment(conn, auth_id, assessed_at):
        raise InvalidClinicalAssessmentError(
            "A pre-admission assessment requires a supporting PDF."
        )


def _auth_exists(conn: Any, auth_id: int) -> bool:
    row = conn.execute(
        "SELECT 1 FROM auths WHERE id = ?",
        (auth_id,),
    ).fetchone()

    return row is not None


def _auth_event_belongs_to_auth(
    conn: Any,
    auth_id: int,
    auth_event_id: int,
) -> bool:
    row = conn.execute(
        """
        SELECT 1
        FROM auth_events
        WHERE id = ? AND auth_id = ?
        """,
        (
            auth_event_id,
            auth_id,
        ),
    ).fetchone()

    return row is not None


def _row_to_dict(
    row: Any,
    results: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "auth_id": int(row["auth_id"]),
        "auth_event_id": (
            int(row["auth_event_id"]) if row["auth_event_id"] is not None else None
        ),
        "instrument": str(row["instrument"]),
        "score": (float(row["score"]) if row["score"] is not None else None),
        "assessed_at": str(row["assessed_at"]),
        "loc": (str(row["loc"]) if row["loc"] is not None else None),
        "source": str(row["source"]),
        "instrument_version": row["instrument_version"],
        "scoring_method": row["scoring_method"],
        "results": results,
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def _prepare_assessment_values(
    payload: dict[str, Any],
    *,
    existing: Any | None = None,
) -> dict[str, Any]:
    instrument_value = payload.get(
        "instrument",
        existing["instrument"] if existing is not None else "",
    )
    if not isinstance(instrument_value, str):
        raise InvalidClinicalAssessmentError("instrument must be a string.")

    instrument = instrument_value.strip()

    if not instrument:
        raise InvalidClinicalAssessmentError("instrument is required.")

    score_value = payload.get(
        "score",
        existing["score"] if existing is not None else None,
    )

    score: float | None = None

    if score_value is not None:
        if isinstance(score_value, bool):
            raise InvalidClinicalAssessmentError("score must be numeric.")
        try:
            score = float(score_value)
        except (TypeError, ValueError, OverflowError) as exc:
            raise InvalidClinicalAssessmentError("score must be numeric.") from exc

        if not isfinite(score):
            raise InvalidClinicalAssessmentError("score must be finite.")

    try:
        instrument_version = normalize_assessment_metadata(
            payload.get(
                "instrument_version",
                existing["instrument_version"] if existing is not None else None,
            ),
            "instrument_version",
        )
        scoring_method = normalize_assessment_metadata(
            payload.get(
                "scoring_method",
                existing["scoring_method"] if existing is not None else None,
            ),
            "scoring_method",
        )
        results = normalize_assessment_results(
            payload.get(
                "results",
                existing["results"] if existing is not None else [],
            )
        )
    except ValueError as exc:
        raise InvalidClinicalAssessmentError(str(exc)) from exc

    if score is None and not results:
        raise InvalidClinicalAssessmentError(
            "An overall score or component results are required."
        )

    instrument_changed = existing is None or instrument != existing["instrument"]
    score_changed = existing is None or score != existing["score"]

    definition = get_assessment_instrument(instrument)

    registered_values_changed = (
        existing is None
        or instrument_changed
        or score_changed
        or instrument_version != existing["instrument_version"]
        or scoring_method != existing["scoring_method"]
        or results != existing["results"]
    )

    if definition is not None:
        if registered_values_changed:
            try:
                validate_registered_assessment(
                    definition,
                    score=score,
                    instrument_version=instrument_version,
                    scoring_method=scoring_method,
                    results=results,
                )
            except ValueError as exc:
                raise InvalidClinicalAssessmentError(str(exc)) from exc

        if instrument_changed:
            instrument = definition.instrument

    if existing is not None and existing["results"]:
        identity_changed = (
            instrument != existing["instrument"]
            or instrument_version != existing["instrument_version"]
            or scoring_method != existing["scoring_method"]
        )

        if identity_changed and "results" not in payload:
            raise InvalidClinicalAssessmentError(
                "Component results must be supplied when changing the "
                "instrument, instrument version or scoring method."
            )

        if (
            identity_changed
            and existing["score"] is not None
            and "score" not in payload
        ):
            raise InvalidClinicalAssessmentError(
                "The overall score must be supplied when changing the "
                "instrument, instrument version or scoring method."
            )

    assessed_at_value = payload.get(
        "assessed_at",
        existing["assessed_at"] if existing is not None else "",
    )
    assessed_at = _parse_timestamp(str(assessed_at_value))

    if "auth_event_id" in payload:
        auth_event_id = payload["auth_event_id"]
    elif existing is not None:
        auth_event_id = existing["auth_event_id"]
    else:
        auth_event_id = None

    if "loc" in payload:
        loc_value = payload["loc"]
        loc = str(loc_value).strip() if loc_value is not None else None
    elif existing is not None:
        loc = str(existing["loc"]) if existing["loc"] is not None else None
    else:
        loc = None

    if loc == "":
        loc = None

    source_value = payload.get(
        "source",
        existing["source"] if existing is not None else "manual",
    )
    source = str(source_value or "").strip()

    if not source:
        raise InvalidClinicalAssessmentError("source is required.")

    return {
        "instrument": instrument,
        "score": score,
        "assessed_at": assessed_at,
        "auth_event_id": auth_event_id,
        "loc": loc,
        "source": source,
        "instrument_version": instrument_version,
        "scoring_method": scoring_method,
        "results": results,
    }


def create_clinical_assessment(
    auth_id: int,
    payload: dict[str, Any],
    *,
    pdf_bytes: bytes | None = None,
    original_filename: str | None = None,
    imported_score: ImportedScore | None = None,
    before_commit: Callable[[Any, dict[str, Any]], None] | None = None,
    document_before_commit: Callable[[Any, dict[str, Any]], None] | None = None,
) -> dict[str, Any] | None:
    init_db()

    prepared = _prepare_assessment_values(payload)
    now = current_timestamp()

    with get_conn() as conn:
        if not require_writable_auth(conn, auth_id):
            return None

        _validate_assessment_date(
            conn,
            auth_id,
            prepared["assessed_at"],
            has_supporting_pdf=pdf_bytes is not None,
        )

        auth_event_id = prepared["auth_event_id"]

        if auth_event_id is not None and not _auth_event_belongs_to_auth(
            conn,
            auth_id,
            int(auth_event_id),
        ):
            raise InvalidClinicalAssessmentError(
                "auth_event_id must reference an event for this authorization."
            )

        cursor = conn.execute(
            """
            INSERT INTO clinical_assessments (
                auth_id,
                auth_event_id,
                instrument,
                score,
                assessed_at,
                loc,
                source,
                instrument_version,
                scoring_method,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                auth_id,
                auth_event_id,
                prepared["instrument"],
                prepared["score"],
                prepared["assessed_at"],
                prepared["loc"],
                prepared["source"],
                prepared["instrument_version"],
                prepared["scoring_method"],
                now,
                now,
            ),
        )

        assessment_id = int(cursor.lastrowid)

        replace_assessment_results(
            conn,
            assessment_id,
            prepared["results"],
        )

        row = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        if row is None:
            raise RuntimeError("Created clinical assessment could not be reloaded.")

        assessment = _row_to_dict(row, prepared["results"])

        if before_commit is not None:
            before_commit(conn, assessment)

        if pdf_bytes is not None:
            document = insert_auth_document(
                conn,
                auth_id,
                document_type=ASSESSMENT_DOCUMENT_TYPE,
                assessment_id=assessment_id,
                original_filename=original_filename,
                pdf_bytes=pdf_bytes,
            )

            if imported_score is not None:
                conn.execute(
                    "INSERT INTO assessment_import_scores VALUES (?, ?, ?, ?)",
                    (assessment_id, document["id"], imported_score.instrument, imported_score.score),
                )

            if document_before_commit is not None:
                document_before_commit(conn, document)

    return get_clinical_assessment(
        auth_id,
        assessment_id,
    )


def list_clinical_assessments(
    auth_id: int,
    *,
    include_quality: bool = False,
    include_documents: bool = False,
) -> list[dict[str, Any]] | None:
    init_db()

    with get_conn() as conn:
        conn.execute("BEGIN")

        if not _auth_exists(conn, auth_id):
            return None

        rows = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ?
            ORDER BY assessed_at, id
            """,
            (auth_id,),
        ).fetchall()

        results = load_assessment_results(conn, auth_id)

        assessments = [
            _row_to_dict(
                row,
                results.get(int(row["id"]), []),
            )
            for row in rows
        ]
        if include_documents and assessments:
            grouped: dict[int, list[dict[str, Any]]] = {}
            for document in conn.execute(
                """
                SELECT id, auth_id, assessment_id, document_type, original_filename,
                       content_type, file_size_bytes, created_at, updated_at
                FROM auth_documents
                WHERE auth_id = ? AND document_type = ? AND assessment_id IS NOT NULL
                ORDER BY id DESC
                """,
                (auth_id, ASSESSMENT_DOCUMENT_TYPE),
            ):
                grouped.setdefault(document["assessment_id"], []).append(_document_row_to_dict(document))
            for assessment in assessments:
                assessment["documents"] = grouped.get(assessment["id"], [])
        if (include_documents or include_quality) and assessments:
            originals = {
                row["assessment_id"]: dict(row) for row in conn.execute(
                    """
                    SELECT p.assessment_id, p.document_id, p.instrument, p.score
                    FROM assessment_import_scores p JOIN clinical_assessments a ON a.id = p.assessment_id
                    WHERE a.auth_id = ?
                    """,
                    (auth_id,),
                )
            }
            for assessment in assessments:
                original = originals.get(assessment["id"])
                if original is not None:
                    assessment["original_score"] = original
        if not include_quality or not assessments:
            return assessments

        patient = conn.execute(
            "SELECT admission_date, date_of_birth FROM auths WHERE id = ?", (auth_id,)
        ).fetchone()
        documented = {
            row["assessment_id"]
            for row in conn.execute(
                """
                SELECT DISTINCT assessment_id FROM auth_documents
                WHERE auth_id = ? AND document_type = ? AND assessment_id IS NOT NULL
                """,
                (auth_id, ASSESSMENT_DOCUMENT_TYPE),
            )
        }
        return validate_assessment_history(
            assessments,
            decrypt_text(patient["admission_date"]),
            documented,
            date_of_birth=decrypt_text(patient["date_of_birth"]),
        )


def get_clinical_assessment(
    auth_id: int,
    assessment_id: int,
) -> dict[str, Any] | None:
    init_db()

    with get_conn() as conn:
        conn.execute("BEGIN")

        row = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        if row is None:
            return None

        results = load_assessment_results(
            conn,
            auth_id,
            assessment_id,
        )

        return _row_to_dict(
            row,
            results.get(assessment_id, []),
        )


def update_clinical_assessment(
    auth_id: int,
    assessment_id: int,
    payload: dict[str, Any],
    *,
    before_commit: Callable[[Any, dict[str, Any]], None] | None = None,
) -> dict[str, Any] | None:
    init_db()

    with get_conn() as conn:
        if not require_writable_auth(conn, auth_id):
            return None

        row = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        if row is None:
            return None

        existing_results = load_assessment_results(
            conn,
            auth_id,
            assessment_id,
        )

        prepared = _prepare_assessment_values(
            payload,
            existing=_row_to_dict(
                row,
                existing_results.get(assessment_id, []),
            ),
        )

        if prepared["assessed_at"] != row["assessed_at"]:
            _validate_assessment_date(
                conn,
                auth_id,
                prepared["assessed_at"],
                has_supporting_pdf=assessment_has_documents(conn, auth_id, assessment_id),
            )

        auth_event_id = prepared["auth_event_id"]

        if auth_event_id is not None and not _auth_event_belongs_to_auth(
            conn,
            auth_id,
            int(auth_event_id),
        ):
            raise InvalidClinicalAssessmentError(
                "auth_event_id must reference an event for this authorization."
            )

        conn.execute(
            """
            UPDATE clinical_assessments
            SET
                auth_event_id = ?,
                instrument = ?,
                score = ?,
                assessed_at = ?,
                loc = ?,
                source = ?,
                instrument_version = ?,
                scoring_method = ?,
                updated_at = ?
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_event_id,
                prepared["instrument"],
                prepared["score"],
                prepared["assessed_at"],
                prepared["loc"],
                prepared["source"],
                prepared["instrument_version"],
                prepared["scoring_method"],
                current_timestamp(),
                auth_id,
                assessment_id,
            ),
        )
        if "results" in payload:
            replace_assessment_results(
                conn,
                assessment_id,
                prepared["results"],
            )
        updated_row = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        if updated_row is None:
            raise RuntimeError("Updated clinical assessment could not be reloaded.")

        assessment = _row_to_dict(
            updated_row,
            prepared["results"],
        )

        if before_commit is not None:
            before_commit(conn, assessment)

    return get_clinical_assessment(
        auth_id,
        assessment_id,
    )


def delete_clinical_assessment(
    auth_id: int,
    assessment_id: int,
    *,
    delete_documents: bool = False,
    before_commit: Callable[[Any], None] | None = None,
    document_before_commit: Callable[[Any, int], None] | None = None,
) -> bool:
    init_db()

    with get_conn() as conn:
        if not require_writable_auth(conn, auth_id):
            return False

        linked_documents = conn.execute(
            """
            SELECT id FROM auth_documents
            WHERE auth_id = ? AND assessment_id = ?
            ORDER BY id
            """,
            (auth_id, assessment_id),
        ).fetchall()

        if linked_documents and not delete_documents:
            raise ClinicalAssessmentHasDocumentsError(
                "Remove supporting documents before deleting this assessment."
            )

        if linked_documents:
            conn.execute(
                "DELETE FROM auth_documents WHERE auth_id = ? AND assessment_id = ?",
                (auth_id, assessment_id),
            )

            if document_before_commit is not None:
                for document in linked_documents:
                    document_before_commit(conn, int(document["id"]))

        cursor = conn.execute(
            """
            DELETE FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        )

        deleted = cursor.rowcount > 0

        if deleted and before_commit is not None:
            before_commit(conn)

    return deleted
