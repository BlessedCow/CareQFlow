from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

DATE_FORMAT_MESSAGE = "Date values must use YYYY-MM-DD format."


def validate_optional_date(
    value: str | None,
    *,
    field_name: str,
) -> str | None:
    if value is None:
        return None

    normalized_value = value.strip()

    if not normalized_value:
        return ""

    try:
        date.fromisoformat(normalized_value)
    except ValueError as exc:
        raise ValueError(f"{field_name}: {DATE_FORMAT_MESSAGE}") from exc

    return normalized_value


def validate_admission_date(value: str | None) -> str | None:
    normalized = validate_optional_date(
        value,
        field_name="admission_date",
    )

    if not normalized:
        return normalized

    parsed_date = date.fromisoformat(normalized)

    if parsed_date.isoformat() != normalized:
        raise ValueError("Admission date must use YYYY-MM-DD format.")

    if parsed_date > date.today():
        raise ValueError("Admission date cannot be in the future.")

    return normalized


def validate_date_range(
    start_value: str | None,
    end_value: str | None,
) -> None:
    if not start_value or not end_value:
        return

    if date.fromisoformat(end_value) < date.fromisoformat(start_value):
        raise ValueError(
            "Authorization end date cannot be before " "the authorization start date."
        )


class AuthBase(BaseModel):
    facility: str
    client_name: str
    member_id: str = ""
    auth_number: str = ""
    group_number: str = ""
    date_of_birth: str = ""
    admission_date: str = ""
    loc: str
    insurance: str = ""
    insurance_plan: str = ""
    insurance_phone: str = ""
    insurance_fax: str = ""
    submission_methods: str
    portal_name: str = ""
    fax_numbers: str = ""
    live_call_type: str = ""
    scheduled_call_at: str = ""
    care_manager_enabled: bool = False
    care_manager_details: str = ""
    requested_days: int = Field(default=0, ge=0)
    approved_days: int = Field(default=0, ge=0)
    notes_links: str = ""
    auth_type: str
    status: str
    discharge_clinical_needed: bool = False
    no_pa_required: bool = False
    progress_made: bool = False
    facility_informed: bool = False
    waiting_on_clinicals: bool = False
    los_requested: str = ""
    days_approved: str = ""
    auth_start_date: str = ""
    auth_end_date: str = ""
    programming_days: str = ""
    review_due_date: str = ""
    submitted_at: str | None = None
    decision_at: str | None = None
    denial_reason_category: str = ""
    denial_reason_notes: str = ""
    denial_prevention_notes: str = ""
    denied_days: int = Field(default=0, ge=0)
    denial_date: str = ""
    denial_through_date: str = ""
    denial_level_of_care: str = ""
    denial_source: str = ""
    p2p_requested: bool = False
    p2p_scheduled_at: str = ""
    p2p_deadline: str = ""
    p2p_decided_at: str = ""
    p2p_outcome: str = ""
    p2p_reviewer: str = ""
    p2p_notes: str = ""
    appeal_submitted: bool = False
    appeal_deadline: str = ""
    appeal_decided_at: str = ""
    appeal_outcome: str = ""
    appeal_notes: str = ""
    retro_requested: bool = False
    retro_deadline: str = ""
    retro_decided_at: str = ""
    retro_outcome: str = ""
    retro_notes: str = ""
    retro_reviewed_from: str = ""
    retro_reviewed_to: str = ""
    retro_reviewed_loc: str = ""
    retro_reason: str = ""

    @field_validator(
        "date_of_birth",
        "auth_start_date",
        "auth_end_date",
        "review_due_date",
        "denial_date",
        "denial_through_date",
        "p2p_deadline",
        "p2p_decided_at",
        "appeal_deadline",
        "appeal_decided_at",
        "retro_deadline",
        "retro_decided_at",
        "retro_reviewed_from",
        "retro_reviewed_to",
        mode="before",
    )
    @classmethod
    def validate_date_fields(
        cls,
        value: str | None,
        info,
    ) -> str | None:
        return validate_optional_date(
            value,
            field_name=info.field_name,
        )

    @field_validator("date_of_birth")
    @classmethod
    def reject_future_date_of_birth(
        cls,
        value: str,
    ) -> str:
        if value and date.fromisoformat(value) > date.today():
            raise ValueError("Date of birth cannot be in the future.")

        return value

    @field_validator("admission_date")
    @classmethod
    def validate_admission_date_field(cls, value: str) -> str:
        return validate_admission_date(value) or ""

    @model_validator(mode="after")
    def validate_authorization_dates(self) -> AuthBase:
        validate_date_range(
            self.auth_start_date,
            self.auth_end_date,
        )

        return self


