from __future__ import annotations

import pytest

from authstatus_api.pdf_intake.assessment_preview import parse_assessment_pdf
from authstatus_api.pdf_intake.extractor import PdfFormField, PdfTextExtractionResult


def preview(*pages: str, fields: tuple[PdfFormField, ...] = ()):
    text = "\n".join(pages)
    return parse_assessment_pdf(
        PdfTextExtractionResult(len(pages), pages, text, bool(text), fields)
    )


def test_scalar_with_explicit_assessment_timestamp():
    result = preview(
        "PHQ-9\nAssessment Date: 12/01/2026\nAssessment Time: 8:30 AM\n"
        "Total Score: 15/27\nPatient: Synthetic Patient\nDOB: 01/01/1990"
    )
    assert result.instrument.value == "PHQ-9"
    assert result.score.value == "15.0"
    assert result.assessed_at.value == "2026-12-01T08:30"
    assert result.instrument.needs_review
    assert result.score.needs_review
    assert result.assessed_at.needs_review
    assert "Synthetic Patient" not in result.model_dump_json()
    assert "1990" not in result.model_dump_json()


@pytest.mark.parametrize(
    ("instrument", "score"),
    [("COWS", "21"), ("CIWA-Ar", "33"), ("CIWA-B", "40"), ("PCL-5", "75"), ("PHQ9", "0")],
)
def test_explicit_instrument_prefixed_score(instrument, score):
    result = preview(f"{instrument} Total Score: {score}")
    assert result.instrument is not None
    assert float(result.score.value) == float(score)
    assert result.assessed_at is None


def test_date_only_and_timestamp_with_offset():
    date_only = preview("GAD-7\nAssessment Date: 12/01/2026")
    assert date_only.assessed_at.value == "2026-12-01"
    timestamp = preview("GAD-7\nAssessed at: 2026-12-01T09:30:15-08:00")
    assert timestamp.assessed_at.value == "2026-12-01T09:30:15-08:00"


def test_date_fields_are_not_confused_with_other_dates():
    result = preview("PHQ-9\nDOB: 01/01/1990\nAdmission Date: 11/01/2026\nPrint Date: 12/01/2026")
    assert result.assessed_at is None


def test_explicit_form_fields_include_zero_and_require_review():
    fields = (
        PdfFormField("Instrument", "PHQ9", "Tx", 1, None),
        PdfFormField("TotalScore", "0", "Tx", 1, None),
        PdfFormField("AssessmentDate", "2026-12-01", "Tx", 1, None),
    )
    result = preview("", fields=fields)
    assert result.instrument.value == "PHQ-9"
    assert result.score.value == "0.0"
    assert result.score.source == "form_field"
    assert result.score.needs_review


@pytest.mark.parametrize(
    "raw",
    ["28", "15/30", "15 to 16", "negative", "NaN", "15.5"],
)
def test_rejects_unsupported_scores(raw):
    result = preview(f"PHQ-9\nTotal Score: {raw}")
    assert result.instrument.value == "PHQ-9"
    assert result.score is None


@pytest.mark.parametrize(
    "text",
    [
        "PHQ-9\nGAD-7\nTotal Score: 10",
        "PHQ-9\nTotal Score: 10\nTotal Score: 11",
        "PHQ-9\nAssessment Date: 2026-12-01\nAssessment Date: 2026-12-02",
        "COWS\nAssessment Time: 08:00\nAssessment Time: 09:00",
    ],
)
def test_conflicting_records_are_not_combined(text):
    result = preview(text)
    assert result.ambiguous
    assert result.instrument is None
    assert result.score is None
    assert result.assessed_at is None
    assert result.results == []


def test_conflicting_form_field_and_text_are_not_combined():
    result = preview(
        "PHQ-9\nTotal Score: 15",
        fields=(PdfFormField("TotalScore", "10", "Tx", 1, None),),
    )
    assert result.ambiguous
    assert result.score is None


def test_dass_requires_explicit_scoring_method():
    text = "DASS-21\nDepression: 10\nAnxiety: 5\nStress: 15"
    assert preview(text).results == []
    result = preview(text + "\nScoring Method: Raw subscale scores")
    assert result.scoring_method.value == "raw_subscale"
    assert {item.component_key: item.candidate.value for item in result.results} == {
        "depression": "10.0",
        "anxiety": "5.0",
        "stress": "15.0",
    }


def test_documented_risk_is_not_inferred():
    result = preview("C-SSRS\nVersion: Screener\nTotal Score: 5")
    assert result.score is None
    assert result.results == []
    result = preview("C-SSRS\nVersion: Screener\nRisk Level: moderate")
    assert result.instrument_version.value == "Screener"
    assert result.results[0].candidate.value == "moderate"


def test_mdq_screening_result_and_dla_average():
    mdq = preview("MDQ\nVersion: Standard\nScreening Result: negative")
    assert mdq.results[0].candidate.value == "negative"
    assert preview("DLA-20\nTotal Score: 5").score is None
    assert preview("DLA-20\nAverage Score: 4.5").score.value == "4.5"


