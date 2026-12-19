from __future__ import annotations

import re
from math import isfinite
from typing import Any

MAX_ASSESSMENT_RESULTS = 64

RESULT_KEY_PATTERN = re.compile(r"^[a-z][a-z0-9_]{0,63}$")


def normalize_assessment_metadata(
    value: Any,
    field_name: str,
) -> str | None:
    if value is None:
        return None

    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string.")

    normalized = value.strip()

    if len(normalized) > 64:
        raise ValueError(f"{field_name} must not exceed 64 characters.")

    return normalized or None


def normalize_assessment_results(
    values: Any,
) -> list[dict[str, Any]]:
    if not isinstance(values, list):
        raise ValueError("results must be a list.")

    if len(values) > MAX_ASSESSMENT_RESULTS:
        raise ValueError("Too many assessment results.")

    results: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    for value in values:
        if not isinstance(value, dict):
            raise ValueError("Each assessment result must be an object.")

        if set(value) - {
            "component_key",
            "numeric_value",
            "coded_value",
        }:
            raise ValueError("Unknown assessment result fields.")

        component_key = value.get("component_key")

        if not isinstance(component_key, str) or not RESULT_KEY_PATTERN.fullmatch(
            component_key
        ):
            raise ValueError("Invalid assessment component key.")

        if component_key in seen_keys:
            raise ValueError("Duplicate assessment component key.")

        numeric_value = value.get("numeric_value")
        coded_value = value.get("coded_value")

        if (numeric_value is None) == (coded_value is None):
            raise ValueError(
                "Each assessment component requires exactly one result value."
            )

        if numeric_value is not None:
            if isinstance(numeric_value, bool) or not isinstance(
                numeric_value, (int, float)
            ):
                raise ValueError("Assessment component score must be numeric.")

            try:
                numeric_value = float(numeric_value)
            except OverflowError as exc:
                raise ValueError("Assessment component score must be finite.") from exc

            if not isfinite(numeric_value):
                raise ValueError("Assessment component score must be finite.")

        if coded_value is not None:
            if not isinstance(coded_value, str) or not RESULT_KEY_PATTERN.fullmatch(
                coded_value
            ):
                raise ValueError("Invalid coded assessment result.")

        seen_keys.add(component_key)

        results.append(
            {
                "component_key": component_key,
                "numeric_value": numeric_value,
                "coded_value": coded_value,
            }
        )

    return sorted(results, key=lambda result: result["component_key"])


def load_assessment_results(
    conn: Any,
    auth_id: int,
    assessment_id: int | None = None,
) -> dict[int, list[dict[str, Any]]]:
    rows = conn.execute(
        """
        SELECT
            r.assessment_id,
            r.component_key,
            r.numeric_value,
            r.coded_value
        FROM clinical_assessment_results AS r
        JOIN clinical_assessments AS a
            ON a.id = r.assessment_id
        WHERE a.auth_id = ?
          AND (? IS NULL OR a.id = ?)
        ORDER BY r.assessment_id, r.component_key
        """,
        (
            auth_id,
            assessment_id,
            assessment_id,
        ),
    ).fetchall()

    results: dict[int, list[dict[str, Any]]] = {}

    for row in rows:
        results.setdefault(int(row["assessment_id"]), []).append(
            {
                "component_key": str(row["component_key"]),
                "numeric_value": (
                    float(row["numeric_value"])
                    if row["numeric_value"] is not None
                    else None
                ),
                "coded_value": row["coded_value"],
            }
        )

    return results


def replace_assessment_results(
    conn: Any,
    assessment_id: int,
    results: list[dict[str, Any]],
) -> None:
    conn.execute(
        """
        DELETE FROM clinical_assessment_results
        WHERE assessment_id = ?
        """,
        (assessment_id,),
    )

    if not results:
        return

    conn.executemany(
        """
        INSERT INTO clinical_assessment_results (
            assessment_id,
            component_key,
            numeric_value,
            coded_value
        )
        VALUES (?, ?, ?, ?)
        """,
        [
            (
                assessment_id,
                result["component_key"],
                result["numeric_value"],
                result["coded_value"],
            )
            for result in results
        ],
    )
