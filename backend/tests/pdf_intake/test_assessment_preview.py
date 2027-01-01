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
    assert result.instrument is not None
    assert result.instrument.value == "PHQ-9"
    assert result.score is not None
    assert result.score.value == "15.0"
    assert result.assessed_at is not None
    assert result.assessed_at.value == "2026-12-01T08:30"
    assert result.instrument.needs_review
    assert result.score.needs_review
    assert result.assessed_at.needs_review
    assert "Synthetic Patient" not in result.model_dump_json()
    assert "1990" not in result.model_dump_json()


@pytest.mark.parametrize(
    ("instrument", "score"),
    [
        ("COWS", "21"),
        ("CIWA-Ar", "33"),
        ("CIWA-B", "40"),
        ("PCL-5", "75"),
        ("PHQ9", "0"),
    ],
)
def test_explicit_instrument_prefixed_score(instrument, score):
    result = preview(f"{instrument} Total Score: {score}")
    assert result.instrument is not None
    assert result.score is not None
    assert float(result.score.value) == float(score)
    assert result.assessed_at is None


def test_date_only_and_timestamp_with_offset():
    date_only = preview("GAD-7\nAssessment Date: 12/01/2026")
    assert date_only.assessed_at is not None
    assert date_only.assessed_at.value == "2026-12-01"
    timestamp = preview("GAD-7\nAssessed at: 2026-12-01T09:30:15-08:00")
    assert timestamp.assessed_at is not None
    assert timestamp.assessed_at.value == "2026-12-01T09:30:15-08:00"


def test_date_fields_are_not_confused_with_other_dates():
    result = preview(
        "PHQ-9\nDOB: 01/01/1990\nAdmission Date: 11/01/2026\nPrint Date: 12/01/2026"
    )
    assert result.assessed_at is None


def test_explicit_form_fields_include_zero_and_require_review():
    fields = (
        PdfFormField("Instrument", "PHQ9", "Tx", 1, None),
        PdfFormField("TotalScore", "0", "Tx", 1, None),
        PdfFormField("AssessmentDate", "2026-12-01", "Tx", 1, None),
    )
    result = preview("", fields=fields)
    assert result.instrument is not None
    assert result.instrument.value == "PHQ-9"
    assert result.score is not None
    assert result.score.value == "0.0"
    assert result.score.source == "form_field"
    assert result.score.needs_review


@pytest.mark.parametrize(
    "raw",
    ["28", "15/30", "15 to 16", "negative", "NaN", "15.5"],
)
def test_rejects_unsupported_scores(raw):
    result = preview(f"PHQ-9\nTotal Score: {raw}")
    assert result.instrument is not None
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
    assert result.scoring_method is not None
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
    assert result.instrument_version is not None
    assert result.instrument_version.value == "Screener"
    assert result.results[0].candidate.value == "moderate"


def test_mdq_screening_result_and_dla_average():
    mdq = preview("MDQ\nVersion: Standard\nScreening Result: negative")
    assert mdq.results[0].candidate.value == "negative"
    assert mdq.scoring_method is not None
    assert mdq.scoring_method.catalog_default
    assert mdq.scoring_method.text_pages == []
    assert preview("DLA-20\nTotal Score: 5").score is None
    average = preview("DLA-20\nAverage Score: 4.5")
    assert average.score is not None
    assert average.score.value == "4.5"


def test_unknown_or_unreadable_pdf_has_no_candidates():
    result = preview("Clinical narrative\nScore: 15\nAssessment Date: 2026-12-01")
    assert result.instrument is None
    assert result.score is None
    assert result.assessed_at is None
    assert not preview("").has_usable_text


@pytest.mark.parametrize(
    ("text", "total", "key", "score"),
    [
        ("COWS\nTotal Score: 21\nResting Pulse Rate Score: 2", 21, "pulse", 2),
        ("CIWA-Ar\nTotal Score: 23\nTactile Disturbances: 3", 23, "tactile", 3),
        ("CIWA-B\nTotal Score: 40\nItem 1 Score: 2", 40, "item_01", 2),
    ],
)
def test_withdrawal_details_are_extracted_alongside_documented_total(
    text, total, key, score
):
    result = preview(text)
    assert result.score is not None
    assert float(result.score.value) == total
    assert len(result.results) == 1
    assert result.results[0].component_key == key
    assert float(result.results[0].candidate.value) == score
    assert result.results[0].candidate.needs_review


