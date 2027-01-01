from typing import Any


def create_assessment_review_tables(conn: Any) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS assessment_import_scores (
            assessment_id INTEGER PRIMARY KEY REFERENCES clinical_assessments(id) ON DELETE CASCADE,
            document_id INTEGER NOT NULL,
            instrument TEXT NOT NULL,
            score REAL NOT NULL
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS quality_alert_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            auth_id INTEGER NOT NULL,
            assessment_id INTEGER NOT NULL,
            issue TEXT NOT NULL,
            revision TEXT NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('acknowledged', 'dismissed', 'resolved', 'reopened')),
            reason TEXT,
            reviewed_by INTEGER NOT NULL,
            reviewed_at TEXT NOT NULL,
            UNIQUE(auth_id, assessment_id, issue, revision)
        )
    """)
