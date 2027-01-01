from __future__ import annotations

import pytest

from authstatus_api.pdf_intake.assessment_preview import parse_assessment_pdf
from authstatus_api.pdf_intake.assessment_responses import calculate_responses
from authstatus_api.pdf_intake.extractor import PdfFormField, PdfMarkedResponse, PdfTextExtractionResult


def _field(name: str, value: str, page: int = 1, kind: str = "Btn") -> PdfFormField:
    return PdfFormField(name, value, kind, page, None)


def _preview(instrument: str, fields=(), marks=(), total: int | None = None):
    text = f"{instrument}\n"
    if total is not None:
        text += f"Total Score: {total}"
    return parse_assessment_pdf(
        PdfTextExtractionResult(1, (text,), text, True, fields, marked_responses=marks)
    )


@pytest.mark.parametrize(
    ("instrument", "count", "answer", "expected"),
    [
        ("PHQ-2", 2, "nearly every day", 6),
        ("GAD-2", 2, "several days", 2),
        ("ISI", 7, "4", 28),
        ("CAGE", 4, "Yes", 4),
        ("CAGE-AID", 4, "No", 0),
        ("PHQ-9", 9, "several days", 9),
        ("GAD-7", 7, "nearly every day", 21),
        ("PCL-5", 20, "quite a bit", 60),
        ("DAST-10", 10, "Yes", 9),
        ("PC-PTSD-5", 5, "No", 0),
        ("BDI-II", 21, "2", 42),
        ("AUDIT", 10, "4", 40),
        ("AUDIT-C", 3, "3", 9),
    ],
)
def test_calculates_complete_recognized_form_responses(instrument, count, answer, expected):
    fields = tuple(_field(f"question_{i:02}", answer, kind="Ch") for i in range(1, count + 1))
    result = _preview(instrument, fields)
    assert result.instrument is not None
    assert result.score is not None and float(result.score.value) == expected
    assert result.score.calculated_from_responses and result.score.needs_review
    assert result.score.confidence == "low" and result.score.form_pages == [1]
    assert result.response_status == "calculated" and result.response_count == count


def test_option_specific_radio_buttons_require_matching_value():
    fields = tuple(
        _field(f"T{option}-R{item}", "Moderately" if option == 3 else "Off")
        for item in range(1, 21)
        for option in range(1, 6)
    )
    result = _preview("PCL-5", fields)
    assert result.score is not None and result.score.value == "40.0"
    invalid = (*fields, _field("T4-R1", "Quite a bit"))
    assert _preview("PCL-5", invalid).response_status == "ambiguous"


def test_dast_reverse_scoring_and_zero_is_a_valid_response():
    fields = tuple(_field(f"q{i}", "Yes" if i == 3 else "No") for i in range(1, 11))
    result = _preview("DAST-10", fields)
    assert result.score is not None and result.score.value == "0.0"


def test_missing_response_does_not_invent_total_or_hide_instrument():
    fields = tuple(_field(f"item{i}", "0") for i in range(1, 9))
    result = _preview("PHQ-9", fields)
    assert result.instrument is not None and result.score is None
    assert result.response_status == "incomplete" and result.response_count == 8


def test_duplicate_question_across_pages_is_ambiguous():
    fields = tuple(_field(f"q{i}", "1") for i in range(1, 10))
    assert calculate_responses("PHQ-9", (*fields, _field("q1", "1", 2))).status == "ambiguous"


def test_audit_last_two_items_reject_unsupported_scores():
    fields = tuple(_field(f"q{i}", "1") for i in range(1, 11))
    assert calculate_responses("AUDIT", fields).status == "ambiguous"


def test_reported_total_mismatch_preserves_instrument_but_requires_manual_score():
    fields = tuple(_field(f"q{i}", "1") for i in range(1, 10))
    result = _preview("PHQ-9", fields, total=10)
    assert result.instrument is not None and result.score is None
    assert result.response_status == "mismatch"
    assert result.reported_score is not None and result.reported_score.value == "10.0"
    assert result.calculated_score is not None and result.calculated_score.value == "9.0"


