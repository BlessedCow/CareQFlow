from __future__ import annotations

import re
from collections.abc import Callable
from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from authstatus_api.authorizations.assessment_instruments import (
    ASSESSMENT_INSTRUMENTS,
    get_assessment_instrument,
    validate_optional_components,
)
from authstatus_api.pdf_intake.assessment_responses import ResponseStatus, calculate_responses
from authstatus_api.pdf_intake.extractor import PdfOcrStatus, PdfTextExtractionResult
from authstatus_api.pdf_intake.schemas import PdfCandidateSource, PdfIntakeCandidate

Conflict = Literal[
    "instrument",
    "date",
    "time",
    "version",
    "method",
    "score",
    "component",
    "total_mismatch",
]


class AssessmentCandidate(PdfIntakeCandidate):
    form_pages: list[int] = Field(default_factory=list)
    text_pages: list[int] = Field(default_factory=list)
    catalog_default: bool = False
    calculated_from_responses: bool = False
    mark_pages: list[int] = Field(default_factory=list)


class AssessmentPreviewResult(BaseModel):
    component_key: str
    candidate: AssessmentCandidate

    model_config = ConfigDict(extra="forbid")


class AssessmentPdfPreviewResponse(BaseModel):
    instrument: AssessmentCandidate | None = None
    score: AssessmentCandidate | None = None
    assessed_at: AssessmentCandidate | None = None
    instrument_version: AssessmentCandidate | None = None
    scoring_method: AssessmentCandidate | None = None
    results: list[AssessmentPreviewResult] = Field(default_factory=list)
    has_usable_text: bool
    ocr_status: PdfOcrStatus = "not_requested"
    ambiguous: bool = False
    response_status: ResponseStatus = "not_detected"
    response_count: int = 0
    calculated_score: AssessmentCandidate | None = None
    reported_score: AssessmentCandidate | None = None
    conflicts: list[Conflict] = Field(default_factory=list)
    score_proof: str | None = None

    model_config = ConfigDict(extra="forbid")


def _key(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.casefold())