class AuthCreate(AuthBase):
    model_config = ConfigDict(extra="forbid")


class AuthUpdate(BaseModel):
    facility: str | None = None
    client_name: str | None = None
    member_id: str | None = None
    auth_number: str | None = None
    group_number: str | None = None
    date_of_birth: str | None = None
    admission_date: str | None = None
    loc: str | None = None
    insurance: str | None = None
    insurance_plan: str | None = None
    insurance_phone: str | None = None
    insurance_fax: str | None = None
    submission_methods: str | None = None
    portal_name: str | None = None
    fax_numbers: str | None = None
    live_call_type: str | None = None
    scheduled_call_at: str | None = None
    care_manager_enabled: bool | None = None
    care_manager_details: str | None = None
    notes_links: str | None = None
    auth_type: str | None = None
    status: str | None = None
    discharge_clinical_needed: bool | None = None
    no_pa_required: bool | None = None
    progress_made: bool | None = None
    facility_informed: bool | None = None
    waiting_on_clinicals: bool | None = None
    los_requested: str | None = None
    days_approved: str | None = None
    auth_start_date: str | None = None
    auth_end_date: str | None = None
    programming_days: str | None = None
    submitted_at: str | None = None
    review_due_date: str | None = None
    decision_at: str | None = None
    requested_days: int | None = Field(default=None, ge=0)
    approved_days: int | None = Field(default=None, ge=0)
    denial_reason_category: str | None = None
    denial_reason_notes: str | None = None
    denial_prevention_notes: str | None = None
    denied_days: int | None = Field(default=None, ge=0)
    denial_date: str | None = None
    denial_through_date: str | None = None
    denial_level_of_care: str | None = None
    denial_source: str | None = None
    p2p_requested: bool | None = None
    p2p_scheduled_at: str | None = None
    p2p_deadline: str | None = None
    p2p_decided_at: str | None = None
    p2p_outcome: str | None = None
    p2p_reviewer: str | None = None
    p2p_notes: str | None = None
    appeal_submitted: bool | None = None
    appeal_deadline: str | None = None
    appeal_decided_at: str | None = None
    appeal_outcome: str | None = None
    appeal_notes: str | None = None
    retro_requested: bool | None = None
    retro_deadline: str | None = None
    retro_decided_at: str | None = None
    retro_outcome: str | None = None
    retro_notes: str | None = None
    retro_reviewed_from: str | None = None
    retro_reviewed_to: str | None = None
    retro_reviewed_loc: str | None = None
    retro_reason: str | None = None

    model_config = ConfigDict(extra="forbid")

    @field_validator(
        "date_of_birth",
        "auth_start_date",
        "auth_end_date",
        "review_due_date",
        "denial_date",
        "denial_through_date",
        "p2p_deadline",
        "p2p_decided_at",
        "appeal_deadline",
        "appeal_decided_at",
        "retro_deadline",
        "retro_decided_at",
        "retro_reviewed_from",
        "retro_reviewed_to",
        mode="before",
    )
    @classmethod
    def validate_date_fields(
        cls,
        value: str | None,
        info,
    ) -> str | None:
        return validate_optional_date(
            value,
            field_name=info.field_name,
        )

    @field_validator("date_of_birth")
    @classmethod
    def reject_future_date_of_birth(
        cls,
        value: str | None,
    ) -> str | None:
        if value and date.fromisoformat(value) > date.today():
            raise ValueError("Date of birth cannot be in the future.")

        return value

    @field_validator("admission_date")
    @classmethod
    def validate_admission_date_field(cls, value: str | None) -> str | None:
        return validate_admission_date(value)

    @model_validator(mode="after")
    def validate_authorization_dates(self) -> AuthUpdate:
        validate_date_range(
            self.auth_start_date,
            self.auth_end_date,
        )

        return self


