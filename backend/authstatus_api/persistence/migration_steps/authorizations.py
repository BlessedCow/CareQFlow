from __future__ import annotations

from typing import Any


def add_core_authorization_columns(conn: Any) -> None:
    auth_columns = {
        str(row["name"]) for row in conn.execute("PRAGMA table_info(auths)").fetchall()
    }

    auth_column_definitions = (
        ("member_id", "TEXT"),
        ("auth_number", "TEXT"),
        ("group_number", "TEXT"),
        ("date_of_birth", "TEXT"),
        ("insurance", "TEXT"),
        ("insurance_fax", "TEXT"),
        ("requested_days", "INTEGER NOT NULL DEFAULT 0"),
        ("approved_days", "INTEGER NOT NULL DEFAULT 0"),
        ("review_due_date", "TEXT"),
        ("programming_days", "TEXT"),
        ("submitted_at", "TEXT"),
        ("decision_at", "TEXT"),
    )

    for column_name, definition in auth_column_definitions:
        if column_name not in auth_columns:
            conn.execute(f"ALTER TABLE auths ADD COLUMN {column_name} {definition}")

    event_columns = {
        str(row["name"])
        for row in conn.execute("PRAGMA table_info(auth_events)").fetchall()
    }

    event_column_definitions = (
        ("requested_days", "INTEGER NOT NULL DEFAULT 0"),
        ("approved_days", "INTEGER NOT NULL DEFAULT 0"),
        ("auth_start_date", "TEXT"),
        ("auth_end_date", "TEXT"),
        ("review_due_date", "TEXT"),
    )

    for column_name, definition in event_column_definitions:
        if column_name not in event_columns:
            conn.execute(
                f"ALTER TABLE auth_events ADD COLUMN {column_name} {definition}"
            )


def add_denial_follow_up_columns(conn: Any) -> None:
    auth_columns = {
        str(row["name"]) for row in conn.execute("PRAGMA table_info(auths)").fetchall()
    }

    column_definitions = (
        ("denial_reason_category", "TEXT"),
        ("denial_reason_notes", "TEXT"),
        ("denial_prevention_notes", "TEXT"),
        ("denied_days", "INTEGER NOT NULL DEFAULT 0"),
        ("denial_date", "TEXT"),
        ("denial_through_date", "TEXT"),
        ("denial_level_of_care", "TEXT"),
        ("denial_source", "TEXT"),
        ("p2p_requested", "INTEGER NOT NULL DEFAULT 0"),
        ("p2p_scheduled_at", "TEXT"),
        ("p2p_deadline", "TEXT"),
        ("p2p_outcome", "TEXT"),
        ("p2p_reviewer", "TEXT"),
        ("p2p_notes", "TEXT"),
        ("appeal_submitted", "INTEGER NOT NULL DEFAULT 0"),
        ("appeal_deadline", "TEXT"),
        ("appeal_outcome", "TEXT"),
        ("appeal_notes", "TEXT"),
        ("retro_requested", "INTEGER NOT NULL DEFAULT 0"),
        ("retro_deadline", "TEXT"),
        ("retro_outcome", "TEXT"),
        ("retro_notes", "TEXT"),
    )

    for column_name, definition in column_definitions:
        if column_name not in auth_columns:
            conn.execute(f"ALTER TABLE auths ADD COLUMN {column_name} {definition}")


def add_authorization_analytics_columns(conn: Any) -> None:
    auth_columns = {
        str(row["name"]) for row in conn.execute("PRAGMA table_info(auths)").fetchall()
    }

    column_definitions = (("insurance_plan", "TEXT"),)

    for column_name, definition in column_definitions:
        if column_name not in auth_columns:
            conn.execute(f"ALTER TABLE auths ADD COLUMN {column_name} {definition}")


def add_authorization_void_columns(conn: Any) -> None:
    existing_columns = {
        str(row["name"]) for row in conn.execute("PRAGMA table_info(auths)").fetchall()
    }

    column_definitions = (
        (
            "is_voided",
            "INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1))",
        ),
        ("voided_at", "TEXT"),
        ("voided_by_user_id", "INTEGER"),
        ("void_reason", "TEXT"),
    )

    for column_name, definition in column_definitions:
        if column_name not in existing_columns:
            conn.execute(f"ALTER TABLE auths ADD COLUMN {column_name} {definition}")


def create_authorization_loc_episodes_table(conn: Any) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS auth_loc_episodes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            auth_id INTEGER NOT NULL,
            loc TEXT NOT NULL,
            started_at TEXT NOT NULL,
            ended_at TEXT,
            source TEXT NOT NULL DEFAULT 'manual',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (auth_id) REFERENCES auths (id) ON DELETE CASCADE
        )
        """)


def create_clinical_assessments_table(conn: Any) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS clinical_assessments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            auth_id INTEGER NOT NULL,
            auth_event_id INTEGER,
            instrument TEXT NOT NULL,
            score REAL NOT NULL,
            assessed_at TEXT NOT NULL,
            loc TEXT,
            source TEXT NOT NULL DEFAULT 'manual',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (auth_id) REFERENCES auths (id) ON DELETE CASCADE,
            FOREIGN KEY (auth_event_id) REFERENCES auth_events (id) ON DELETE SET NULL
        )
        """)