def test_matching_reported_score_retains_original_source():
    fields = tuple(_field(f"q{i}", "1") for i in range(1, 10))
    result = _preview("PHQ-9", fields, total=9)
    assert result.score is not None and result.score.source == "embedded_text"
    assert result.calculated_score is not None and result.calculated_score.source == "form_field"


def test_visual_response_provenance_and_double_mark():
    marks = tuple(PdfMarkedResponse(i, "yes", 1) for i in range(1, 11))
    result = _preview("DAST-10", marks=marks)
    assert result.score is not None and result.score.source == "visual_mark"
    assert result.score.value == "9.0" and result.score.mark_pages == [1]
    ambiguous = (*marks[:-1], PdfMarkedResponse(10, None, 1, True))
    invalid = _preview("DAST-10", marks=ambiguous)
    assert invalid.instrument is not None and invalid.score is None
    assert invalid.response_status == "ambiguous"


def test_do_not_merge_partial_form_and_mark_responses():
    fields = tuple(_field(f"q{i}", "1") for i in range(1, 5))
    marks = tuple(PdfMarkedResponse(i, "1", 1) for i in range(5, 10))
    assert calculate_responses("PHQ-9", fields, marks).status == "incomplete"


@pytest.mark.parametrize(
    "title",
    [
        "Patient Health Questionnaire-9",
        "Patient Health\nQuestionnaire\n(PHQ-9)",
    ],
)
def test_recognizes_varied_heading_and_score_label(title):
    text = title + "\nTotal PHQ-9 Score (0-27): 18"
    result = parse_assessment_pdf(PdfTextExtractionResult(1, (text,), text, True, ()))
    assert result.instrument is not None and result.instrument.value == "PHQ-9"
    # Explicit range is preserved for validation.
    assert result.score is not None and result.score.value == "18.0"


def test_wrong_printed_scale_maximum_is_not_accepted():
    text = "PHQ-9\nTotal Score (0-30): 18"
    result = parse_assessment_pdf(PdfTextExtractionResult(1, (text,), text, True, ()))
    assert result.instrument is not None and result.score is None


def test_readable_labeled_text_responses_preserve_native_provenance():
    text = "PHQ-9\n" + "\n".join(f"Question {i}: Several days" for i in range(1, 10))
    result = parse_assessment_pdf(PdfTextExtractionResult(1, (text,), text, True, ()))
    assert result.score is not None and result.score.value == "9.0"
    assert result.score.source == "embedded_text" and result.score.text_pages == [1]


def test_labeled_ocr_responses_require_review():
    text = "DAST-10\n" + "\n".join(f"Item {i}: No" for i in range(1, 11))
    result = parse_assessment_pdf(
        PdfTextExtractionResult(1, ("",), "", False, (), ((1, text),), "completed")
    )
    assert result.score is not None and result.score.value == "1.0"
    assert result.score.source == "ocr" and result.score.ocr_pages == [1]
    assert result.score.needs_review


def test_audit_semantic_responses_use_item_specific_values():
    fields = (
        _field("q1", "monthly or less"),
        _field("q2", "3 or 4"),
        *(_field(f"q{i}", "weekly") for i in range(3, 9)),
        _field("q9", "yes but not in the last year"),
        _field("q10", "no"),
    )
    result = _preview("AUDIT", fields)
    assert result.score is not None and result.score.value == "22.0"


def test_pc_ptsd_explicit_negative_exposure_is_scored_without_missing_item_guess():
    result = _preview("PC-PTSD-5", (_field("trauma_exposure", "No", kind="Ch"),))
    assert result.score is not None and result.score.value == "0.0"
    conflict = _preview("PC-PTSD-5", (_field("trauma_exposure", "No"), _field("q1", "Yes")))
    assert conflict.instrument is not None and conflict.score is None
    assert conflict.response_status == "ambiguous"



@pytest.mark.parametrize("instrument", ["CAGE", "CAGE-AID"])
def test_binary_marked_responses_do_not_reverse_scoring(instrument):
    marks = tuple(PdfMarkedResponse(i, "yes" if i in {1, 3} else "no", 1) for i in range(1, 5))
    result = _preview(instrument, marks=marks)
    assert result.instrument is not None and result.instrument.value == instrument
    assert result.score is not None and result.score.value == "2.0"
    assert _preview(instrument, marks=marks[:-1]).score is None
