from __future__ import annotations

from collections import defaultdict
from contextlib import nullcontext
from datetime import date
from typing import Any

from authstatus_api.authorizations.assessment_evidence import ASSESSMENT_DOCUMENT_TYPE
from authstatus_api.authorizations.data_quality import (
    UNREGISTERED_INSTRUMENT_ISSUE,
    day_issues,
    dimension,
    validate_assessment_history,
)
from authstatus_api.persistence.connections import get_conn

Record = dict[str, Any]


def _date(value: Any) -> date | None:
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def _authorization_issues(record: Record) -> list[str]:
    issues = []
    birth, admission, start, end = (
        _date(record.get(key))
        for key in ("date_of_birth", "admission_date", "auth_start_date", "auth_end_date")
    )
    if birth and admission and admission < birth:
        issues.append("Admission date precedes date of birth")
    if start and end and end < start:
        issues.append("Authorization end date precedes its start date")
    requested, approved, denied = (
        int(record.get(key) or 0) for key in ("requested_days", "approved_days", "denied_days")
    )
    if min(requested, approved, denied) < 0:
        return [*issues, "Negative day count"]
    status = record.get("status")
    if status in {"Approved", "Denied"}:
        outcome = "Partial" if status == "Approved" and 0 < approved < requested else status
        issues.extend(day_issues({**record, "outcome": outcome}))
    elif requested and approved + denied > requested:
        issues.append("Approved and denied days exceed requested days")

    if denied > 0 or status == "Denied":
        for key, label in (
            ("denial_reason_category", "denial category"), ("denial_source", "denial source")
        ):
            if dimension(record.get(key)) == "Unknown":
                issues.append(f"Missing {label}")
    return issues


def attach_quality_alerts(records: list[Record], conn: Any | None = None) -> list[Record]:
    active = {int(record["id"]): record for record in records if not record.get("is_voided")}
    alerts: dict[int, list[Record]] = defaultdict(list)
    if active:
        assessments: dict[int, dict[int, Record]] = defaultdict(dict)
        documented: dict[int, set[int]] = defaultdict(set)
        with (nullcontext(conn) if conn is not None else get_conn()) as connection:
            rows = connection.execute(
                """
                SELECT a.id, a.auth_id, a.instrument, a.assessed_at, a.score,
                       a.instrument_version, a.scoring_method,
                       r.component_key, r.numeric_value, r.coded_value,
                       p.score AS original_score, p.instrument AS original_instrument,
                       EXISTS (
                           SELECT 1 FROM auth_documents AS d
                           WHERE d.assessment_id = a.id AND d.auth_id = a.auth_id
                             AND d.document_type = ?
                       ) AS documented
                FROM clinical_assessments AS a
                JOIN auths AS auth ON auth.id = a.auth_id AND auth.is_voided = 0
                LEFT JOIN clinical_assessment_results AS r ON r.assessment_id = a.id
                LEFT JOIN assessment_import_scores AS p ON p.assessment_id = a.id
                WHERE a.auth_id BETWEEN ? AND ?
                ORDER BY a.auth_id, a.id, r.component_key
                """,
                (ASSESSMENT_DOCUMENT_TYPE, min(active), max(active)),
            )
            for row in rows:
                auth_id = int(row["auth_id"])
                if auth_id not in active:
                    continue
                assessment_id = int(row["id"])
                by_id = assessments[auth_id]
                if assessment_id not in by_id:
                    by_id[assessment_id] = {
                        key: row[key]
                        for key in (
                            "id", "instrument", "assessed_at", "score",
                            "instrument_version", "scoring_method"
                        )
                    }
                    by_id[assessment_id]["results"] = []
                    if row["original_score"] is not None:
                        by_id[assessment_id]["original_score"] = {
                            "score": row["original_score"], "instrument": row["original_instrument"],
                        }
                if row["component_key"] is not None:
                    by_id[assessment_id]["results"].append({
                        "component_key": row["component_key"],
                        "numeric_value": row["numeric_value"],
                        "coded_value": row["coded_value"],
                    })
                if row["documented"]:
                    documented[auth_id].add(assessment_id)

        for auth_id, record in active.items():
            issues = _authorization_issues(record)
            if issues:
                alerts[auth_id].append({"issues": issues})
            history = validate_assessment_history(
                list(assessments[auth_id].values()),
                record.get("admission_date"),
                documented[auth_id],
                date_of_birth=record.get("date_of_birth"),
            )
            for assessment in history:
                issues = [
                    issue for issue in assessment["quality_issues"]
                    if issue != UNREGISTERED_INSTRUMENT_ISSUE
                ]
                if issues:
                    assessed = _date(str(assessment["assessed_at"])[:10])
                    admission = _date(record.get("admission_date"))
                    days_before_admission = (
                        (admission - assessed).days
                        if admission and assessed and assessed < admission else None
                    )
                    alerts[auth_id].append({
                        "assessment_id": assessment["id"],
                        "instrument": assessment["instrument"],
                        "assessed_at": assessment["assessed_at"],
                        "days_before_admission": days_before_admission,
                        "issues": issues,
                    })
    return [{**record, "quality_alerts": alerts[int(record["id"])]} for record in records]