def test_withdrawal_raw_pulse_is_not_a_score():
    result = preview("COWS\nTotal Score: 21\nResting Pulse Rate: 100")
    assert result.score is not None
    assert result.score.value == "21.0"
    assert result.results == []


def test_withdrawal_invalid_component_is_left_blank():
    result = preview("COWS\nTotal Score: 21\nPulse Score: 3")
    assert result.score is not None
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
    assert result.instrument is not None
    assert result.instrument.value == "DAST-10"
    assert result.score is not None
    assert result.score.value == "6.0"
    assert result.assessed_at is not None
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
    assert result.score is not None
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
    assert result.instrument is not None
    assert result.instrument.value == "BDI (edition unspecified)"
    assert result.score is not None
    assert result.score.value == "27.0"
    assert result.score.needs_review
    assert result.assessed_at is None


def test_explicit_beck_second_edition_heading_remains_distinct():
    result = preview(
        "Beck Depression Inventory II\nTotal Score: 27\nAssessment Date: 12/02/2026"
    )
    assert result.instrument is not None
    assert result.instrument.value == "BDI-II"
    assert result.score is not None
    assert result.score.value == "27.0"
    assert result.assessed_at is not None
    assert result.assessed_at.value == "2026-12-02"


def test_unspecified_beck_edition_never_infers_total_from_item_fields():
    result = preview(
        "Beck's Depression Inventory",
        fields=(PdfFormField("Text8", "3", "Tx", 1, None),),
    )
    assert result.instrument is not None
    assert result.instrument.value == "BDI (edition unspecified)"
    assert result.score is None


def test_score_rows_keep_pages_and_never_use_raw_pulse():
    result = preview("COWS\nResting Pulse Rate 98", "Total Score 12\nPulse Score 2")
    assert result.instrument is not None
    assert result.instrument.text_pages == [1]
    assert result.score is not None
    assert result.score.value == "12.0"
    assert result.score.text_pages == [2]
    assert [(item.component_key, item.candidate.value) for item in result.results] == [
        ("pulse", "2.0")
    ]
    assert result.results[0].candidate.text_pages == [2]


def test_mixed_timestamp_and_matching_zero_scores_retain_both_sources():
    result = preview(
        "PHQ-9\nScore 0",
        "Assessment Time: 10:15",
        fields=(
            PdfFormField("Score", "0", "Tx", 1, None),
            PdfFormField("Assessment Date", "2025-04-12", "Tx", 1, None),
        ),
    )
    assert result.assessed_at is not None
    assert result.assessed_at.value == "2025-04-12T10:15"
    assert result.assessed_at.form_pages == [1]
    assert result.assessed_at.text_pages == [2]
    assert result.score is not None
    assert result.score.form_pages == result.score.text_pages == [1]


def test_conflict_codes_exclude_private_values_and_withhold_candidates():
    result = preview(
        "PHQ-9\nScore 0\nAssessment Date: 2025-04-01",
        "Score 8\nAssessment Date: 2025-04-02",
    )
    assert result.ambiguous and result.conflicts == ["date", "score"]
    assert result.instrument is result.score is result.assessed_at is None
    assert "2025" not in result.model_dump_json()
    assert preview("CIWA-Ar\nTotal Score 2\nTremor Score 3").conflicts == [
        "total_mismatch"
    ]


@pytest.mark.parametrize(
    "row", ["Score - 2", "Total Score 2 to 4", "Score 3/28", "Score 1 2"]
)
def test_unlabeled_or_malformed_numeric_cells_do_not_supply_scores(row):
    assert preview(f"PHQ-9\n{row}").score is None


def test_phq9_fillable_total_before_impairment_question():
    result = preview(
        "Patient Health Questionnaire (PHQ-9)\nTOTAL:\nNot difficult\nat all",
        fields=(PdfFormField("TOTAL", "12", "Tx", 1, None),),
    )
    assert result.instrument is not None
    assert result.instrument.value == "PHQ-9"
    assert result.score is not None
    assert result.score.value == "12.0"
    assert result.score.source == "form_field"
    assert result.score.needs_review
    assert result.assessed_at is None
    assert not result.ambiguous


