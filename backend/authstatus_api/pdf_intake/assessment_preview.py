from __future__ import annotations

import re
from collections.abc import Callable
from datetime import date, datetime, time

from pydantic import BaseModel, ConfigDict, Field

from authstatus_api.authorizations.assessment_instruments import (
    ASSESSMENT_INSTRUMENTS,
    get_assessment_instrument,
    validate_optional_components,
)
from authstatus_api.pdf_intake.extractor import PdfTextExtractionResult
from authstatus_api.pdf_intake.schemas import PdfCandidateSource, PdfIntakeCandidate


class AssessmentPreviewResult(BaseModel):
    component_key: str
    candidate: PdfIntakeCandidate

    model_config = ConfigDict(extra="forbid")


class AssessmentPdfPreviewResponse(BaseModel):
    instrument: PdfIntakeCandidate | None = None
    score: PdfIntakeCandidate | None = None
    assessed_at: PdfIntakeCandidate | None = None
    instrument_version: PdfIntakeCandidate | None = None
    scoring_method: PdfIntakeCandidate | None = None
    results: list[AssessmentPreviewResult] = Field(default_factory=list)
    has_usable_text: bool
    ambiguous: bool = False

    model_config = ConfigDict(extra="forbid")


def _key(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.casefold())


_INSTRUMENT_NAMES = {
    _key(name): instrument.instrument
    for instrument in ASSESSMENT_INSTRUMENTS
    for name in (instrument.instrument, *instrument.aliases)
}
# DLA-20 results must still explicitly identify an average score.
_INSTRUMENT_NAMES["dla20"] = "DLA-20 Average"

_INSTRUMENT_FIELDS = {"instrument", "assessmentinstrument", "assessmentname", "assessmenttype", "scale"}
_DATE_FIELDS = {
    "assessedat", "assessmentdate", "assessmentdatetime", "dateofassessment",
    "dateadministered", "administrationdate", "completedat",
}
_TIME_FIELDS = {"assessmenttime", "timeofassessment", "timeadministered", "administrationtime"}
_VERSION_FIELDS = {"version", "instrumentversion", "assessmentversion"}
_METHOD_FIELDS = {"scoringmethod", "scoremethod", "scoring", "scoreformat"}
_SCORE_FIELDS = {"totalscore", "overallscore", "assessmentscore", "score", "total"}
_AVERAGE_FIELDS = {"averagescore", "average", "dla20average", "dla20averagescore"}

_MAX_LABEL_LENGTH = 100
_MAX_VALUE_LENGTH = 128
Pair = tuple[str, str, PdfCandidateSource]


_WITHDRAWAL_SCORE_ALIASES = {
    "COWS": {
        "pulse": ("resting pulse rate", "pulse rate"),
        "pupils": ("pupil size",),
        "joint_aches": ("bone or joint aches", "bone joint aches"),
        "nasal_tearing": ("runny nose or tearing",),
        "gi_upset": ("GI upset",),
        "tremor": ("tremor",),
        "gooseflesh": ("gooseflesh skin", "gooseflesh"),
    },
    "CIWA-Ar": {
        "sweating": ("paroxysmal sweats",),
        "tactile": ("tactile disturbances",),
        "auditory": ("auditory disturbances",),
        "visual": ("visual disturbances",),
        "headache": ("headache", "headache fullness in head"),
        "orientation": ("orientation and clouding of sensorium",),
    },
}


def _optional_score_labels(instrument: str, key: str, label: str) -> set[str]:
    names = (key, label, *_WITHDRAWAL_SCORE_ALIASES.get(instrument, {}).get(key, ()))
    labels = {_key(name) if _key(name).endswith("score") else _key(name) + "score" for name in names}
    # Require an explicit score label for pulse, rather than interpreting a measured heart rate.
    if key != "pulse" and instrument != "CIWA-B":
        labels.update(_key(name) for name in names)
    return labels