class AuthQualityAlert(BaseModel):
    assessment_id: int | None = None
    instrument: str | None = None
    assessed_at: str | None = None
    days_before_admission: int | None = None
    issues: list[str]


class AuthRecord(AuthBase):
    id: int
    quality_alerts: list[AuthQualityAlert] = Field(default_factory=list)
    is_voided: bool = False
    voided_at: str | None = None
    voided_by_user_id: int | None = None
    void_reason: str | None = None
    care_manager_enabled: bool = Field(default=False)
    discharge_clinical_needed: bool = Field(default=False)
    no_pa_required: bool = Field(default=False)
    progress_made: bool = Field(default=False)
    facility_informed: bool = Field(default=False)
    waiting_on_clinicals: bool = Field(default=False)
    created_at: str
    updated_at: str


class AuthListResponse(BaseModel):
    auths: list[AuthRecord]


AuthDocumentType = Literal[
    "auth_request",
    "approval_letter",
    "denial_letter",
    "other",
]


class AuthDocumentRecord(BaseModel):
    id: int
    auth_id: int
    document_type: AuthDocumentType
    original_filename: str
    content_type: str
    file_size_bytes: int
    created_at: str
    updated_at: str

    model_config = ConfigDict(extra="forbid")


class AuthDocumentListResponse(BaseModel):
    documents: list[AuthDocumentRecord]

    model_config = ConfigDict(extra="forbid")


class AssessmentDocumentRecord(BaseModel):
    id: int
    auth_id: int
    assessment_id: int
    document_type: Literal["clinical_assessment"]
    original_filename: str
    content_type: str
    file_size_bytes: int
    created_at: str
    updated_at: str

    model_config = ConfigDict(extra="forbid")


class AssessmentDocumentListResponse(BaseModel):
    documents: list[AssessmentDocumentRecord]

    model_config = ConfigDict(extra="forbid")


class AuthEventBase(BaseModel):
    event_type: str
    event_date: str
    event_time: str = ""
    outcome: str = ""
    notes: str = ""
    requested_days: int = Field(default=0, ge=0)
    approved_days: int = Field(default=0, ge=0)
    auth_start_date: str = ""
    auth_end_date: str = ""
    review_due_date: str = ""

    @field_validator(
        "event_date",
        "auth_start_date",
        "auth_end_date",
        "review_due_date",
        mode="before",
    )
    @classmethod
    def validate_date_fields(
        cls,
        value: str | None,
        info,
    ) -> str | None:
        return validate_optional_date(
            value,
            field_name=info.field_name,
        )

    @model_validator(mode="after")
    def validate_authorization_dates(self) -> AuthEventBase:
        validate_date_range(
            self.auth_start_date,
            self.auth_end_date,
        )

        return self


class AuthEventCreate(AuthEventBase):
    model_config = ConfigDict(extra="forbid")


class AuthEventUpdate(BaseModel):
    event_type: str | None = None
    event_date: str | None = None
    event_time: str | None = None
    outcome: str | None = None
    notes: str | None = None
    requested_days: int | None = Field(default=None, ge=0)
    approved_days: int | None = Field(default=None, ge=0)
    auth_start_date: str | None = None
    auth_end_date: str | None = None
    review_due_date: str | None = None

    model_config = ConfigDict(extra="forbid")

    @field_validator(
        "event_date",
        "auth_start_date",
        "auth_end_date",
        "review_due_date",
        mode="before",
    )
    @classmethod
    def validate_date_fields(
        cls,
        value: str | None,
        info,
    ) -> str | None:
        return validate_optional_date(
            value,
            field_name=info.field_name,
        )

    @model_validator(mode="after")
    def validate_authorization_dates(
        self,
    ) -> AuthEventUpdate:
        validate_date_range(
            self.auth_start_date,
            self.auth_end_date,
        )

        return self


class AuthEventRecord(AuthEventBase):
    id: int
    auth_id: int
    recorded_decision_loc: str | None = None
    created_at: str
    updated_at: str


class AuthEventListResponse(BaseModel):
    events: list[AuthEventRecord]