def test_phq9_fillable_total_conflicting_with_printed_total():
    result = preview(
        "Patient Health Questionnaire (PHQ-9)\nTOTAL:\n11",
        fields=(PdfFormField("TOTAL", "12", "Tx", 1, None),),
    )
    assert result.ambiguous
    assert "score" in result.conflicts
    assert result.score is None


@pytest.mark.parametrize(
    ("instrument", "title"),
    [
        ("AUDIT", "Alcohol Use Disorders Identification Test (AUDIT)"),
        ("AUDIT-C", "Alcohol Use Disorders Identification Test Consumption (AUDIT-C)"),
        ("BDI (edition unspecified)", "Beck Depression Inventory (BDI)"),
        ("BDI-II", "Beck Depression Inventory II (BDI-II)"),
        (
            "CIWA-Ar",
            "Clinical Institute Withdrawal Assessment for Alcohol, Revised (CIWA-Ar)",
        ),
        (
            "CIWA-B",
            "Clinical Institute Withdrawal Assessment for Benzodiazepines (CIWA-B)",
        ),
        ("COWS", "Clinical Opiate Withdrawal Scale (COWS)"),
        ("C-SSRS", "Columbia Suicide Severity Rating Scale (C-SSRS)"),
        ("DASS-21", "Depression Anxiety Stress Scales (DASS-21)"),
        ("DAST-10", "Drug Abuse Screening Test (DAST-10)"),
        ("DLA-20 Average", "Daily Living Activities (DLA-20)"),
        ("GAD-7", "Generalized Anxiety Disorder (GAD-7)"),
        ("MDQ", "Mood Disorder Questionnaire (MDQ)"),
        ("MoCA Standard", "Montreal Cognitive Assessment (MoCA Standard)"),
        ("PC-PTSD-5", "Primary Care PTSD Screen for DSM-5 (PC-PTSD-5)"),
        ("PCL-5", "PTSD Checklist for DSM-5 (PCL-5)"),
        ("PHQ-9", "Patient Health Questionnaire (PHQ-9)"),
    ],
)
@pytest.mark.parametrize("wrapped", [False, True])
def test_pdf_titles_with_filled_fields_and_adjacent_labels(instrument, title, wrapped):
    if wrapped:
        title = title.replace(" ", "\n", 1)
    label, value = {
        "DLA-20 Average": ("Average Score", "4.5"),
        "C-SSRS": ("Risk Level", "moderate"),
        "MDQ": ("Screening Result", "negative"),
        "DASS-21": ("Depression", "3"),
    }.get(instrument, ("Total Score", "3"))
    details = {
        "C-SSRS": "Version: Screener",
        "MDQ": "Version: Standard",
        "DASS-21": "Scoring Method: Raw subscale scores\nAnxiety: 2\nStress: 1",
    }.get(instrument, "")
    result = preview(
        f"{title}\n{label}:\nAssessment Date: 2026-01-02\n{details}",
        fields=(PdfFormField(label, value, "Tx", 1, None),),
    )
    assert not result.ambiguous
    assert result.instrument is not None and result.instrument.value == instrument
    assert result.assessed_at is not None and result.assessed_at.value == "2026-01-02"
    if instrument in {"C-SSRS", "MDQ", "DASS-21"}:
        assert result.score is None
        candidate = next(
            item.candidate
            for item in result.results
            if item.candidate.source == "form_field"
        )
    else:
        assert result.score is not None
        candidate = result.score
    assert candidate.source == "form_field" and candidate.needs_review
    assert candidate.value == ("3.0" if value == "3" else value)


@pytest.mark.parametrize("printed", ["7", "7/21", "unknown", "3 or 7"])
def test_filled_total_preserves_competing_values(printed):
    result = preview(
        f"GAD-7\nTotal Score:\n{printed}",
        fields=(PdfFormField("Total Score", "3", "Tx", 1, None),),
    )
    assert result.ambiguous and "score" in result.conflicts
    assert result.score is None


