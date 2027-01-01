from __future__ import annotations

import pytest

from authstatus_api.authorizations.assessment_instruments import (
    ASSESSMENT_INSTRUMENTS,
    get_assessment_instrument,
)


def test_assessment_instrument_names_are_unique():
    names = [instrument.instrument.casefold() for instrument in ASSESSMENT_INSTRUMENTS]

    assert len(names) == len(set(names))


@pytest.mark.parametrize(
    ("name", "canonical_name"),
    [
        ("audit", "AUDIT"),
        (" AUDIT-C ", "AUDIT-C"),
        ("bdi-ii", "BDI-II"),
        ("BDI2", "BDI-II"),
        ("Beck Depression Inventory II", "BDI-II"),
        ("Beck's Depression Inventory", "BDI (edition unspecified)"),
        ("Drug Use Questionnaire (DAST-10)", "DAST-10"),
        ("moca standard", "MoCA Standard"),
        ("PHQ9", "PHQ-9"),
        ("PHQ2", "PHQ-2"),
        ("Generalized Anxiety Disorder 2-item", "GAD-2"),
        ("Insomnia Severity Index", "ISI"),
        ("CAGE AID", "CAGE-AID"),
        ("PHQ 9", "PHQ-9"),
        ("GAD7", "GAD-7"),
        ("DASS21", "DASS-21"),
        ("SSRS", "C-SSRS"),
        ("CSSRS", "C-SSRS"),
        ("C SSRS", "C-SSRS"),
        ("CIWA AR", "CIWA-Ar"),
        ("CIWAB", "CIWA-B"),
        ("PCL5", "PCL-5"),
        ("PCPTSD5", "PC-PTSD-5"),
    ],
)
def test_get_assessment_instrument_normalizes_name(name, canonical_name):
    instrument = get_assessment_instrument(name)

    assert instrument is not None
    assert instrument.instrument == canonical_name


def test_all_catalog_aliases_resolve_to_their_own_instrument():
    for instrument in ASSESSMENT_INSTRUMENTS:
        for name in (instrument.instrument, *instrument.aliases):
            assert get_assessment_instrument(name) == instrument


def test_get_unknown_assessment_instrument():
    assert get_assessment_instrument("Custom Assessment") is None


@pytest.mark.parametrize(
    ("name", "maximum"),
    [
        ("PHQ-2", 6),
        ("GAD-2", 6),
        ("ISI", 28),
        ("CAGE", 4),
        ("CAGE-AID", 4),
        ("AUDIT", 40),
        ("AUDIT-C", 12),
        ("BDI-II", 63),
        ("BDI (edition unspecified)", 63),
        ("MoCA Standard", 30),
    ],
)
def test_assessment_instrument_score_boundaries(name, maximum):
    instrument = get_assessment_instrument(name)

    assert instrument is not None
    assert instrument.accepts_score(0)
    assert instrument.accepts_score(maximum)
    assert not instrument.accepts_score(-1)
    assert not instrument.accepts_score(maximum + 1)
    assert not instrument.accepts_score(1.5)


@pytest.mark.parametrize(
    "score",
    [
        float("nan"),
        float("inf"),
        float("-inf"),
    ],
)
def test_assessment_instrument_rejects_nonfinite_scores(score):
    instrument = get_assessment_instrument("AUDIT")

    assert instrument is not None
    assert not instrument.accepts_score(score)


@pytest.mark.parametrize(
    ("name", "minimum", "maximum"),
    [
        ("PHQ-9", 0, 27),
        ("GAD-7", 0, 21),
        ("CIWA-Ar", 0, 67),
        ("CIWA-B", 0, 80),
        ("COWS", 0, 48),
        ("DAST-10", 0, 10),
        ("DLA-20 Average", 1, 7),
        ("PCL-5", 0, 80),
        ("PC-PTSD-5", 0, 5),
    ],
)
def test_expanded_scalar_instrument_boundaries(name, minimum, maximum):
    instrument = get_assessment_instrument(name)

    assert instrument is not None
    assert instrument.accepts_score(minimum)
    assert instrument.accepts_score(maximum)
    assert not instrument.accepts_score(minimum - 1)
    assert not instrument.accepts_score(maximum + 1)