_INSTRUMENT_NAMES = {
    _key(name): instrument.instrument
    for instrument in ASSESSMENT_INSTRUMENTS
    for name in (instrument.instrument, *instrument.aliases)
}
_INSTRUMENT_NAMES["dla20"] = "DLA-20 Average"
_PDF_TITLES = {
    "Patient Health Questionnaire (PHQ-2)": "PHQ-2",
    "Patient Health Questionnaire (2-item)": "PHQ-2",
    "Generalized Anxiety Disorder (GAD-2)": "GAD-2",
    "Generalized Anxiety Disorder (2-item)": "GAD-2",
    "Insomnia Severity Index (ISI)": "ISI",
    "CAGE Questionnaire": "CAGE",
    "CAGE Adapted to Include Drugs (CAGE-AID)": "CAGE-AID",
    "Alcohol Use Disorders Identification Test (AUDIT)": "AUDIT",
    "Alcohol Use Disorders Identification Test Consumption (AUDIT-C)": "AUDIT-C",
    "Beck Depression Inventory (BDI)": "BDI (edition unspecified)",
    "Beck Depression Inventory II (BDI-II)": "BDI-II",
    "Clinical Institute Withdrawal Assessment for Alcohol, Revised (CIWA-Ar)": "CIWA-Ar",
    "Clinical Institute Withdrawal Assessment of Alcohol Scale, Revised (CIWA-Ar)": "CIWA-Ar",
    "Clinical Institute Withdrawal Assessment for Benzodiazepines (CIWA-B)": "CIWA-B",
    "Clinical Opiate Withdrawal Scale (COWS)": "COWS",
    "Columbia Suicide Severity Rating Scale (C-SSRS)": "C-SSRS",
    "Depression Anxiety Stress Scales (DASS-21)": "DASS-21",
    "Daily Living Activities (DLA-20)": "DLA-20 Average",
    "Generalized Anxiety Disorder (GAD-7)": "GAD-7",
    "Mood Disorder Questionnaire (MDQ)": "MDQ",
    "Montreal Cognitive Assessment (MoCA Standard)": "MoCA Standard",
    "Primary Care PTSD Screen for DSM-5 (PC-PTSD-5)": "PC-PTSD-5",
    "PTSD Checklist for DSM-5 (PCL-5)": "PCL-5",
    "Patient Health Questionnaire (PHQ-9)": "PHQ-9",
    "Generalized Anxiety Disorder 7-item (GAD-7)": "GAD-7",
    "Beck Depression Inventory (BDI-II)": "BDI-II",
    "Clinical Opiate Withdrawal Scale": "COWS",
    "Mood Disorder Questionnaire": "MDQ",
    "Patient Health Questionnaire-9": "PHQ-9",
    "Generalized Anxiety Disorder-7": "GAD-7",
    "Drug Abuse Screening Test-10": "DAST-10",
    "Primary Care PTSD Screen for DSM-5": "PC-PTSD-5",
    "PTSD Checklist for DSM-5": "PCL-5",
    "Depression Anxiety Stress Scales-21": "DASS-21",
    "PCL-5 (Past Month)": "PCL-5",
    "PCL-5 (Past Week)": "PCL-5",
    "Clinical Institute Withdrawal Assessment for Alcohol, Revised": "CIWA-Ar",
    "Clinical Institute Withdrawal Assessment of Alcohol Scale, Revised": "CIWA-Ar",
    "Clinical Institute Withdrawal Assessment for Benzodiazepines": "CIWA-B",
    "Alcohol Use Disorders Identification Test": "AUDIT",
    "Alcohol Use Disorders Identification Test Consumption": "AUDIT-C",
    "Patient Health Questionnaire (9-item)": "PHQ-9",
    "Generalized Anxiety Disorder (7-item)": "GAD-7",
}
_INSTRUMENT_NAMES.update({_key(title): name for title, name in _PDF_TITLES.items()})
for title, instrument in _PDF_TITLES.items():
    match = re.fullmatch(r"(.+) \(([^)]+)\)", title)
    if match and _key(match[2]) == _key(instrument):
        _INSTRUMENT_NAMES[_key(f"{match[2]} {match[1]}")] = instrument

for instrument in ASSESSMENT_INSTRUMENTS:
    for qualifier in ("assessment", "screening", "questionnaire", "screening tool", "score sheet"):
        _INSTRUMENT_NAMES[_key(f"{instrument.instrument} {qualifier}")] = instrument.instrument
        _INSTRUMENT_NAMES[_key(f"{qualifier} {instrument.instrument}")] = instrument.instrument

_INSTRUMENT_FIELDS = {
    "instrument",
    "assessmentinstrument",
    "assessment",
    "questionnaire",
    "screeninginstrument",
    "assessmentname",
    "assessmenttype",
    "scale",
}
_DATE_FIELDS = {
    "assessedat",
    "assessmentdate",
    "assessmentdatetime",
    "dateofassessment",
    "dateadministered",
    "administrationdate",
    "completedat",
}
_TIME_FIELDS = {
    "assessmenttime",
    "timeofassessment",
    "timeadministered",
    "administrationtime",
}
_VERSION_FIELDS = {"version", "instrumentversion", "assessmentversion"}
_METHOD_FIELDS = {"scoringmethod", "scoremethod", "scoring", "scoreformat"}
_SCORE_FIELDS = {"totalscore", "overallscore", "assessmentscore", "score", "total"}
_AVERAGE_FIELDS = {"averagescore", "average", "dla20average", "dla20averagescore"}
_PREFIXED_SCORES = {
    label: instrument
    for prefix, instrument in _INSTRUMENT_NAMES.items()
    for label in (
        *[prefix + suffix for suffix in _SCORE_FIELDS | {"averagescore", ""}],
        "total" + prefix + "score",
        "totalscore" + prefix,
        "score" + prefix,
    )
}