def test_full_title_prefixed_score_requires_exact_match():
    title = "Generalized Anxiety Disorder (GAD-7)"
    result = preview(f"{title} Total Score: 0")
    assert result.score is not None and result.score.value == "0.0"
    assert preview(f"Prior history of {title}\nTotal Score: 4").instrument is None


def test_ocr_only_assessment_preserves_page_provenance():
    result = parse_assessment_pdf(
        PdfTextExtractionResult(
            2, ("", ""), "", False, (),
            ((2, "PHQ-9\nTotal Score: 17\nAssessment Date: 2026-12-01"),),
            "completed",
        )
    )
    assert result.instrument is not None
    assert result.score is not None
    assert result.assessed_at is not None
    assert result.score.value == "17.0"
    assert result.score.ocr_pages == [2]
    assert result.score.source == "ocr"
    assert result.score.confidence == "low"
    assert result.score.needs_review
    assert result.ocr_status == "completed"


def test_assessment_ocr_agrees_with_native_and_preserves_primary_source():
    text = "PHQ-9\nTotal Score: 17"
    result = parse_assessment_pdf(
        PdfTextExtractionResult(1, (text,), text, True, (), ((1, text),), "completed")
    )
    assert result.score is not None
    assert result.score.source == "embedded_text"
    assert result.score.text_pages == [1]
    assert result.score.ocr_pages == [1]


def test_assessment_ocr_conflict_with_form_field_withholds_suggestions():
    fields = (
        PdfFormField("Instrument", "PHQ-9", "Tx", 1, None),
        PdfFormField("TotalScore", "17", "Tx", 1, None),
    )
    result = parse_assessment_pdf(
        PdfTextExtractionResult(
            1, ("",), "", False, fields, ((1, "PHQ-9\nTotal Score: 16"),), "completed"
        )
    )
    assert result.ambiguous
    assert result.conflicts == ["score"]
    assert result.score is None
    assert result.instrument is None


def test_assessment_combined_date_and_ocr_time_remains_low_confidence():
    text = "PHQ-9\nAssessment Date: 2026-12-01"
    result = parse_assessment_pdf(
        PdfTextExtractionResult(1, (text,), text, True, (), ((1, "Assessment Time: 08:00"),), "completed")
    )
    assert result.assessed_at is not None
    assert result.assessed_at.source == "ocr"
    assert result.assessed_at.value == "2026-12-01T08:00"
    assert result.assessed_at.text_pages == [1]
    assert result.assessed_at.ocr_pages == [1]


@pytest.mark.parametrize(("line", "expected"), [("TOTAL 17", "17.0"), ("TOTAL - 2", None)])
def test_ocr_total_requires_an_explicit_unsigned_value(line, expected):
    result = parse_assessment_pdf(
        PdfTextExtractionResult(1, ("",), "", False, (), ((1, f"PHQ-9\n{line}"),), "completed")
    )
    if expected is None:
        assert result.score is None
    else:
        assert result.score is not None
        assert result.score.value == expected


@pytest.mark.parametrize(
    ("title", "instrument"),
    [
        ("Patient Health Questionnaire\n(PHQ-9)", "PHQ-9"),
        ("Clinical Institute Withdrawal Assessment\nOF ALCOHOL SCALE, REVISED (CIWA-Ar)", "CIWA-Ar"),
        ("PTSD Checklist for DSM-5\n(PCL-5)", "PCL-5"),
    ],
)
def test_wrapped_assessment_title(title, instrument):
    result = preview(title)
    assert result.instrument is not None
    assert result.instrument.value == instrument
    assert result.instrument.text_pages == [1]


_CIWA_AR_WRAPPED_TITLE = (
    "CLINICAL INSTITUTE WITHDRAWAL ASSESSMENT\n"
    "OF ALCOHOL SCALE, REVISED (CIWA-Ar)"
)


