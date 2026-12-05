from __future__ import annotations

from typing import Any


def add_assessment_document_link(conn: Any) -> None:
    conn.execute("""
        ALTER TABLE auth_documents ADD COLUMN assessment_id INTEGER
            REFERENCES clinical_assessments (id) ON DELETE NO ACTION
            CHECK (
                (assessment_id IS NULL AND document_type <> 'clinical_assessment')
                OR
                (assessment_id IS NOT NULL AND document_type = 'clinical_assessment')
            )
        """)
    conn.execute("""
        CREATE INDEX idx_auth_documents_assessment_id
        ON auth_documents (assessment_id)
        """)
    conn.execute("""
        CREATE TRIGGER auth_documents_assessment_owner_insert
        BEFORE INSERT ON auth_documents
        WHEN NEW.assessment_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM clinical_assessments
            WHERE id = NEW.assessment_id AND auth_id = NEW.auth_id
        )
        BEGIN
            SELECT RAISE(ABORT, 'Assessment must belong to the authorization');
        END
        """)
    conn.execute("""
        CREATE TRIGGER auth_documents_assessment_owner_update
        BEFORE UPDATE OF assessment_id, auth_id ON auth_documents
        WHEN NEW.assessment_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM clinical_assessments
            WHERE id = NEW.assessment_id AND auth_id = NEW.auth_id
        )
        BEGIN
            SELECT RAISE(ABORT, 'Assessment must belong to the authorization');
        END
        """)
    conn.execute("""
        CREATE TRIGGER clinical_assessments_document_owner_update
        BEFORE UPDATE OF auth_id ON clinical_assessments
        WHEN NEW.auth_id <> OLD.auth_id AND EXISTS (
            SELECT 1 FROM auth_documents WHERE assessment_id = OLD.id
        )
        BEGIN
            SELECT RAISE(ABORT, 'Assessment has linked documents');
        END
        """)