def _pairs(extraction: PdfTextExtractionResult) -> tuple[list[Pair], list[Pair]]:
    fields: list[Pair] = []
    headings: list[Pair] = []
    known_labels = (
        _INSTRUMENT_FIELDS | _DATE_FIELDS | _TIME_FIELDS | _VERSION_FIELDS
        | _METHOD_FIELDS | _SCORE_FIELDS | _AVERAGE_FIELDS
        | {"depression", "anxiety", "stress", "screeningresult", "screeningoutcome",
           "risklevel", "riskclassification", "documentedrisklevel", "documentedscreeningresult"}
    )
    for instrument in ASSESSMENT_INSTRUMENTS:
        for name in (instrument.instrument, *instrument.aliases):
            prefix = _key(name)
            known_labels.update(prefix + suffix for suffix in _SCORE_FIELDS)
            known_labels.add(prefix)
        for component in instrument.optional_components:
            known_labels.update(
                _optional_score_labels(instrument.instrument, component.component_key, component.label)
            )
        for fmt in instrument.result_formats:
            for component in fmt.components:
                known_labels.update({_key(component.component_key), _key(component.label)})
                known_labels.add(_key(component.label) + "score")

    # The DAST-10 questionnaire labels its own fields Date and DAST Score.
    # Scope these otherwise ambiguous labels to a page with an explicit DAST-10 heading
    # and a named score widget; do not infer the instrument from a generic score label.
    dast_pages = {
        page_number
        for page_number, page in enumerate(extraction.page_texts, start=1)
        if any(_INSTRUMENT_NAMES.get(_key(line)) == "DAST-10" for line in page.splitlines())
    }
    dast_score_pages = {
        field.page_number
        for field in extraction.form_fields
        if field.field_type == "Tx"
        and _key(field.name) == "dastscore"
        and field.page_number in dast_pages
    }

    for field in extraction.form_fields:
        if (
            field.field_type != "Tx"
            or len(field.name) > _MAX_LABEL_LENGTH
            or not 0 < len(field.value.strip()) <= _MAX_VALUE_LENGTH
        ):
            continue
        label = _key(field.name)
        if field.page_number in dast_score_pages:
            label = {"date": "assessmentdate", "dastscore": "totalscore"}.get(label, label)
        if label in known_labels:
            fields.append((label, field.value.strip(), "form_field"))

    for page in extraction.page_texts:
        lines = page.splitlines()
        for index, raw in enumerate(lines):
            line = raw.strip()
            if not line or len(line) > _MAX_LABEL_LENGTH + _MAX_VALUE_LENGTH + 1:
                continue
            name = _key(line)
            if name in _INSTRUMENT_NAMES:
                headings.append(("instrument", line, "embedded_text"))
            # An explicit label followed by a value on the next line is also supported.
            match = re.fullmatch(r"([^:=]{1,100})\s*[:=]\s*(.{1,128})", line)
            if match:
                label, value = match.groups()
                if _key(label) in known_labels:
                    fields.append((_key(label), value.strip(), "embedded_text"))
            elif (
                _key(line.rstrip(":=")) in known_labels
                and index + 1 < len(lines)
                and name not in _INSTRUMENT_NAMES
            ):
                value = lines[index + 1].strip()
                if 0 < len(value) <= _MAX_VALUE_LENGTH:
                    fields.append((_key(line.rstrip(":=")), value, "embedded_text"))

    return fields, headings


def _candidate(value: str, source: PdfCandidateSource) -> PdfIntakeCandidate:
    return PdfIntakeCandidate(
        value=value,
        source=source,
        confidence="high" if source == "form_field" else "medium",
        needs_review=True,
    )


class _Candidates:
    def __init__(self, fields: list[Pair]):
        self.fields = fields
        self.ambiguous = False

    def choose(
        self,
        labels: set[str],
        normalize: Callable[[str], str | None],
    ) -> PdfIntakeCandidate | None:
        values: dict[str, PdfCandidateSource] = {}
        invalid = False
        for label, raw, source in self.fields:
            if label not in labels:
                continue
            value = normalize(raw)
            if value is None:
                invalid = True
                continue
            if value not in values or source == "form_field":
                values[value] = source

        if len(values) > 1 or (invalid and values):
            self.ambiguous = True
            return None
        if not values:
            return None
        value, source = next(iter(values.items()))
        return _candidate(value, source)


