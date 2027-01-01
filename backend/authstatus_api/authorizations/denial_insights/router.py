from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from authstatus_api.audit.service import record_audit_event
from authstatus_api.authorizations.denial_insights.comparisons import ComparisonChoice
from authstatus_api.authorizations.denial_insights.repository import (
    InvalidDenialInsightsFilterError,
    build_denial_insights,
)
from authstatus_api.authorizations.denial_insights.rules import (
    RuleThresholds,
)
from authstatus_api.security.dependencies import require_role

router = APIRouter(
    prefix="/api/denial-insights",
    tags=["denial-insights"],
)

DenialInsightsUser = Depends(
    require_role(
        "Admin",
        "UR",
    )
)


class DenialInsightsThresholdsRequest(BaseModel):
    minimum_sample_size: int = Field(default=5, ge=1)
    minimum_denial_rate: float = Field(
        default=0.20,
        ge=0,
        le=1,
    )
    minimum_relative_increase: float = Field(
        default=0.25,
        ge=0,
    )

    model_config = ConfigDict(extra="forbid")


class DenialInsightsQueryRequest(BaseModel):
    compare_by: ComparisonChoice | None = None
    dimensions: list[str] = Field(default_factory=list)
    filters: dict[str, str] = Field(default_factory=dict)
    baseline_filters: dict[str, str] = Field(default_factory=dict)
    start_at: str | None = None
    end_at: str | None = None
    preliminary_minimum: int = Field(default=5, ge=1)
    standard_minimum: int = Field(default=20, ge=1)
    rule_thresholds: DenialInsightsThresholdsRequest = Field(
        default_factory=DenialInsightsThresholdsRequest
    )
    include_evidence_calculation: bool = False

    model_config = ConfigDict(extra="forbid")


class DenialInsightsResponse(BaseModel):
    dimensions: list[str]
    filters: dict[str, str]
    baseline_filters: dict[str, str]
    start_at: str | None
    end_at: str | None
    summary: dict[str, Any]
    quality: dict[str, Any]
    comparisons: list[dict[str, Any]] | None
    reviewer_outcomes: list[dict[str, Any]] | None
    follow_up_metrics: dict[str, dict[str, Any]]
    retro_root_metrics: dict[str, Any]
    baseline: dict[str, Any]
    groups: list[dict[str, Any]]
    evaluations: list[dict[str, Any]]


@router.post(
    "/query",
    response_model=DenialInsightsResponse,
)
def query_denial_insights(
    payload: DenialInsightsQueryRequest,
    request: Request,
    current_user: dict = DenialInsightsUser,
) -> DenialInsightsResponse:
    if payload.standard_minimum < payload.preliminary_minimum:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=("standard_minimum cannot be lower than " "preliminary_minimum."),
        )

    thresholds = RuleThresholds(
        minimum_sample_size=(payload.rule_thresholds.minimum_sample_size),
        minimum_denial_rate=(payload.rule_thresholds.minimum_denial_rate),
        minimum_relative_increase=(payload.rule_thresholds.minimum_relative_increase),
    )

    if payload.include_evidence_calculation and current_user["role"] != "Admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=("Evidence calculation details are restricted " "to Admin users."),
        )

    try:
        result = build_denial_insights(
            dimensions=payload.dimensions,
            compare_by=payload.compare_by,
            start_at=payload.start_at,
            end_at=payload.end_at,
            filters=payload.filters,
            baseline_filters=payload.baseline_filters,
            preliminary_minimum=payload.preliminary_minimum,
            standard_minimum=payload.standard_minimum,
            rule_thresholds=thresholds,
            include_evidence_calculation=(payload.include_evidence_calculation),
        )
    except (
        InvalidDenialInsightsFilterError,
        ValueError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    response = DenialInsightsResponse(**result)
    if payload.compare_by == "p2p_reviewer":
        record_audit_event(
            action="denial_insights.reviewer_outcomes",
            resource_type="auth_decision_snapshot",
            user=current_user,
            metadata={"result_count": len(response.reviewer_outcomes or [])},
            request=request,
        )
    return response
