from __future__ import annotations

from collections import defaultdict
from typing import Any

from authstatus_api.authorizations.data_quality import dimension
from authstatus_api.authorizations.denial_insights.aggregation import (
    sample_state,
    summarize_follow_up_cases,
)
from authstatus_api.crypto import ENCRYPTED_TEXT_PREFIX, DecryptionError, decrypt_text

Record = dict[str, Any]


def reviewer_outcomes(
    records: list[Record],
    by_root: dict[int, dict[str, Record]],
    *,
    preliminary_minimum: int,
    standard_minimum: int,
) -> list[Record]:
    """Use the same resolved case per adverse root as the overall P2P metrics."""
    groups: dict[tuple[str, ...], list[Record]] = defaultdict(list)
    labels = {}
    for root in records:
        case = by_root.get(root["id"], {}).get("p2p")
        if not case or not case["resolved"]:
            continue
        token = case.get("reviewer_token")
        if token and not token.startswith(ENCRYPTED_TEXT_PREFIX):
            raise DecryptionError("Decision reviewer is not encrypted.")
        reviewer = dimension(decrypt_text(token))
        review = dimension(root.get("review_type"))
        if review == "Unknown":
            review = dimension(root.get("auth_type"))
        values = (
            dimension(root.get("insurance")),
            review,
            dimension(root.get("loc")),
            reviewer,
        )
        key = tuple(value.casefold() for value in values)
        labels.setdefault(key, values)
        groups[key].append(case)

    rows = []
    for key, cases in sorted(groups.items()):
        payer, review, loc, reviewer = labels[key]
        totals = summarize_follow_up_cases(cases, review_type="p2p")
        count = totals["resolved_count"]
        rows.append(
            {
                "payer": payer,
                "review_type": review.replace("_", " "),
                "loc": loc,
                "reviewer": None if reviewer.casefold() == "unknown" else reviewer,
                "resolved_count": count,
                "overturned_count": totals["overturned_count"],
                "upheld_count": totals["upheld_count"],
                "other_count": count
                - totals["overturned_count"]
                - totals["upheld_count"],
                "overturn_rate": totals["overturn_rate"],
                "sample_state": sample_state(
                    count,
                    preliminary_minimum=preliminary_minimum,
                    standard_minimum=standard_minimum,
                ),
            }
        )
    return rows