def test_dla_average_accepts_decimal_score():
    instrument = get_assessment_instrument("DLA-20 Average")

    assert instrument is not None
    assert instrument.accepts_score(3.75)
    assert not instrument.accepts_score(7.01)


def test_dass_defines_raw_and_doubled_scoring_methods():
    instrument = get_assessment_instrument("DASS-21")

    assert instrument is not None

    formats = {
        result_format.scoring_method: result_format
        for result_format in instrument.result_formats
    }

    assert set(formats) == {"raw_subscale", "doubled_subscale"}

    for result_format in formats.values():
        assert {component.component_key for component in result_format.components} == {
            "depression",
            "anxiety",
            "stress",
        }

    assert all(
        component.max_score == 21 for component in formats["raw_subscale"].components
    )

    assert all(
        component.max_score == 42
        for component in formats["doubled_subscale"].components
    )


def test_dass_doubled_scores_reject_odd_values():
    instrument = get_assessment_instrument("DASS-21")

    assert instrument is not None

    result_format = next(
        result_format
        for result_format in instrument.result_formats
        if result_format.scoring_method == "doubled_subscale"
    )

    for component in result_format.components:
        assert component.accepts_result({"numeric_value": 10, "coded_value": None})
        assert not component.accepts_result({"numeric_value": 11, "coded_value": None})


def test_dass_raw_and_doubled_reference_bands_are_equivalent():
    instrument = get_assessment_instrument("DASS-21")

    assert instrument is not None

    formats = {
        result_format.scoring_method: result_format
        for result_format in instrument.result_formats
    }

    raw_components = formats["raw_subscale"].components
    doubled_components = formats["doubled_subscale"].components

    for raw, doubled in zip(
        raw_components,
        doubled_components,
        strict=True,
    ):
        for score in range(22):
            raw_band = next(band for band in raw.score_bands if score <= band.max_score)

            doubled_band = next(
                band for band in doubled.score_bands if score * 2 <= band.max_score
            )

            assert raw_band.label == doubled_band.label


def test_scalar_reference_bands_cover_registered_score_ranges():
    for instrument in ASSESSMENT_INSTRUMENTS:
        if not instrument.score_bands:
            continue

        boundaries = [band.max_score for band in instrument.score_bands]

        assert boundaries == sorted(set(boundaries))
        assert boundaries[-1] == instrument.max_score


def test_registered_instrument_aliases_are_unique():
    names = {}

    for instrument in ASSESSMENT_INSTRUMENTS:
        for name in (instrument.instrument, *instrument.aliases):
            normalized = "".join(name.casefold().split()).replace("-", "")

            assert normalized not in names
            names[normalized] = instrument.instrument


def test_required_instrument_versions_have_supported_options():
    for instrument in ASSESSMENT_INSTRUMENTS:
        if instrument.version_required:
            assert instrument.version_options

        assert len(instrument.version_options) == len(set(instrument.version_options))


def test_cssrs_supports_adult_clinical_versions():
    instrument = get_assessment_instrument("SSRS")

    assert instrument is not None
    assert instrument.instrument == "C-SSRS"
    assert instrument.version_required
    assert "Screener" in instrument.version_options
    assert "Since Last Visit" in instrument.version_options
    assert "Lifetime/Recent" in instrument.version_options
    assert not any(
        "child" in version.casefold() for version in instrument.version_options
    )