_MAX_LABEL_LENGTH = 100
_MAX_VALUE_LENGTH = 128
Pair = tuple[str, str, PdfCandidateSource, int]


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


_CIWA_AR_CHOICE_FIELDS = {
    "scorenauseavomiting": "nauseascore",
    "scoretremor": "tremorscore",
    "scoreparoxysmalsweats": "sweatingscore",
    "scoreanxiety": "anxietyscore",
    "scoreagitation": "agitationscore",
    "scoretactiledisturbances": "tactilescore",
    "scoreauditorydisturbances": "auditoryscore",
    "scorevisualdisturbances": "visualscore",
    "scoreheadache": "headachescore",
    "scoreorientation": "orientationscore",
}


def _optional_score_labels(instrument: str, key: str, label: str) -> set[str]:
    names = (key, label, *_WITHDRAWAL_SCORE_ALIASES.get(instrument, {}).get(key, ()))
    labels = {
        _key(name) if _key(name).endswith("score") else _key(name) + "score"
        for name in names
    }
    labels.update(
        "score" + _key(name).removesuffix("score") for name in names
    )
    if key != "pulse" and instrument != "CIWA-B":
        labels.update(_key(name) for name in names)
    return labels

def _blank_score_prompt(label: str, value: str) -> bool:
    if label not in _SCORE_FIELDS and label not in _PREFIXED_SCORES:
        return False
    match = re.fullmatch(
        r"(?:[_ ]+|[_ ]*/\s*\d{1,3}(?:\s*max(?:imum)?)?"
        r"(?:\s+(?P<caption>(?:rater(?:['’]s)? initials|scoring guide|"
        r"signature|clinician initials)\s*:.*))?)",
        value,
        re.IGNORECASE,
    )
    if match is None:
        return False
    caption = match["caption"]
    return caption is None or re.search(
        r"\b(?:score|total|average)\s*[:=]\s*\d", caption, re.IGNORECASE
    ) is None