def add_decision_p2p_reviewer(conn: Any) -> None:
    # Existing decisions have no reliable reviewer history.
    conn.execute("ALTER TABLE auth_decision_snapshots ADD COLUMN p2p_reviewer TEXT")


def create_authorization_decision_snapshots_table(conn: Any) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS auth_decision_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            auth_id INTEGER NOT NULL,
            auth_event_id INTEGER,
            facility TEXT NOT NULL,
            insurance TEXT,
            insurance_plan TEXT,
            loc TEXT NOT NULL,
            auth_type TEXT NOT NULL,
            outcome TEXT NOT NULL,
            requested_days INTEGER NOT NULL DEFAULT 0,
            approved_days INTEGER NOT NULL DEFAULT 0,
            denied_days INTEGER NOT NULL DEFAULT 0,
            decision_at TEXT NOT NULL,
            denial_reason_category TEXT,
            denial_source TEXT,
            days_at_current_loc INTEGER,
            total_treatment_days INTEGER,
            source TEXT NOT NULL DEFAULT 'manual',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (auth_id) REFERENCES auths (id) ON DELETE CASCADE,
            FOREIGN KEY (auth_event_id) REFERENCES auth_events (id) ON DELETE SET NULL
        )
        """)


def add_decision_provenance_columns(conn: Any) -> None:
    auth_columns = {
        str(row["name"]) for row in conn.execute("PRAGMA table_info(auths)").fetchall()
    }

    auth_column_definitions = (
        ("p2p_decided_at", "TEXT"),
        ("appeal_decided_at", "TEXT"),
        ("retro_decided_at", "TEXT"),
    )

    for column_name, definition in auth_column_definitions:
        if column_name not in auth_columns:
            conn.execute(f"ALTER TABLE auths ADD COLUMN {column_name} {definition}")

    snapshot_columns = {
        str(row["name"])
        for row in conn.execute("PRAGMA table_info(auth_decision_snapshots)").fetchall()
    }

    snapshot_column_definitions = (
        ("snapshot_role", "TEXT NOT NULL DEFAULT 'legacy'"),
        ("review_type", "TEXT NOT NULL DEFAULT 'unknown'"),
        ("parent_snapshot_id", "INTEGER"),
        ("root_snapshot_id", "INTEGER"),
        ("follow_up_decision_at", "TEXT"),
        ("context_derivation_version", "INTEGER NOT NULL DEFAULT 1"),
        ("context_provenance", "TEXT NOT NULL DEFAULT 'legacy'"),
    )

    for column_name, definition in snapshot_column_definitions:
        if column_name not in snapshot_columns:
            conn.execute(
                f"ALTER TABLE auth_decision_snapshots "
                f"ADD COLUMN {column_name} {definition}"
            )


def add_retro_review_context_columns(conn: Any) -> None:
    auth_columns = {
        str(row["name"]) for row in conn.execute("PRAGMA table_info(auths)").fetchall()
    }

    auth_column_definitions = (
        ("retro_reviewed_from", "TEXT"),
        ("retro_reviewed_to", "TEXT"),
        ("retro_reviewed_loc", "TEXT"),
        ("retro_reason", "TEXT"),
    )

    for column_name, definition in auth_column_definitions:
        if column_name not in auth_columns:
            conn.execute(f"ALTER TABLE auths ADD COLUMN {column_name} {definition}")

    snapshot_columns = {
        str(row["name"])
        for row in conn.execute("PRAGMA table_info(auth_decision_snapshots)").fetchall()
    }

    snapshot_column_definitions = (
        ("reviewed_from", "TEXT"),
        ("reviewed_to", "TEXT"),
        ("reviewed_loc", "TEXT"),
        ("retro_reason", "TEXT"),
    )

    for column_name, definition in snapshot_column_definitions:
        if column_name not in snapshot_columns:
            conn.execute(
                f"ALTER TABLE auth_decision_snapshots "
                f"ADD COLUMN {column_name} {definition}"
            )


def add_authorization_query_indexes(conn: Any) -> None:
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_auth_events_auth_date
        ON auth_events (auth_id, event_date)
        """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_auth_documents_auth_assessment
        ON auth_documents (auth_id, assessment_id)
        """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_clinical_assessments_auth_date
        ON clinical_assessments (auth_id, assessed_at)
        """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_auth_loc_episodes_auth_start
        ON auth_loc_episodes (auth_id, started_at)
        """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_auth_decision_snapshots_auth_date
        ON auth_decision_snapshots (auth_id, COALESCE(follow_up_decision_at, decision_at))
        """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_auth_decision_snapshots_follow_up_root
        ON auth_decision_snapshots (root_snapshot_id)
        WHERE snapshot_role = 'follow_up'
        """)


def add_authorization_admission_date(conn: Any) -> None:
    columns = {
        str(row["name"]) for row in conn.execute("PRAGMA table_info(auths)").fetchall()
    }

    if "admission_date" not in columns:
        conn.execute("ALTER TABLE auths ADD COLUMN admission_date TEXT")
