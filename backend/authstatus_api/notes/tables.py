from __future__ import annotations

from typing import Any


def create_personal_notes_table(conn: Any) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS personal_notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner_id INTEGER NOT NULL,
            encrypted_content TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE RESTRICT
        )
        """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_personal_notes_owner
        ON personal_notes (owner_id, id)
        """)


def create_registered_name_reviews_table(conn: Any) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS registered_name_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            category TEXT NOT NULL CHECK (category IN ('facility', 'insurance')),
            fingerprint TEXT NOT NULL,
            encrypted_name TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE (category, fingerprint)
        )
        """)