@pytest.mark.parametrize(
    ("instrument_name", "score", "expected_label"),
    [
        ("COWS", 0, "Below mild withdrawal score range"),
        ("COWS", 4, "Below mild withdrawal score range"),
        ("COWS", 5, "Mild opioid withdrawal score"),
        ("COWS", 12, "Mild opioid withdrawal score"),
        ("COWS", 13, "Moderate opioid withdrawal score"),
        ("COWS", 24, "Moderate opioid withdrawal score"),
        ("COWS", 25, "Moderately severe opioid withdrawal score"),
        ("COWS", 36, "Moderately severe opioid withdrawal score"),
        ("COWS", 37, "Severe opioid withdrawal score"),
        ("COWS", 48, "Severe opioid withdrawal score"),
        ("CIWA-Ar", 0, "Mild-range alcohol withdrawal score"),
        ("CIWA-Ar", 9, "Mild-range alcohol withdrawal score"),
        ("CIWA-Ar", 10, "Moderate-range alcohol withdrawal score"),
        ("CIWA-Ar", 18, "Moderate-range alcohol withdrawal score"),
        ("CIWA-Ar", 19, "Severe-range alcohol withdrawal score"),
        ("CIWA-Ar", 67, "Severe-range alcohol withdrawal score"),
        ("AUDIT", 7, "WHO Zone I - Lower-risk screening range"),
        ("AUDIT", 8, "WHO Zone II - Elevated-risk screening range"),
        ("AUDIT", 15, "WHO Zone II - Elevated-risk screening range"),
        ("AUDIT", 16, "WHO Zone III - Higher-risk screening range"),
        ("AUDIT", 19, "WHO Zone III - Higher-risk screening range"),
        ("AUDIT", 20, "WHO Zone IV - Further diagnostic evaluation indicated"),
        ("AUDIT", 40, "WHO Zone IV - Further diagnostic evaluation indicated"),
        ("PC-PTSD-5", 0, "Below commonly studied cutoffs of 3 and 4"),
        ("PC-PTSD-5", 2, "Below commonly studied cutoffs of 3 and 4"),
        ("PC-PTSD-5", 3, "Meets screening cutoff of 3, but not 4"),
        ("PC-PTSD-5", 4, "Meets screening cutoffs of 3 and 4"),
        ("PC-PTSD-5", 5, "Meets screening cutoffs of 3 and 4"),
    ],
)
def test_clinical_reference_score_bands(
    instrument_name,
    score,
    expected_label,
):
    instrument = get_assessment_instrument(instrument_name)

    assert instrument is not None
    assert instrument.accepts_score(score)

    band = next(band for band in instrument.score_bands if score <= band.max_score)

    assert band.label == expected_label


@pytest.mark.parametrize(
    "instrument_name",
    [
        "AUDIT-C",
        "CIWA-B",
        "PCL-5",
        "BDI-II",
        "BDI (edition unspecified)",
        "MoCA Standard",
        "DLA-20 Average",
    ],
)
def test_guidance_only_instruments_do_not_define_severity_bands(
    instrument_name,
):
    instrument = get_assessment_instrument(instrument_name)

    assert instrument is not None
    assert instrument.score_guidance
    assert not instrument.score_bands


def test_categorical_assessments_do_not_define_numeric_score_guidance():
    for name in ("MDQ", "C-SSRS"):
        instrument = get_assessment_instrument(name)

        assert instrument is not None
        assert instrument.score_guidance is None
        assert not instrument.score_bands


@pytest.mark.parametrize(("name", "count", "maximum"), [
    ("COWS", 11, 48),
    ("CIWA-Ar", 10, 67),
    ("CIWA-B", 20, 80),
])
def test_optional_withdrawal_components_preserve_scalar_catalog(name, count, maximum):
    from authstatus_api.schemas import ClinicalAssessmentInstrument

    instrument = get_assessment_instrument(name)
    assert instrument is not None
    assert not instrument.result_formats
    assert len(instrument.optional_components) == count
    assert len({component.component_key for component in instrument.optional_components}) == count
    assert sum(component.max_score for component in instrument.optional_components) == maximum
    assert all(not component.required for component in instrument.optional_components)

    serialized = ClinicalAssessmentInstrument.model_validate(instrument, from_attributes=True)
    assert len(serialized.optional_components) == count


def test_cows_nonconsecutive_component_values():
    instrument = get_assessment_instrument("COWS")
    pulse = next(
        component for component in instrument.optional_components if component.component_key == "pulse"
    )
    assert pulse.accepts_result({"numeric_value": 4, "coded_value": None})
    assert not pulse.accepts_result({"numeric_value": 3, "coded_value": None})
