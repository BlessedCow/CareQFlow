from collections import defaultdict
from contextlib import closing
from hashlib import sha256
from json import dumps
from typing import Annotated, Any, Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from authstatus_api.audit.service import record_audit_event
from authstatus_api.authorizations.mappings import auth_row_to_dict
from authstatus_api.authorizations.quality_alerts import attach_quality_alerts
from authstatus_api.authorizations.state import current_timestamp
from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db

Record = dict[str, Any]
ReviewAction = Literal["acknowledge", "dismiss", "restore"]
ReviewReason = Literal["known_exception", "reviewed_no_action", "tracked_elsewhere"]


class QualityReviewRequest(BaseModel):
    key: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    keys: list[Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]] | None = Field(
        default=None, min_length=1, max_length=1000
    )
    action: ReviewAction
    reason: ReviewReason | None = None

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_selection(self) -> "QualityReviewRequest":
        if (self.key is None) == (self.keys is None):
            raise ValueError("Select one alert or a batch of alerts.")
        if self.keys is not None and (len(set(self.keys)) != len(self.keys) or self.action == "restore"):
            raise ValueError("Invalid bulk alert selection.")
        return self


def _digest(value: Any) -> str:
    return sha256(dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def _key(row: Record) -> str:
    return _digest([row["auth_id"], row["assessment_id"], row["issue"], row["revision"]])


def _current(conn: Any) -> dict[str, Record]:
    raw = {row["id"]: dict(row) for row in conn.execute("SELECT * FROM auths WHERE is_voided = 0")}
    records = attach_quality_alerts([auth_row_to_dict(row) for row in raw.values()], conn)
    records = [row for row in records if row["quality_alerts"]]
    if not records:
        return {}
    assessment_auths = {row["id"] for row in records
                        if any(alert.get("assessment_id") for alert in row["quality_alerts"])}
    children: dict[int, list[Any]] = defaultdict(list)
    for row in conn.execute("""
        SELECT a.*, r.component_key, r.numeric_value, r.coded_value
        FROM clinical_assessments a
        LEFT JOIN clinical_assessment_results r ON r.assessment_id = a.id
        ORDER BY a.auth_id, a.id, r.component_key
    """):
        if row["auth_id"] in assessment_auths:
            children[row["auth_id"]].append(dict(row))
    for row in conn.execute("""
        SELECT auth_id, assessment_id, id, updated_at
        FROM auth_documents WHERE assessment_id IS NOT NULL ORDER BY auth_id, id
    """):
        if row["auth_id"] in assessment_auths:
            children[row["auth_id"]].append(dict(row))
    live: dict[str, Record] = {}
    for record in records:
        auth_id = record["id"]
        if not record["quality_alerts"]:
            continue
        auth_revision = _digest(raw[auth_id])
        assessment_revision = _digest([auth_revision, children[auth_id]])
        for alert in record["quality_alerts"]:
            assessment_id = alert.get("assessment_id") or 0
            for issue in alert["issues"]:
                item = {
                    "auth_id": auth_id,
                    "assessment_id": assessment_id,
                    "issue": issue,
                    "revision": assessment_revision if assessment_id else auth_revision,
                    "status": "active",
                    "reason": None,
                    "reviewed_by": None,
                    "reviewed_at": None,
                }
                live[_key(item)] = item
    return live


def _audit(conn: Any, row: Record, user: Record, request: Request, action: str, new: str) -> None:
    record_audit_event(
        conn=conn, user=user, request=request,
        action=f"quality_alert.{action}", resource_type="quality_alert",
        resource_id=row["id"],
        metadata={
            "auth_id": row["auth_id"], "assessment_id": row["assessment_id"] or None,
            "issue_code": row["issue"], "previous_status": row["status"],
            "new_status": new, "reason": row.get("reason"),
        },
    )


def _reconcile(conn: Any, live: dict[str, Record], user: Record, request: Request) -> list[Record]:
    reviews = [dict(row) for row in conn.execute("SELECT * FROM quality_alert_reviews ORDER BY id DESC")]
    logical = {(row["auth_id"], row["assessment_id"], row["issue"]) for row in live.values()}
    for row in reviews:
        key = _key(row)
        if row["status"] == "resolved" and key in live:
            conn.execute("UPDATE quality_alert_reviews SET status = 'reopened' WHERE id = ?", (row["id"],))
            _audit(conn, row, user, request, "reopen", "reopened")
            row["status"] = "reopened"
            continue
        if row["status"] not in {"acknowledged", "dismissed"}:
            continue
        if key in live:
            live[key] = row
            continue
        identity = (row["auth_id"], row["assessment_id"], row["issue"])
        target = "reopened" if identity in logical else "resolved"
        conn.execute("UPDATE quality_alert_reviews SET status = ? WHERE id = ?", (target, row["id"]))
        _audit(conn, row, user, request, "reopen" if target == "reopened" else "resolve", target)
        row["status"] = target
    return reviews


def manage_quality_alerts(
    user: Record, request: Request, change: QualityReviewRequest | None = None,
) -> list[Record]:
    if user["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Operation not permitted for this role.")
    init_db()
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        live = _current(conn)
        reviews = _reconcile(conn, live, user, request)
        if change is not None:
            keys = change.keys if change.keys is not None else ([change.key] if change.key else [])
            for key in keys:
                row = live.get(key)
                if row is None:
                    raise HTTPException(
                        status_code=409, detail="Alert has changed. Refresh and review it again."
                    )
                old = row["status"]
                if change.action == "dismiss" and change.reason is None:
                    raise HTTPException(status_code=422, detail="Select a dismissal reason.")
                target = {"acknowledge": "acknowledged", "dismiss": "dismissed", "restore": "reopened"}[
                    change.action
                ]
                permitted = {
                    "active": {"acknowledge", "dismiss"},
                    "acknowledged": {"dismiss", "restore"},
                    "dismissed": {"restore"},
                }
                if change.action not in permitted.get(old, set()):
                    raise HTTPException(status_code=409, detail="Alert status has changed.")
                reason = change.reason if target == "dismissed" else None
                conn.execute(
                    """
                    INSERT INTO quality_alert_reviews
                        (auth_id, assessment_id, issue, revision, status, reason, reviewed_by, reviewed_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(auth_id, assessment_id, issue, revision) DO UPDATE SET
                        status=excluded.status, reason=excluded.reason,
                        reviewed_by=excluded.reviewed_by, reviewed_at=excluded.reviewed_at
                    """,
                    (row["auth_id"], row["assessment_id"], row["issue"], row["revision"],
                     target, reason, user["id"], current_timestamp()),
                )
                saved = conn.execute(
                    """
                    SELECT * FROM quality_alert_reviews
                    WHERE auth_id = ? AND assessment_id = ? AND issue = ? AND revision = ?
                    """,
                    (row["auth_id"], row["assessment_id"], row["issue"], row["revision"]),
                ).fetchone()
                _audit(
                    conn, {**row, "id": saved["id"], "reason": reason}, user, request, change.action, target
                )
            live = _current(conn)
            reviews = _reconcile(conn, live, user, request)
        items = list(live.values()) + [row for row in reviews if _key(row) not in live]
        if change is None:
            record_audit_event(
                conn=conn, user=user, request=request, action="quality_alert.list",
                resource_type="quality_alert", metadata={"result_count": len(items)},
            )
        return [
            {**{k: row[k] for k in (
                "auth_id", "assessment_id", "issue", "status", "reason", "reviewed_by", "reviewed_at"
            )}, "key": _key(row)}
            for row in items
        ]


def has_active_quality_alerts(user: Record) -> bool:
    if user["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Operation not permitted for this role.")
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN")
        live = _current(conn)
        if not live:
            return False
        reviewed = {
            _key(dict(row)) for row in conn.execute(
                "SELECT * FROM quality_alert_reviews WHERE status IN ('acknowledged', 'dismissed')"
            )
        }
        return any(key not in reviewed for key in live)