def _pairs(extraction: PdfTextExtractionResult) -> tuple[list[Pair], list[Pair]]:
    fields: list[Pair] = []
    headings: list[Pair] = []
    known_labels = (
        _INSTRUMENT_FIELDS
        | _DATE_FIELDS
        | _TIME_FIELDS
        | _VERSION_FIELDS
        | _METHOD_FIELDS
        | _SCORE_FIELDS
        | _AVERAGE_FIELDS
        | {
            "depression",
            "anxiety",
            "stress",
            "screeningresult",
            "screeningoutcome",
            "risklevel",
            "riskclassification",
            "documentedrisklevel",
            "documentedscreeningresult",
        }
    )
    known_labels.update(_PREFIXED_SCORES)
    for instrument in ASSESSMENT_INSTRUMENTS:
        for component in instrument.optional_components:
            known_labels.update(
                _optional_score_labels(
                    instrument.instrument, component.component_key, component.label
                )
            )
        for fmt in instrument.result_formats:
            for component in fmt.components:
                known_labels.update(
                    {_key(component.component_key), _key(component.label)}
                )
                known_labels.add(_key(component.label) + "score")

    page_sources: list[tuple[int, str, PdfCandidateSource]] = [
        (page_number, page, "embedded_text")
        for page_number, page in enumerate(extraction.page_texts, start=1)
    ]
    page_sources.extend((page_number, page, "ocr") for page_number, page in extraction.ocr_page_texts)

    heading_lines: set[tuple[int, PdfCandidateSource, int]] = set()
    for page_number, page, source in page_sources:
        lines = page.splitlines()
        index = 0
        while index < len(lines):
            for length in range(min(3, len(lines) - index), 0, -1):
                title = " ".join(lines[index:index + length])
                if (
                    len(title) <= _MAX_LABEL_LENGTH + _MAX_VALUE_LENGTH
                    and _key(title) in _INSTRUMENT_NAMES
                ):
                    headings.append(("instrument", title, source, page_number))
                    heading_lines.update(
                        (page_number, source, i) for i in range(index, index + length)
                    )
                    index += length
                    break
            else:
                index += 1

    instrument_heading_pages = {page for _, _, _, page in headings}
    dast_pages = {
        page for _, title, _, page in headings if _INSTRUMENT_NAMES.get(_key(title)) == "DAST-10"
    }
    ciwa_ar_pages = {
        page for _, title, _, page in headings if _INSTRUMENT_NAMES.get(_key(title)) == "CIWA-Ar"
    }
    ciwa_ar_form_pages = {
        field.page_number
        for field in extraction.form_fields
        if field.field_type in {"Ch", "Tx"}
        and _key(field.name) in _CIWA_AR_CHOICE_FIELDS
        and field.page_number in ciwa_ar_pages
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
            len(field.name) > _MAX_LABEL_LENGTH
            or not 0 < len(field.value.strip()) <= _MAX_VALUE_LENGTH
        ):
            continue
        label = _key(field.name)
        if field.page_number in ciwa_ar_form_pages and label in _CIWA_AR_CHOICE_FIELDS:
            if field.field_type not in {"Ch", "Tx"}:
                continue
            label = _CIWA_AR_CHOICE_FIELDS[label]
        elif field.field_type not in {"Tx", "Ch"}:
            continue
        elif (
            field.field_type == "Ch"
            and field.page_number not in instrument_heading_pages
            and label not in _INSTRUMENT_FIELDS
        ):
            continue
        elif field.page_number in ciwa_ar_form_pages:
            label = {"date": "assessmentdate", "time": "assessmenttime"}.get(label, label)
        if field.page_number in dast_score_pages:
            label = {"date": "assessmentdate", "dastscore": "totalscore"}.get(
                label, label
            )
        if label in known_labels:
            fields.append((label, field.value.strip(), "form_field", field.page_number))

    filled = {(page, label) for label, _, _, page in fields}
    for page_number, page, source in page_sources:
        lines = page.splitlines()
        for index, raw in enumerate(lines):
            if (page_number, source, index) in heading_lines:
                continue
            line = raw.strip()
            if not line or len(line) > _MAX_LABEL_LENGTH + _MAX_VALUE_LENGTH + 1:
                continue
            name = _key(line)
            match = re.fullmatch(r"([^:=]{1,100})\s*[:=]\s*(.{1,128})", line)
            if not match:
                cell = re.fullmatch(
                    r"([a-zA-Z0-9 /()_-]{1,100}?) +"
                    r"([0-9]{1,5}(?:[.][0-9]{1,6})?(?: *(?:/|out of) *[0-9]{1,5})?(?: +points?)?)",
                    line,
                )
                if cell and (
                    cell[1].rstrip().casefold().endswith("score")
                    or cell[1].strip().casefold() in {"total", "average", "dla-20 average"}
                ):
                    match = cell
            if match:
                label, value = match.groups()
                range_label = re.fullmatch(
                    r"(.+?)\s*\(0\s*[-–]\s*(\d{1,3})\)", label.strip()
                )
                if range_label and (
                    _key(range_label[1]) in _SCORE_FIELDS or _key(range_label[1]) in _PREFIXED_SCORES
                ):
                    if re.fullmatch(r"\d+(?:\.\d+)?", value.strip()):
                        label, value = range_label[1], f"{value.strip()}/{range_label[2]}"
                if (
                    _key(label) == "assessmenttime"
                    and page_number in ciwa_ar_pages
                    and re.fullmatch(r"~?\s*\d+\s*minutes?", value.strip(), re.IGNORECASE)
                ):
                    continue
                if _blank_score_prompt(_key(label), value.strip()):
                    continue
                if _key(label) in known_labels:
                    fields.append(
                        (_key(label), value.strip(), source, page_number)
                    )
            elif (
                _key(line.rstrip(":=")) in known_labels
                and index + 1 < len(lines)
                and name not in _INSTRUMENT_NAMES
            ):
                value = lines[index + 1].strip()
                if _blank_score_prompt(_key(line.rstrip(":=")), value):
                    continue
                if page_number in ciwa_ar_pages and re.fullmatch(
                    r"score\s*\(\s*\d+\s*[-–]\s*\d+\s*\)\s*[:=]?",
                    value,
                    re.IGNORECASE,
                ):
                    continue
                if (page_number, name) in filled or source == "ocr":
                    next_label = _key(re.split(r"[:=]", value, maxsplit=1)[0])
                    if next_label in known_labels or value.casefold() in {
                        "not difficult",
                        "not difficult at all",
                        "comments:",
                        "notes:",
                        "signature:",
                    }:
                        continue
                if 0 < len(value) <= _MAX_VALUE_LENGTH:
                    fields.append(
                        (_key(line.rstrip(":=")), value, source, page_number)
                    )

    return fields, headings