class AuthLocEpisodeBase(BaseModel):
    loc: str
    started_at: str
    ended_at: str | None = None
    source: str = "manual"

    model_config = ConfigDict(extra="forbid")


class AuthLocEpisodeCreate(AuthLocEpisodeBase):
    pass


class AuthLocEpisodeUpdate(BaseModel):
    loc: str | None = None
    started_at: str | None = None
    ended_at: str | None = None
    source: str | None = None

    model_config = ConfigDict(extra="forbid")


class AuthLocEpisodeRecord(AuthLocEpisodeBase):
    id: int
    auth_id: int
    created_at: str
    updated_at: str


class AuthLocEpisodeListResponse(BaseModel):
    episodes: list[AuthLocEpisodeRecord]


class ClinicalAssessmentScoreBand(BaseModel):
    max_score: float
    label: str


class ClinicalAssessmentComponentDefinition(BaseModel):
    component_key: str
    label: str
    min_score: float | None = None
    max_score: float | None = None
    whole_number: bool = True
    score_step: int | None = None
    allowed_scores: list[int] = Field(default_factory=list)
    coded_values: list[str] = Field(default_factory=list)
    required: bool = True
    score_bands: list[ClinicalAssessmentScoreBand] = Field(
        default_factory=list,
    )


class ClinicalAssessmentResultFormat(BaseModel):
    scoring_method: str
    label: str
    components: list[ClinicalAssessmentComponentDefinition]


class ClinicalAssessmentInstrument(BaseModel):
    instrument: str
    category: str
    min_score: float | None = None
    max_score: float | None = None
    whole_number: bool
    version_required: bool = False
    version_options: list[str] = Field(default_factory=list)
    aliases: list[str] = Field(default_factory=list)
    score_guidance: str | None = None
    score_bands: list[ClinicalAssessmentScoreBand] = Field(
        default_factory=list,
    )
    result_formats: list[ClinicalAssessmentResultFormat] = Field(
        default_factory=list,
    )
    optional_components: list[ClinicalAssessmentComponentDefinition] = Field(
        default_factory=list,
    )


class ClinicalAssessmentInstrumentListResponse(BaseModel):
    instruments: list[ClinicalAssessmentInstrument]


class ClinicalAssessmentResult(BaseModel):
    component_key: str = Field(min_length=1, max_length=64)
    numeric_value: float | None = Field(
        default=None,
        strict=True,
        allow_inf_nan=False,
    )
    coded_value: str | None = Field(default=None, max_length=64)

    model_config = ConfigDict(extra="forbid")


class ClinicalAssessmentBase(BaseModel):
    instrument: str
    score: float | None
    assessed_at: str
    auth_event_id: int | None = None
    loc: str | None = None
    source: str = "manual"
    instrument_version: str | None = Field(default=None, max_length=64)
    scoring_method: str | None = Field(default=None, max_length=64)
    results: list[ClinicalAssessmentResult] = Field(
        default_factory=list,
        max_length=64,
    )

    model_config = ConfigDict(extra="forbid")