def _normalize_time(value: str) -> str | None:
    if not re.fullmatch(r"\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm]|Z|[+-]\d{2}:\d{2})?", value):
        return None
    try:
        if value[-2:].upper() in {"AM", "PM"}:
            value = re.sub(r"\s*([APap][Mm])$", r" \1", value)
            fmt = "%I:%M:%S %p" if value.count(":") == 2 else "%I:%M %p"
            result = datetime.strptime(value, fmt).time()
        else:
            if len(value.partition(":")[0]) == 1:
                value = "0" + value
            result = time.fromisoformat(value)
        return result.isoformat(timespec="seconds" if result.second else "minutes")
    except ValueError:
        return None


def _normalize_date(value: str) -> str | None:
    match = re.fullmatch(r"(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})(?:[T ](.+))?", value)
    if match is None:
        return None
    raw_date, raw_time = match.groups()
    try:
        day = (
            datetime.strptime(raw_date, "%m/%d/%Y").date()
            if "/" in raw_date else date.fromisoformat(raw_date)
        ).isoformat()
    except ValueError:
        return None
    if raw_time is None:
        return day
    normalized_time = _normalize_time(raw_time)
    return f"{day}T{normalized_time}" if normalized_time else None


def _number(value: str, maximum: float | None) -> float | None:
    match = re.fullmatch(r"(\d{1,5}(?:\.\d{1,6})?)(?:\s*/\s*(\d{1,5}(?:\.\d{1,6})?))?", value)
    if match is None:
        return None
    numerator, denominator = match.groups()
    if denominator is not None and float(denominator) != maximum:
        return None
    return float(numerator)


def _option(value: str, options: tuple[str, ...]) -> str | None:
    return next((option for option in options if _key(value) == _key(option)), None)


