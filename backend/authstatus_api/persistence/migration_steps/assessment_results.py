from __future__ import annotations

from typing import Any


def add_clinical_assessment_results(conn: Any) -> None:
    conn.execute("""
        ALTER TABLE clinical_assessments
        ADD COLUMN score_value REAL
        """)

    conn.execute("""
        UPDATE clinical_assessments
        SET score_value = score
        """)

    conn.execute("""
        ALTER TABLE clinical_assessments
        DROP COLUMN score
        """)

    conn.execute("""
        ALTER TABLE clinical_assessments
        RENAME COLUMN score_value TO score
        """)

    conn.execute("""
        ALTER TABLE clinical_assessments
        ADD COLUMN instrument_version TEXT
        """)

    conn.execute("""
        ALTER TABLE clinical_assessments
        ADD COLUMN scoring_method TEXT
        """)

    conn.execute("""
        CREATE TABLE clinical_assessment_results (
            assessment_id INTEGER NOT NULL,
            component_key TEXT NOT NULL CHECK (
                length(component_key) BETWEEN 1 AND 64
                AND component_key = trim(component_key)
            ),
            numeric_value REAL,
            coded_value TEXT,
            PRIMARY KEY (assessment_id, component_key),
            FOREIGN KEY (assessment_id)
                REFERENCES clinical_assessments (id)
                ON DELETE CASCADE,
            CHECK (
                (
                    numeric_value IS NOT NULL
                    AND typeof(numeric_value) IN ('integer', 'real')
                    AND abs(numeric_value) <= 1.7976931348623157e308
                    AND coded_value IS NULL
                )
                OR
                (
                    numeric_value IS NULL
                    AND coded_value IS NOT NULL
                    AND typeof(coded_value) = 'text'
                    AND length(coded_value) BETWEEN 1 AND 64
                    AND coded_value = trim(coded_value)
                )
            )
        )
        """)