class ClinicalAssessmentCreate(ClinicalAssessmentBase):
    @field_validator("score", mode="before")
    @classmethod
    def reject_boolean_score(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("score must be numeric.")
        return value


class ClinicalAssessmentUpdate(BaseModel):
    instrument: str | None = None
    score: float | None = None
    assessed_at: str | None = None
    auth_event_id: int | None = None
    loc: str | None = None
    source: str | None = None
    instrument_version: str | None = Field(default=None, max_length=64)
    scoring_method: str | None = Field(default=None, max_length=64)
    results: list[ClinicalAssessmentResult] = Field(
        default_factory=list,
        max_length=64,
    )

    model_config = ConfigDict(extra="forbid")

    @field_validator("score", mode="before")
    @classmethod
    def reject_boolean_score(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("score must be numeric.")
        return value


class ClinicalAssessmentRecord(ClinicalAssessmentBase):
    id: int
    auth_id: int
    created_at: str
    updated_at: str


class ClinicalAssessmentOriginalScore(BaseModel):
    assessment_id: int
    document_id: int
    instrument: str
    score: float


class ClinicalAssessmentHistoryRecord(ClinicalAssessmentRecord):
    documents: list[AssessmentDocumentRecord] | None = None
    original_score: ClinicalAssessmentOriginalScore | None = None
    quality_issues: list[str] = Field(default_factory=list)


class ClinicalAssessmentListResponse(BaseModel):
    assessments: list[ClinicalAssessmentHistoryRecord]


class AuthDecisionSnapshotBase(BaseModel):
    auth_event_id: int | None = None
    facility: str
    insurance: str | None = None
    insurance_plan: str | None = None
    loc: str
    auth_type: str
    outcome: str
    requested_days: int = 0
    approved_days: int = 0
    denied_days: int = 0
    decision_at: str
    denial_reason_category: str | None = None
    denial_source: str | None = None
    days_at_current_loc: int | None = None
    total_treatment_days: int | None = None
    source: str = "manual"
    snapshot_role: str = "legacy"
    review_type: str = "unknown"
    parent_snapshot_id: int | None = None
    root_snapshot_id: int | None = None
    follow_up_decision_at: str | None = None
    reviewed_from: str | None = None
    reviewed_to: str | None = None
    reviewed_loc: str | None = None
    retro_reason: str | None = None
    context_derivation_version: int = Field(default=1, ge=1)
    context_provenance: str = "legacy"

    model_config = ConfigDict(extra="forbid")


class AuthDecisionSnapshotCreate(AuthDecisionSnapshotBase):
    requested_days: int = Field(default=0, ge=0)
    approved_days: int = Field(default=0, ge=0)
    denied_days: int = Field(default=0, ge=0)
    days_at_current_loc: int | None = Field(default=None, ge=0)
    total_treatment_days: int | None = Field(default=None, ge=0)


class AuthDecisionSnapshotRecord(AuthDecisionSnapshotBase):
    p2p_reviewer: str | None = None
    id: int
    auth_id: int
    created_at: str
    updated_at: str


class DecisionDocumentReference(BaseModel):
    id: int = Field(gt=0)
    still_linked: bool

    model_config = ConfigDict(extra="forbid")


class DecisionClinicalEvidence(BaseModel):
    origin: Literal["captured", "no_score", "reconstructed"]
    assessment_state: Literal["matches", "modified", "deleted"] | None
    saved_updated_at: str | None = None
    source_changes: dict[
        Literal[
            "updated_at", "assessment_event_id", "assessed_at", "instrument",
            "instrument_version", "scoring_method", "score", "source",
        ],
        str | int | float | None,
    ] | None = None
    added_document_ids: list[int] | None = None
    assessment_id: int | None
    assessment_event_id: int | None
    source: Literal["manual", "imported", "timeline", "other"] | None
    assessed_at: str | None
    instrument: str | None
    instrument_version: str | None
    scoring_method: str | None
    score: float | None
    age_days: int | None
    previous_score: float | None
    previous_score_calculated: bool
    change: float | None
    trend: Literal["increasing", "decreasing", "stable"] | None
    count: int = Field(ge=0)
    minimum: float | None
    maximum: float | None
    matching_time_count: int | None
    documents: list[DecisionDocumentReference] | None

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class AuthDecisionHistoryRecord(AuthDecisionSnapshotRecord):
    quality_issues: list[str] = Field(default_factory=list)
    clinical_evidence: DecisionClinicalEvidence | None


class AuthDecisionSnapshotListResponse(BaseModel):
    snapshots: list[AuthDecisionHistoryRecord]


class AuthVoidRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)

    model_config = ConfigDict(extra="forbid")


class AuthDeleteRequest(BaseModel):
    challenge_token: str = Field(min_length=1, max_length=512)
    code: str = Field(min_length=6, max_length=6, pattern=r"^[0-9]{6}$")
    reason: str = Field(min_length=3, max_length=500)

    model_config = ConfigDict(extra="forbid")


class DeleteResponse(BaseModel):
    deleted: bool
    id: int


class AnalyticsSummaryResponse(BaseModel):
    total_auths: int
    by_status: dict[str, int]
    by_loc: dict[str, int]
    by_auth_type: dict[str, int]
    no_pa_required: int
    waiting_on_clinicals: int
