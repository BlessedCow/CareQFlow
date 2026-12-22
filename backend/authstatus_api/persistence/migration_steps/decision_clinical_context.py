from __future__ import annotations

from typing import Any


def create_decision_clinical_context_table(conn: Any) -> None:
    # Assessment identifiers are historical references. Corrections and deletions
    # of the original assessment must leave the captured values intact.
    conn.execute("""
        CREATE TABLE decision_clinical_context (
            snapshot_id INTEGER PRIMARY KEY
                REFERENCES auth_decision_snapshots (id) ON DELETE CASCADE,
            assessment_id INTEGER,
            assessment_event_id INTEGER,
            assessment_source TEXT,
            assessed_at TEXT,
            assessment_updated_at TEXT,
            instrument_version TEXT,
            scoring_method TEXT,
            clinical_instrument TEXT,
            clinical_latest_score REAL,
            clinical_score_age_days INTEGER CHECK (clinical_score_age_days >= 0),
            clinical_score_change REAL,
            clinical_score_trend TEXT CHECK (
                clinical_score_trend IN ('increasing', 'decreasing', 'stable')
            ),
            clinical_assessment_count INTEGER NOT NULL CHECK (clinical_assessment_count >= 0),
            clinical_min_score REAL,
            clinical_max_score REAL,
            CHECK (
                (clinical_assessment_count = 0 AND assessment_id IS NULL
                    AND clinical_latest_score IS NULL AND clinical_instrument IS NULL
                    AND clinical_score_age_days IS NULL AND clinical_min_score IS NULL
                    AND clinical_max_score IS NULL)
                OR
                (clinical_assessment_count > 0 AND assessment_id IS NOT NULL
                    AND assessed_at IS NOT NULL AND assessment_updated_at IS NOT NULL
                    AND clinical_instrument IS NOT NULL AND clinical_latest_score IS NOT NULL
                    AND clinical_score_age_days IS NOT NULL AND clinical_min_score IS NOT NULL
                    AND clinical_max_score IS NOT NULL
                    AND clinical_latest_score BETWEEN clinical_min_score AND clinical_max_score)
            ),
            CHECK (
                (clinical_assessment_count < 2 AND clinical_score_change IS NULL
                    AND clinical_score_trend IS NULL)
                OR
                (clinical_assessment_count >= 2 AND clinical_score_change IS NOT NULL
                    AND clinical_score_trend IS NOT NULL)
            )
        )
        """)
    conn.execute("""
        CREATE TRIGGER decision_clinical_context_prevent_update
        BEFORE UPDATE ON decision_clinical_context
        BEGIN
            SELECT RAISE(ABORT, 'Captured clinical context cannot be updated');
        END
        """)
    conn.execute("""
        CREATE TRIGGER decision_clinical_context_prevent_delete
        BEFORE DELETE ON decision_clinical_context
        WHEN EXISTS (SELECT 1 FROM auth_decision_snapshots WHERE id = OLD.snapshot_id)
        BEGIN
            SELECT RAISE(ABORT, 'Captured clinical context belongs to an existing decision');
        END
        """)


def add_decision_evidence_details(conn: Any) -> None:
    # NULL preserves the distinction between unknown history and a known empty list.
    conn.execute("""
        ALTER TABLE decision_clinical_context ADD COLUMN previous_score REAL
            CHECK (previous_score IS NULL OR (
                clinical_assessment_count >= 2
                AND previous_score BETWEEN clinical_min_score AND clinical_max_score
            ))
        """)
    conn.execute("""
        ALTER TABLE decision_clinical_context ADD COLUMN matching_time_count INTEGER
            CHECK (matching_time_count IS NULL
                OR matching_time_count BETWEEN 1 AND clinical_assessment_count)
        """)
    conn.execute("""
        ALTER TABLE decision_clinical_context ADD COLUMN document_ids_json TEXT
            CHECK (document_ids_json IS NULL OR assessment_id IS NOT NULL)
        """)