def test_unknown_or_unreadable_pdf_has_no_candidates():
    result = preview("Clinical narrative\nScore: 15\nAssessment Date: 2026-12-01")
    assert result.instrument is None
    assert result.score is None
    assert result.assessed_at is None
    assert not preview("").has_usable_text


@pytest.mark.parametrize(("text", "total", "key", "score"), [
    ("COWS\nTotal Score: 21\nResting Pulse Rate Score: 2", 21, "pulse", 2),
    ("CIWA-Ar\nTotal Score: 23\nTactile Disturbances: 3", 23, "tactile", 3),
    ("CIWA-B\nTotal Score: 40\nItem 1 Score: 2", 40, "item_01", 2),
])
def test_withdrawal_details_are_extracted_alongside_documented_total(text, total, key, score):
    result = preview(text)
    assert float(result.score.value) == total
    assert len(result.results) == 1
    assert result.results[0].component_key == key
    assert float(result.results[0].candidate.value) == score
    assert result.results[0].candidate.needs_review


def test_withdrawal_raw_pulse_is_not_a_score():
    result = preview("COWS\nTotal Score: 21\nResting Pulse Rate: 100")
    assert result.score.value == "21.0"
    assert result.results == []


def test_withdrawal_invalid_component_is_left_blank():
    result = preview("COWS\nTotal Score: 21\nPulse Score: 3")
    assert result.score.value == "21.0"
    assert result.results == []


def test_withdrawal_component_conflict_is_not_combined():
    result = preview("CIWA-Ar\nTotal Score: 2\nTremor: 3")
    assert result.ambiguous
    assert result.score is None
    assert result.results == []


def test_withdrawal_total_is_never_inferred_from_components():
    result = preview("CIWA-B\nItem 1 Score: 2")
    assert result.score is None
    assert result.results[0].component_key == "item_01"


def test_dast_questionnaire_reads_named_form_score_and_date():
    result = preview(
        "Date: __________________ DAST Score: _________________\n"
        "DRUG USE QUESTIONNAIRE (DAST-10)",
        fields=(
            PdfFormField("Date", "12/02/2026", "Tx", 1, None),
            PdfFormField("DAST Score", "6", "Tx", 1, None),
            PdfFormField("NAME", "Synthetic Patient", "Tx", 1, None),
        ),
    )
    assert result.instrument.value == "DAST-10"
    assert result.score.value == "6.0"
    assert result.assessed_at.value == "2026-12-02"
    assert result.score.source == result.assessed_at.source == "form_field"
    assert result.score.needs_review and result.assessed_at.needs_review
    assert "Synthetic Patient" not in result.model_dump_json()


def test_generic_date_and_dast_score_do_not_identify_an_unknown_instrument():
    result = preview(
        "Clinical narrative",
        fields=(
            PdfFormField("Date", "12/02/2026", "Tx", 1, None),
            PdfFormField("DAST Score", "6", "Tx", 1, None),
        ),
    )
    assert result.instrument is None
    assert result.score is None
    assert result.assessed_at is None


def test_dast_date_on_different_page_is_not_an_assessment_date():
    result = preview(
        "DRUG USE QUESTIONNAIRE (DAST-10)",
        "Additional clinical information",
        fields=(
            PdfFormField("DAST Score", "6", "Tx", 1, None),
            PdfFormField("Date", "12/02/2026", "Tx", 2, None),
        ),
    )
    assert result.score.value == "6.0"
    assert result.assessed_at is None


def test_dast_conflicting_form_and_text_scores_require_manual_entry():
    result = preview(
        "DRUG USE QUESTIONNAIRE (DAST-10)\nTotal Score: 5",
        fields=(PdfFormField("DAST Score", "6", "Tx", 1, None),),
    )
    assert result.ambiguous
    assert result.instrument is None
    assert result.score is None


def test_beck_inventory_without_edition_reads_documented_form_total_only():
    result = preview(
        "Beck's Depression Inventory",
        "Total Score_________Levels of Depression",
        fields=(
            PdfFormField("Text8", "3", "Tx", 1, None),
            PdfFormField("Total Score", "27", "Tx", 2, None),
        ),
    )
    assert result.instrument.value == "BDI (edition unspecified)"
    assert result.score.value == "27.0"
    assert result.score.needs_review
    assert result.assessed_at is None


def test_explicit_beck_second_edition_heading_remains_distinct():
    result = preview("Beck Depression Inventory II\nTotal Score: 27\nAssessment Date: 12/02/2026")
    assert result.instrument.value == "BDI-II"
    assert result.score.value == "27.0"
    assert result.assessed_at.value == "2026-12-02"


def test_unspecified_beck_edition_never_infers_total_from_item_fields():
    result = preview(
        "Beck's Depression Inventory",
        fields=(PdfFormField("Text8", "3", "Tx", 1, None),),
    )
    assert result.instrument.value == "BDI (edition unspecified)"
    assert result.score is None
