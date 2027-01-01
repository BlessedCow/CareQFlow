from __future__ import annotations

from datetime import date, datetime
from typing import Any

from authstatus_api.crypto import decrypt_text

ASSESSMENT_DOCUMENT_TYPE = "clinical_assessment"
MAX_ASSESSMENT_PDF_BYTES = 10 * 1024 * 1024


def is_pre_admission_assessment(
    conn: Any,
    auth_id: int,
    assessed_at: str,
) -> bool:
    row = conn.execute(
        "SELECT admission_date FROM auths WHERE id = ?",
        (auth_id,),
    ).fetchone()

    if row is None:
        return False

    admission_date = decrypt_text(row["admission_date"])
    return bool(
        admission_date
        and datetime.fromisoformat(assessed_at).date() < date.fromisoformat(admission_date)
    )


def assessment_has_documents(conn: Any, auth_id: int, assessment_id: int) -> bool:
    return conn.execute(
        """
        SELECT 1 FROM auth_documents
        WHERE auth_id = ? AND assessment_id = ?
        LIMIT 1
        """,
        (auth_id, assessment_id),
    ).fetchone() is not None