def _candidate(
    value: str, source: PdfCandidateSource, **details
) -> AssessmentCandidate:
    return AssessmentCandidate(
        **details,
        value=value,
        source=source,
        confidence="high" if source == "form_field" else "low" if source == "ocr" else "medium",
        needs_review=True,
    )


class _Candidates:
    def __init__(self, fields: list[Pair]):
        self.fields = fields
        self.conflicts: set[Conflict] = set()

    @property
    def ambiguous(self) -> bool:
        return bool(self.conflicts)

    def choose(
        self,
        labels: set[str],
        normalize: Callable[[str], str | None],
        field: Conflict,
    ) -> AssessmentCandidate | None:
        pages: dict[PdfCandidateSource, set[int]] = {
            "form_field": set(),
            "embedded_text": set(),
            "ocr": set(),
        }
        values: dict[str, PdfCandidateSource] = {}
        priority = {"form_field": 0, "embedded_text": 1, "ocr": 2}
        invalid = False
        for label, raw, source, page in self.fields:
            if label not in labels:
                continue
            value = normalize(raw)
            if value is None:
                invalid = True
                continue
            pages[source].add(page)
            if value not in values or priority[source] < priority[values[value]]:
                values[value] = source

        if len(values) > 1 or (invalid and values):
            self.conflicts.add(field)
            return None
        if not values:
            return None
        value, source = next(iter(values.items()))
        return _candidate(
            value,
            source,
            form_pages=sorted(pages["form_field"]),
            text_pages=sorted(pages["embedded_text"]),
            ocr_pages=sorted(pages["ocr"]),
        )


def _normalize_time(value: str) -> str | None:
    if not re.fullmatch(
        r"\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm]|Z|[+-]\d{2}:\d{2})?", value
    ):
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
    match = re.fullmatch(
        r"(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4})(?:[T ](.+))?", value
    )
    if match is None:
        return None
    raw_date, raw_time = match.groups()
    try:
        day = (
            datetime.strptime(raw_date, "%m/%d/%Y").date()
            if "/" in raw_date
            else date.fromisoformat(raw_date)
        ).isoformat()
    except ValueError:
        return None
    if raw_time is None:
        return day
    normalized_time = _normalize_time(raw_time)
    return f"{day}T{normalized_time}" if normalized_time else None


def _number(value: str, maximum: float | None) -> float | None:
    match = re.fullmatch(
        r"(\d{1,5}(?:\.\d{1,6})?)(?:\s*(?:/|out of)\s*(\d{1,5}(?:\.\d{1,6})?))?"
        r"(?:\s+points?)?", value, re.IGNORECASE
    )
    if match is None:
        return None
    numerator, denominator = match.groups()
    if denominator is not None and float(denominator) != maximum:
        return None
    return float(numerator)


def _option(value: str, options: tuple[str, ...]) -> str | None:
    return next((option for option in options if _key(value) == _key(option)), None)