def parse_assessment_pdf(extraction: PdfTextExtractionResult) -> AssessmentPdfPreviewResponse:
    empty = AssessmentPdfPreviewResponse(has_usable_text=extraction.has_usable_text)
    fields, headings = _pairs(extraction)
    candidates = _Candidates(fields + headings)

    # Instrument-prefixed score fields can explicitly identify the instrument.
    prefixed_scores = {
        prefix + suffix: instrument_name
        for prefix, instrument_name in _INSTRUMENT_NAMES.items()
        for suffix in _SCORE_FIELDS | {"averagescore", ""}
    }
    prefixed_scores["dla20average"] = "DLA-20 Average"
    for label, raw, source in fields:
        if label in prefixed_scores and re.match(r"^\d", raw):
            candidates.fields.append(("instrument", prefixed_scores[label], source))

    instrument = candidates.choose(_INSTRUMENT_FIELDS, lambda value: _INSTRUMENT_NAMES.get(_key(value)))
    if not instrument:
        return empty.model_copy(update={"ambiguous": candidates.ambiguous})

    definition = get_assessment_instrument(instrument.value)
    if definition is None:
        return empty

    # Distinguish assessment timestamps from admission dates, birth dates and print dates.
    # Normalize date and time separately so duplicate date-only and timestamp values agree.
    assessed_date = candidates.choose(
        _DATE_FIELDS, lambda value: normalized[:10] if (normalized := _normalize_date(value)) else None
    )
    time_fields = [(label, raw, source) for label, raw, source in fields if label in _TIME_FIELDS]
    for label, raw, source in fields:
        if label in _DATE_FIELDS and (normalized := _normalize_date(raw)) and "T" in normalized:
            time_fields.append(("assessmenttime", normalized.split("T", 1)[1], source))
    time_candidates = _Candidates(time_fields)
    assessed_time = time_candidates.choose(_TIME_FIELDS, _normalize_time)
    candidates.ambiguous |= time_candidates.ambiguous
    assessed_at = assessed_date
    if assessed_date and assessed_time:
        source = (
            "form_field"
            if assessed_date.source == assessed_time.source == "form_field" else "embedded_text"
        )
        assessed_at = _candidate(f"{assessed_date.value}T{assessed_time.value}", source)

    version = candidates.choose(_VERSION_FIELDS, lambda value: _option(value, definition.version_options))
    score = None
    method = None
    results: list[AssessmentPreviewResult] = []

    if not definition.result_formats:
        labels = set(_SCORE_FIELDS)
        for name in (definition.instrument, *definition.aliases):
            labels.update(_key(name) + suffix for suffix in _SCORE_FIELDS | {""})
        if definition.instrument == "DLA-20 Average":
            labels = _AVERAGE_FIELDS

        def scalar(value: str) -> str | None:
            numeric = _number(value, definition.max_score)
            return str(numeric) if numeric is not None and definition.accepts_score(numeric) else None

        score = candidates.choose(labels, scalar)
        for component in definition.optional_components:
            labels = _optional_score_labels(
                definition.instrument, component.component_key, component.label
            )

            def documented(value: str, component=component) -> str | None:
                numeric = _number(value, component.max_score)
                if numeric is not None and component.accepts_result(
                    {"numeric_value": numeric, "coded_value": None}
                ):
                    return str(numeric)
                return None

            result = candidates.choose(labels, documented)
            if result:
                results.append(
                    AssessmentPreviewResult(component_key=component.component_key, candidate=result)
                )

        if score is not None and results:
            try:
                validate_optional_components(
                    definition,
                    float(score.value),
                    [
                        {
                            "component_key": result.component_key,
                            "numeric_value": float(result.candidate.value),
                            "coded_value": None,
                        }
                        for result in results
                    ],
                )
            except ValueError:
                candidates.ambiguous = True
    else:
        formats = definition.result_formats
        method_options = {fmt.scoring_method: fmt.scoring_method for fmt in formats}
        method_options.update({fmt.label: fmt.scoring_method for fmt in formats})
        method = candidates.choose(
            _METHOD_FIELDS,
            lambda value: next(
                (code for label, code in method_options.items() if _key(label) == _key(value)),
                None,
            ),
        )
        # A unique catalog format is structural, not an inferred clinical result.
        if (
            len(formats) == 1
            and method is None
            and not candidates.ambiguous
            and not any(label in _METHOD_FIELDS for label, _, _ in fields)
        ):
            method = _candidate(formats[0].scoring_method, instrument.source)

        fmt = next((fmt for fmt in formats if method and fmt.scoring_method == method.value), None)
        if fmt:
            for component in fmt.components:
                labels = {
                    _key(component.component_key), _key(component.label), _key(component.label) + "score"
                }
                if component.component_key == "screening_result":
                    labels.add("screeningoutcome")
                if component.component_key == "documented_risk_level":
                    labels.update({"risklevel", "riskclassification"})

                def normalize_result(
                    value: str, component=component
                ) -> str | None:
                    if component.coded_values:
                        return _option(value, component.coded_values)
                    numeric = _number(value, component.max_score)
                    if numeric is not None and component.accepts_result(
                        {"numeric_value": numeric, "coded_value": None}
                    ):
                        return str(numeric)
                    return None

                result = candidates.choose(labels, normalize_result)
                if result:
                    results.append(
                        AssessmentPreviewResult(component_key=component.component_key, candidate=result)
                    )

    # Do not combine competing values from different assessment records.
    if candidates.ambiguous:
        return empty.model_copy(update={"ambiguous": True})

    return AssessmentPdfPreviewResponse(
        instrument=instrument,
        score=score,
        assessed_at=assessed_at,
        instrument_version=version,
        scoring_method=method,
        results=results,
        has_usable_text=extraction.has_usable_text,
    )