def test_ciwa_ar_choice_fields_and_printed_score_prompts():
    scores = {
        "nausea_vomiting": "1",
        "tremor": "2",
        "paroxysmal_sweats": "3",
        "anxiety": "4",
        "agitation": "5",
        "tactile_disturbances": "6",
        "auditory_disturbances": "7",
        "visual_disturbances": "0",
        "headache": "2",
        "orientation": "1",
    }
    fields = (
        *(PdfFormField(f"score_{key}", value, "Ch", 1, None) for key, value in scores.items()),
        PdfFormField("total_score", "31", "Tx", 1, None),
        PdfFormField("date", "2026-01-02", "Tx", 1, None),
        PdfFormField("time", "08:30", "Tx", 1, None),
    )
    result = preview(
        _CIWA_AR_WRAPPED_TITLE + "\nAssessment Time: ~2 minutes\nTREMOR\nScore (0-7):"
        "\nTotal CIWA-Ar Score:\n/ 67 max",
        fields=fields,
    )
    assert result.instrument is not None and result.instrument.value == "CIWA-Ar"
    assert result.score is not None and result.score.value == "31.0"
    assert result.assessed_at is not None and result.assessed_at.value == "2026-01-02T08:30"
    assert len(result.results) == 10
    assert sum(float(item.candidate.value) for item in result.results) == 31
    assert all(item.candidate.source == "form_field" for item in result.results)
    assert all(item.candidate.needs_review for item in result.results)
    assert not result.ambiguous


def test_ciwa_ar_choice_fields_preserve_conflicting_printed_values():
    result = preview(
        _CIWA_AR_WRAPPED_TITLE + "\nTremor Score: 2",
        fields=(PdfFormField("score_tremor", "3", "Ch", 1, None),),
    )
    assert result.ambiguous and result.conflicts == ["component"]
    assert not result.results


def test_ciwa_ar_choice_fields_require_matching_heading_on_same_page():
    result = preview(
        "CIWA-Ar",
        "Clinical narrative",
        fields=(PdfFormField("score_tremor", "3", "Ch", 2, None),),
    )
    assert result.instrument is not None
    assert not result.results


def test_ciwa_ar_choice_fields_do_not_identify_unknown_documents():
    result = preview(
        "Clinical narrative",
        fields=(
            PdfFormField("score_tremor", "3", "Ch", 1, None),
            PdfFormField("total_score", "3", "Tx", 1, None),
        ),
    )
    assert result.instrument is None
    assert result.score is None


@pytest.mark.parametrize("score", [0, 17, 44, 67])
@pytest.mark.parametrize(
    "prompt",
    [
        "/ 67 max",
        "/ 67 max Rater's Initials: Scoring Guide: Reference ranges",
        "/67 maximum Scoring Guide: Reference ranges",
    ],
)
def test_ciwa_ar_maximum_caption_is_not_a_competing_score(score, prompt):
    result = preview(
        f"{_CIWA_AR_WRAPPED_TITLE}\nTotal CIWA-Ar Score:\n{prompt}",
        fields=(PdfFormField("total_score", str(score), "Tx", 1, None),),
    )
    assert result.instrument is not None
    assert result.instrument.value == "CIWA-Ar"
    assert result.score is not None and result.score.value == str(float(score))
    assert not result.ambiguous


@pytest.mark.parametrize(
    "printed",
    [
        "Total CIWA-Ar Score: 25/67",
        "Total CIWA-Ar Score: / 67 max Total Score: 25",
        "Total CIWA-Ar Score: / 67 max Rater's Initials: Total Score: 25",
    ],
)
def test_score_prompt_does_not_hide_competing_printed_totals(printed):
    result = preview(
        f"{_CIWA_AR_WRAPPED_TITLE}\n{printed}",
        fields=(PdfFormField("total_score", "30", "Tx", 1, None),),
    )
    assert result.ambiguous and result.conflicts == ["score"]
    assert result.score is None



@pytest.mark.parametrize(("heading", "canonical", "total"), [
    ("Patient Health Questionnaire (2-item)", "PHQ-2", 4),
    ("Generalized Anxiety Disorder (2-item)", "GAD-2", 5),
    ("Insomnia Severity Index (ISI)", "ISI", 22),
    ("CAGE Questionnaire", "CAGE", 3),
    ("CAGE Adapted to Include Drugs (CAGE-AID)", "CAGE-AID", 1),
])
def test_expanded_instrument_title_and_total(heading, canonical, total):
    result = preview(f"{heading}\nTotal Score: {total}")
    assert result.instrument is not None and result.instrument.value == canonical
    assert result.score is not None and float(result.score.value) == total