def parse_assessment_pdf(
    extraction: PdfTextExtractionResult,
) -> AssessmentPdfPreviewResponse:
    empty = AssessmentPdfPreviewResponse(
        has_usable_text=extraction.has_usable_text, ocr_status=extraction.ocr_status
    )
    fields, headings = _pairs(extraction)
    candidates = _Candidates(fields + headings)

    prefixed_scores = _PREFIXED_SCORES | {"dla20average": "DLA-20 Average"}
    for label, raw, source, page in fields:
        if label in prefixed_scores and re.match(r"^\d", raw):
            candidates.fields.append(
                ("instrument", prefixed_scores[label], source, page)
            )

    instrument = candidates.choose(
        _INSTRUMENT_FIELDS,
        lambda value: _INSTRUMENT_NAMES.get(_key(value)),
        "instrument",
    )
    if not instrument:
        return empty.model_copy(
            update={
                "ambiguous": candidates.ambiguous,
                "conflicts": sorted(candidates.conflicts),
            }
        )

    definition = get_assessment_instrument(instrument.value)
    if definition is None:
        return empty

    assessed_date = candidates.choose(
        _DATE_FIELDS,
        lambda value: (
            normalized[:10] if (normalized := _normalize_date(value)) else None
        ),
        "date",
    )
    time_fields = [pair for pair in fields if pair[0] in _TIME_FIELDS]
    for label, raw, source, page in fields:
        if (
            label in _DATE_FIELDS
            and (normalized := _normalize_date(raw))
            and "T" in normalized
        ):
            time_fields.append(
                ("assessmenttime", normalized.split("T", 1)[1], source, page)
            )
    time_candidates = _Candidates(time_fields)
    assessed_time = time_candidates.choose(_TIME_FIELDS, _normalize_time, "time")
    candidates.conflicts.update(time_candidates.conflicts)
    assessed_at = assessed_date
    if assessed_date and assessed_time:
        source: PdfCandidateSource = (
            "ocr"
            if "ocr" in (assessed_date.source, assessed_time.source)
            else "form_field"
            if assessed_date.source == assessed_time.source == "form_field"
            else "embedded_text"
        )
        assessed_at = _candidate(
            f"{assessed_date.value}T{assessed_time.value}",
            source,
            form_pages=sorted(set(assessed_date.form_pages + assessed_time.form_pages)),
            text_pages=sorted(set(assessed_date.text_pages + assessed_time.text_pages)),
            ocr_pages=sorted(set(assessed_date.ocr_pages + assessed_time.ocr_pages)),
        )

    version = candidates.choose(
        _VERSION_FIELDS,
        lambda value: _option(value, definition.version_options),
        "version",
    )
    score = None
    method = None
    results: list[AssessmentPreviewResult] = []

    if not definition.result_formats:
        labels = set(_SCORE_FIELDS)
        labels.update(
            label for label, canonical in _PREFIXED_SCORES.items() if canonical == definition.instrument
        )
        if definition.instrument == "DLA-20 Average":
            labels = _AVERAGE_FIELDS

        def scalar(value: str) -> str | None:
            numeric = _number(value, definition.max_score)
            return (
                str(numeric)
                if numeric is not None and definition.accepts_score(numeric)
                else None
            )

        score = candidates.choose(labels, scalar, "score")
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

            result = candidates.choose(labels, documented, "component")
            if result:
                results.append(
                    AssessmentPreviewResult(
                        component_key=component.component_key, candidate=result
                    )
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
                candidates.conflicts.add("total_mismatch")
    else:
        formats = definition.result_formats
        method_options = {fmt.scoring_method: fmt.scoring_method for fmt in formats}
        method_options.update({fmt.label: fmt.scoring_method for fmt in formats})
        method = candidates.choose(
            _METHOD_FIELDS,
            lambda value: next(
                (
                    code
                    for label, code in method_options.items()
                    if _key(label) == _key(value)
                ),
                None,
            ),
            "method",
        )
        # A unique catalog format is structural, not an inferred clinical result.
        if (
            len(formats) == 1
            and method is None
            and not candidates.ambiguous
            and not any(label in _METHOD_FIELDS for label, _, _, _ in fields)
        ):
            method = _candidate(
                formats[0].scoring_method, instrument.source, catalog_default=True
            )

        fmt = next(
            (fmt for fmt in formats if method and fmt.scoring_method == method.value),
            None,
        )
        if fmt:
            for component in fmt.components:
                labels = {
                    _key(component.component_key),
                    _key(component.label),
                    _key(component.label) + "score",
                }
                if component.component_key == "screening_result":
                    labels.add("screeningoutcome")
                if component.component_key == "documented_risk_level":
                    labels.update({"risklevel", "riskclassification"})

                def normalize_result(value: str, component=component) -> str | None:
                    if component.coded_values:
                        return _option(value, component.coded_values)
                    numeric = _number(value, component.max_score)
                    if numeric is not None and component.accepts_result(
                        {"numeric_value": numeric, "coded_value": None}
                    ):
                        return str(numeric)
                    return None

                result = candidates.choose(labels, normalize_result, "component")
                if result:
                    results.append(
                        AssessmentPreviewResult(
                            component_key=component.component_key, candidate=result
                        )
                    )

    response_calculation = calculate_responses(
        definition.instrument,
        extraction.form_fields,
        extraction.marked_responses,
        page_texts=extraction.page_texts,
        ocr_page_texts=extraction.ocr_page_texts,
    )
    response_status = response_calculation.status
    response_count = response_calculation.item_count
    calculated_score = None
    reported_score = None
    if (
        response_calculation.score is not None
        and not definition.result_formats
        and definition.accepts_score(response_calculation.score)
    ):
        calculated_score = AssessmentCandidate(
            value=str(float(response_calculation.score)),
            source=(
                "visual_mark" if response_calculation.mark_pages else
                "ocr" if response_calculation.ocr_pages else
                "form_field" if response_calculation.form_pages else "embedded_text"
            ),
            confidence="low",
            needs_review=True,
            calculated_from_responses=True,
            form_pages=list(response_calculation.form_pages),
            mark_pages=list(response_calculation.mark_pages),
            text_pages=list(response_calculation.text_pages),
            ocr_pages=list(response_calculation.ocr_pages),
        )
    elif (
        definition.optional_components
        and len(results) == len(definition.optional_components)
        and not candidates.ambiguous
    ):
        calculated_value = sum(float(result.candidate.value) for result in results)
        if definition.accepts_score(calculated_value):
            form_pages = sorted({page for result in results for page in result.candidate.form_pages})
            text_pages = sorted({page for result in results for page in result.candidate.text_pages})
            ocr_pages = sorted({page for result in results for page in result.candidate.ocr_pages})
            calculated_score = AssessmentCandidate(
                value=str(calculated_value),
                source="ocr" if ocr_pages else "form_field" if form_pages else "embedded_text",
                confidence="low",
                needs_review=True,
                calculated_from_responses=True,
                form_pages=form_pages,
                text_pages=text_pages,
                ocr_pages=ocr_pages,
            )
            response_status = "calculated"
            response_count = len(results)
    if calculated_score is not None:
        if score is not None and float(score.value) != float(calculated_score.value):
            reported_score = score
            score = None
            response_status = "mismatch"
        elif score is None:
            score = calculated_score

    if candidates.ambiguous:
        return empty.model_copy(
            update={"ambiguous": True, "conflicts": sorted(candidates.conflicts)}
        )

    return AssessmentPdfPreviewResponse(
        instrument=instrument,
        score=score,
        assessed_at=assessed_at,
        instrument_version=version,
        scoring_method=method,
        results=results,
        response_status=response_status,
        response_count=response_count,
        calculated_score=calculated_score,
        reported_score=reported_score,
        has_usable_text=extraction.has_usable_text,
        ocr_status=extraction.ocr_status,
    )
