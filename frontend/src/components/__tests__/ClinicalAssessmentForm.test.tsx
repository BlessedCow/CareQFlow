import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ClinicalAssessmentInstrument,
  ClinicalAssessmentResultFormat,
} from "../../api/clinicalAssessmentCatalog";
import type { ClinicalAssessmentRecord } from "../../api/clinicalAssessments";
import { previewAssessmentPdf, type AssessmentPdfPreview } from "../../api/assessmentPdfIntake";
import { ClinicalAssessmentForm } from "../authorizations/ClinicalAssessmentForm";
import { AssessmentResultDisplay } from "../authorizations/AssessmentResultDisplay";

function dassFormat(doubled: boolean): ClinicalAssessmentResultFormat {
  return {
    scoring_method: doubled ? "doubled_subscale" : "raw_subscale",
    label: doubled ? "Doubled subscale scores" : "Raw subscale scores",
    components: ["Depression", "Anxiety", "Stress"].map((label) => ({
      component_key: label.toLowerCase(),
      label,
      min_score: 0,
      max_score: doubled ? 42 : 21,
      whole_number: true,
      score_step: doubled ? 2 : 1,
      coded_values: [],
      required: true,
      score_bands: [],
    })),
  };
}

const withdrawalInstrument: ClinicalAssessmentInstrument = {
  instrument: "COWS",
  category: "Withdrawal",
  min_score: 0,
  max_score: 48,
  whole_number: true,
  version_required: false,
  version_options: [],
  aliases: [],
  score_bands: [{ max_score: 12, label: "Mild opioid withdrawal score" }],
  result_formats: [],
  optional_components: [
    {
      component_key: "pulse",
      label: "Pulse score",
      min_score: 0,
      max_score: 4,
      whole_number: true,
      score_step: null,
      allowed_scores: [0, 1, 2, 4],
      coded_values: [],
      required: false,
      score_bands: [],
    },
    {
      component_key: "sweating",
      label: "Sweating",
      min_score: 0,
      max_score: 4,
      whole_number: true,
      score_step: null,
      allowed_scores: [],
      coded_values: [],
      required: false,
      score_bands: [],
    },
  ],
};

const catalog: ClinicalAssessmentInstrument[] = [
  {
    instrument: "PHQ-9",
    category: "Depression",
    min_score: 0,
    max_score: 27,
    whole_number: true,
    version_required: false,
    version_options: [],
    aliases: [],
    score_bands: [
      { max_score: 4, label: "Minimal depressive symptoms" },
      { max_score: 9, label: "Mild depressive symptoms" },
      { max_score: 14, label: "Moderate depressive symptoms" },
      {
        max_score: 19,
        label: "Moderately severe depressive symptoms",
      },
      { max_score: 27, label: "Severe depressive symptoms" },
    ],
    result_formats: [],
  },
  {
    instrument: "DASS-21",
    category: "Mood and anxiety",
    min_score: null,
    max_score: null,
    whole_number: true,
    version_required: false,
    version_options: [],
    aliases: [],
    score_bands: [],
    result_formats: [dassFormat(false), dassFormat(true)],
  },
  {
    instrument: "MDQ",
    category: "Mood disorder screening",
    min_score: null,
    max_score: null,
    whole_number: true,
    version_required: true,
    version_options: ["Standard"],
    aliases: [],
    score_bands: [],
    result_formats: [
      {
        scoring_method: "documented_screening",
        label: "Documented screening outcome",
        components: [
          {
            component_key: "screening_result",
            label: "Documented screening result",
            min_score: null,
            max_score: null,
            whole_number: true,
            score_step: null,
            coded_values: ["positive", "negative", "indeterminate"],
            required: true,
            score_bands: [],
          },
        ],
      },
    ],
  },
  withdrawalInstrument,
];

const record: ClinicalAssessmentRecord = {
  id: 1,
  auth_id: 42,
  auth_event_id: null,
  instrument: "PHQ-9",
  score: 5,
  assessed_at: "2026-12-01",
  loc: "RTC",
  source: "manual",
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:00:00Z",
};

function renderForm(
  assessment?: ClinicalAssessmentRecord,
  admissionDate?: string,
  hasSupportingPdf = false,
  dateOfBirth?: string
) {
  const onSave = vi.fn();

  render(
    <ClinicalAssessmentForm
      assessment={assessment}
      admissionDate={admissionDate}
      dateOfBirth={dateOfBirth}
      hasSupportingPdf={hasSupportingPdf}
      catalog={catalog}
      events={[]}
      busy={false}
      onSave={onSave}
      onCancel={vi.fn()}
    />
  );

  return onSave;
}

function selectInstrument(name: string) {
  fireEvent.change(screen.getByLabelText("Instrument"), {
    target: { value: name },
  });

  fireEvent.change(screen.getByLabelText("Assessed at"), {
    target: { value: "12012026" },
  });
}

function submitForm() {
  fireEvent.click(screen.getByRole("button", { name: "Save assessment" }));
}

describe("Catalog-driven assessment form", () => {
  it("validates registered scalar scores", () => {
    const onSave = renderForm();

    selectInstrument("PHQ-9");

    fireEvent.change(screen.getByLabelText("Score"), {
      target: { value: "28" },
    });

    submitForm();

    expect(screen.getByRole("alert")).toHaveTextContent("between 0 and 27");

    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Score"), {
      target: { value: "27" },
    });

    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        instrument: "PHQ-9",
        score: 27,
      }),
      null
    );
  });

  it("records DASS-21 subscales without an overall score", () => {
    const onSave = renderForm();

    selectInstrument("DASS-21");

    fireEvent.change(screen.getByLabelText("Scoring method"), {
      target: { value: "raw_subscale" },
    });

    expect(screen.queryByLabelText("Score")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Depression"), {
      target: { value: "10" },
    });

    fireEvent.change(screen.getByLabelText("Anxiety"), {
      target: { value: "5" },
    });

    fireEvent.change(screen.getByLabelText("Stress"), {
      target: { value: "15" },
    });

    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        instrument: "DASS-21",
        score: null,
        scoring_method: "raw_subscale",
        results: [
          {
            component_key: "depression",
            numeric_value: 10,
            coded_value: null,
          },
          {
            component_key: "anxiety",
            numeric_value: 5,
            coded_value: null,
          },
          {
            component_key: "stress",
            numeric_value: 15,
            coded_value: null,
          },
        ],
      }),
      null
    );
  });

  it("clears component values when the scoring method changes", () => {
    const onSave = renderForm();

    selectInstrument("DASS-21");

    fireEvent.change(screen.getByLabelText("Scoring method"), {
      target: { value: "raw_subscale" },
    });

    fireEvent.change(screen.getByLabelText("Depression"), {
      target: { value: "10" },
    });

    expect(screen.getByLabelText("Depression")).toHaveValue(10);

    fireEvent.change(screen.getByLabelText("Scoring method"), {
      target: { value: "doubled_subscale" },
    });

    expect(screen.getByLabelText("Depression")).toHaveValue(null);

    submitForm();

    expect(onSave).not.toHaveBeenCalled();
  });

  it("rejects invalid doubled DASS-21 scores", () => {
    const onSave = renderForm();

    selectInstrument("DASS-21");

    fireEvent.change(screen.getByLabelText("Scoring method"), {
      target: { value: "doubled_subscale" },
    });

    fireEvent.change(screen.getByLabelText("Depression"), {
      target: { value: "11" },
    });

    submitForm();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid result for Depression."
    );

    expect(onSave).not.toHaveBeenCalled();
  });

  it("requires a version and records a documented MDQ outcome", () => {
    const onSave = renderForm();

    selectInstrument("MDQ");

    fireEvent.change(screen.getByLabelText("Documented screening result"), {
      target: { value: "positive" },
    });

    submitForm();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Select the instrument version."
    );

    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Instrument version"), {
      target: { value: "Standard" },
    });

    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        instrument: "MDQ",
        score: null,
        instrument_version: "Standard",
        scoring_method: "documented_screening",
        results: [
          {
            component_key: "screening_result",
            numeric_value: null,
            coded_value: "positive",
          },
        ],
      }),
      null
    );
  });

  it.each(["PHQ9", "PHQ 9", "phq-9"])(
    "recognizes %s as the registered PHQ-9 instrument",
    (name) => {
      const onSave = renderForm();
      selectInstrument(name);

      fireEvent.blur(screen.getByLabelText("Instrument"));

      expect(screen.getByLabelText("Instrument")).toHaveValue("PHQ-9");

      fireEvent.change(screen.getByLabelText("Score"), {
        target: { value: "15" },
      });

      submitForm();

      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          instrument: "PHQ-9",
          score: 15,
        }),
        null
      );
    }
  );

  it("applies registered scoring limits to instrument aliases", () => {
    const onSave = renderForm();
    selectInstrument("PHQ9");

    fireEvent.change(screen.getByLabelText("Score"), {
      target: { value: "28" },
    });

    submitForm();

    expect(screen.getByRole("alert")).toHaveTextContent("between 0 and 27");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("does not request an unnecessary version for PHQ-9", () => {
    renderForm();
    selectInstrument("PHQ-9");

    expect(
      screen.queryByLabelText(/Instrument version/)
    ).not.toBeInTheDocument();
  });

  it("requires supporting evidence for assessment dates before admission", () => {
    const onSave = renderForm(undefined, "2026-12-02");
    selectInstrument("PHQ-9");

    fireEvent.change(screen.getByLabelText("Score"), {
      target: { value: "15" },
    });

    submitForm();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "A pre-admission assessment requires a supporting PDF."
    );

    expect(onSave).not.toHaveBeenCalled();
    const pdf = screen.getByLabelText("Supporting PDF (required)");
    expect(pdf).toHaveAttribute("aria-invalid", "true");
    expect(pdf).toHaveFocus();

    const file = new File(["%PDF-1.7"], "evidence.pdf", { type: "application/pdf" });
    fireEvent.change(pdf, { target: { files: [file] } });
    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ assessed_at: "2026-12-01", score: 15 }),
      file
    );
  });

  it("allows correcting a pre-admission date when a PDF is already attached", () => {
    const onSave = renderForm(
      { ...record, assessed_at: "2026-12-03" },
      "2026-12-02",
      true
    );
    fireEvent.change(screen.getByLabelText("Assessed at"), {
      target: { value: "12012026" },
    });
    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ assessed_at: "2026-12-01" }),
      null
    );
  });

  it("accepts assessment dates on the admission date", () => {
    const onSave = renderForm(undefined, "2026-12-01");
    selectInstrument("PHQ-9");

    fireEvent.change(screen.getByLabelText("Score"), {
      target: { value: "15" },
    });

    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        instrument: "PHQ-9",
        score: 15,
        assessed_at: "2026-12-01",
      }),
      null
    );
  });

  it("highlights and focuses an invalid assessment score", () => {
    const onSave = renderForm();
    selectInstrument("PHQ-9");
    const score = screen.getByLabelText("Score");
    fireEvent.change(score, { target: { value: "28" } });
    submitForm();

    expect(score).toHaveAttribute("aria-invalid", "true");
    expect(score).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("between 0 and 27");
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(score, { target: { value: "15" } });
    expect(score).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    submitForm();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ score: 15 }), null);
  });

  it("blocks assessment dates before birth even with an attached PDF", () => {
    const onSave = renderForm(undefined, "2026-12-02", false, "2000-01-01");
    selectInstrument("PHQ-9");
    fireEvent.change(screen.getByLabelText("Assessed at"), { target: { value: "12311999" } });
    fireEvent.change(screen.getByLabelText("Score"), { target: { value: "15" } });
    const file = new File(["%PDF-1.7"], "evidence.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Supporting PDF (required)"), { target: { files: [file] } });
    submitForm();

    expect(screen.getByRole("alert")).toHaveTextContent("Assessment date cannot precede date of birth.");
    expect(screen.getByLabelText("Assessed at")).toHaveFocus();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("displays future date validation only after submission", () => {
    const onSave = renderForm(undefined, "2026-12-01");
    selectInstrument("PHQ-9");
    expect(screen.queryByText(/Assessments must be dated on or after/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Future assessment dates are not allowed/)).not.toBeInTheDocument();

    const date = screen.getByLabelText("Assessed at");
    fireEvent.change(date, { target: { value: "01012099" } });
    fireEvent.change(screen.getByLabelText("Score"), { target: { value: "15" } });
    submitForm();

    expect(date).toHaveAttribute("aria-invalid", "true");
    expect(date).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("Assessment date cannot be in the future.");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("records an assessment date and documented time", () => {
    const onSave = renderForm();
    selectInstrument("PHQ-9");
    fireEvent.change(screen.getByLabelText("Score"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Assessment time (optional)"), {
      target: { value: "14:30" },
    });
    submitForm();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ assessed_at: "2026-12-01T14:30" }),
      null
    );
  });

  it("preserves an existing timestamp when it is not changed", () => {
    const onSave = renderForm({
      ...record,
      assessed_at: "2026-12-01T09:30:15-08:00",
    });
    expect(screen.getByLabelText("Assessment time (optional)")).toHaveValue("09:30");
    submitForm();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ assessed_at: "2026-12-01T09:30:15-08:00" }),
      null
    );
  });

  it("allows correcting an assessment time independently", () => {
    const onSave = renderForm(record);
    fireEvent.change(screen.getByLabelText("Assessment time (optional)"), {
      target: { value: "10:45" },
    });
    submitForm();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ assessed_at: "2026-12-01T10:45" }),
      null
    );
  });

  it("continues supporting custom decimal assessment scores", () => {
    const onSave = renderForm();

    selectInstrument("Custom Functional Assessment");

    fireEvent.change(screen.getByLabelText("Score"), {
      target: { value: "3.5" },
    });

    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        instrument: "Custom Functional Assessment",
        score: 3.5,
      }),
      null
    );
  });

  it("preserves unsupported historical structured results", () => {
    const onSave = renderForm({
      ...record,
      instrument: "Custom Composite",
      score: null,
      results: [
        {
          component_key: "functional_score",
          numeric_value: 5,
          coded_value: null,
        },
      ],
    });

    expect(screen.getByLabelText("Instrument")).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Level of care (optional)"), {
      target: { value: "PHP" },
    });

    submitForm();

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        instrument: "Custom Composite",
        score: null,
        loc: "PHP",
      }),
      null
    );

    expect(onSave.mock.calls[0][0]).not.toHaveProperty("results");
  });
});

describe("Assessment result display", () => {
  it("displays a supported clinical reference band", () => {
    render(<AssessmentResultDisplay assessment={record} catalog={catalog} />);

    expect(screen.getByText("Mild depressive symptoms")).toBeVisible();
  });

  it("does not interpret an invalid historical score", () => {
    render(
      <AssessmentResultDisplay
        assessment={{ ...record, score: 99 }}
        catalog={catalog}
      />
    );

    expect(screen.getByText("99")).toBeVisible();

    expect(
      screen.queryByText("Severe depressive symptoms")
    ).not.toBeInTheDocument();
  });

  it("displays collapsible scoring guidance without severity bands", () => {
    const guidance =
      "Higher scores indicate greater reported PTSD symptom burden.";

    const instrument: ClinicalAssessmentInstrument = {
      ...catalog[0],
      instrument: "PCL-5",
      category: "Trauma and PTSD",
      max_score: 80,
      version_required: false,
      version_options: ["Past Week", "Past Month"],
      aliases: [],
      score_bands: [],
      score_guidance: guidance,
    };

    render(
      <AssessmentResultDisplay
        assessment={{
          ...record,
          instrument: "PCL-5",
          score: 75,
        }}
        catalog={[instrument]}
      />
    );

    expect(screen.getByText("75")).toBeVisible();

    const summary = screen.getByText("Scoring guidance");
    const details = summary.closest("details");

    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");

    fireEvent.click(summary);

    expect(details).toHaveAttribute("open");
    expect(screen.getByText(guidance)).toBeVisible();
  });

  it("does not display scoring guidance for an invalid historical score", () => {
    const guidance = "Clinical screening guidance.";

    const instrument: ClinicalAssessmentInstrument = {
      ...catalog[0],
      score_guidance: guidance,
    };

    render(
      <AssessmentResultDisplay
        assessment={{
          ...record,
          score: 99,
        }}
        catalog={[instrument]}
      />
    );

    expect(screen.getByText("99")).toBeVisible();

    expect(screen.queryByText("Scoring guidance")).not.toBeInTheDocument();
  });
});


vi.mock("../../api/assessmentPdfIntake", async (original) => ({
  ...(await original<typeof import("../../api/assessmentPdfIntake")>()),
  previewAssessmentPdf: vi.fn(),
}));

const mockPreview = vi.mocked(previewAssessmentPdf);
const extractedCandidate = (value: string) => ({
  value,
  source: "embedded_text" as const,
  confidence: "medium" as const,
  needs_review: true,
});

const extractedPreview: AssessmentPdfPreview = {
  instrument: extractedCandidate("PHQ-9"),
  score: { ...extractedCandidate("15.0"), text_pages: [2], form_pages: [1] },
  assessed_at: extractedCandidate("2026-12-01T09:30:15-08:00"),
  instrument_version: null,
  scoring_method: null,
  results: [],
  has_usable_text: true,
  ambiguous: false,
};

function selectedPdf(name = "assessment.pdf") {
  return new File(["%PDF-1.7"], name, { type: "application/pdf" });
}

function selectPdf(file: File) {
  fireEvent.change(screen.getByLabelText(/Supporting PDF \((optional|required)\)/), {
    target: { files: [file] },
  });
}

function extract() {
  fireEvent.click(screen.getByRole("button", { name: "Extract assessment details" }));
}

function confirmReview() {
  fireEvent.click(screen.getByRole("checkbox", { name: /I reviewed the results/ }));
}

describe("Assessment PDF assisted entry", () => {
  beforeEach(() => { mockPreview.mockReset(); });

  it("populates editable fields and requires review before saving with the selected PDF", async () => {
    mockPreview.mockResolvedValue({ ...extractedPreview, score_proof: "test-proof" });
    const onSave = renderForm(undefined, "2026-12-02");
    const file = selectedPdf();
    selectPdf(file);
    extract();

    await screen.findByRole("checkbox", { name: /I reviewed the results/ });
    expect(screen.getByLabelText("Instrument")).toHaveValue("PHQ-9");
    expect(screen.getByLabelText("Score")).toHaveValue(15);
    expect(screen.getByText("Form field · p. 1 / PDF text · p. 2")).toBeVisible();
    expect(screen.getByLabelText("Assessed at")).toHaveValue("12/01/2026");
    expect(screen.getByLabelText("Assessment time (optional)")).toHaveValue("09:30");
    expect(screen.getByLabelText("Supporting PDF (required)")).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Save assessment" })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
    confirmReview();
    fireEvent.change(screen.getByLabelText("Score"), { target: { value: "14" } });
    expect(screen.getByText(/Recorded result differs from the original extracted result/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save assessment" })).toBeDisabled();
    confirmReview();
    submitForm();

    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        instrument: "PHQ-9",
        assessed_at: "2026-12-01T09:30:15-08:00",
        score: 14,
        source: "imported",
        score_proof: "test-proof",
      }),
      file
    );
  });

  it("shows OCR provenance and requires confirmation before saving", async () => {
    mockPreview.mockResolvedValue({
      ...extractedPreview,
      ocr_status: "limited",
      score: { ...extractedCandidate("15.0"), source: "ocr", confidence: "low", ocr_pages: [2] },
    });
    const onSave = renderForm(undefined, "2026-12-02");
    selectPdf(selectedPdf());
    extract();
    await screen.findByRole("checkbox", { name: /I reviewed the results/ });
    expect(screen.getByText("Local OCR · p. 2")).toBeVisible();
    expect(screen.getByText(/OCR processed only the first eligible pages/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save assessment" })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("displays calculated visual scores and requires review", async () => {
    const calculation = {
      ...extractedCandidate("12.0"), source: "visual_mark" as const, confidence: "low" as const,
      calculated_from_responses: true, mark_pages: [1],
    };
    mockPreview.mockResolvedValue({
      ...extractedPreview, score: calculation, calculated_score: calculation,
      response_status: "calculated", response_count: 9,
    });
    renderForm(undefined, "2026-12-02");
    selectPdf(selectedPdf());
    extract();
    await screen.findByRole("checkbox", { name: /I reviewed the results/ });
    expect(screen.getByLabelText("Score")).toHaveValue(12);
    expect(screen.getByText(/Calculated from responses · Visual marks/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save assessment" })).toBeDisabled();
  });

  it("retains the instrument and leaves the score blank when totals disagree", async () => {
    mockPreview.mockResolvedValue({
      ...extractedPreview, score: null, reported_score: extractedCandidate("15.0"),
      calculated_score: {
        ...extractedCandidate("12.0"), source: "form_field", confidence: "low",
        calculated_from_responses: true, form_pages: [1],
      },
      response_status: "mismatch", response_count: 9,
    });
    const onSave = renderForm(undefined, "2026-12-02");
    selectPdf(selectedPdf());
    extract();
    await screen.findByText(/The reported score differs from the calculated score/);
    expect(screen.getByLabelText("Instrument")).toHaveValue("PHQ-9");
    expect(screen.getByLabelText("Score")).toHaveValue(null);
    expect(screen.getByText("Reported score")).toBeVisible();
    expect(screen.getByText("Calculated score")).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("fills structured results and leaves missing dates blank", async () => {
    mockPreview.mockResolvedValue({
      ...extractedPreview,
      instrument: extractedCandidate("DASS-21"),
      score: null,
      assessed_at: null,
      scoring_method: extractedCandidate("raw_subscale"),
      results: [
        { component_key: "depression", candidate: extractedCandidate("10") },
        { component_key: "anxiety", candidate: extractedCandidate("5") },
        { component_key: "stress", candidate: extractedCandidate("15") },
      ],
    });
    const onSave = renderForm();
    selectPdf(selectedPdf());
    extract();

    await screen.findByRole("checkbox", { name: /I reviewed the results/ });
    expect(screen.getByLabelText("Scoring method")).toHaveValue("raw_subscale");
    expect(screen.getByLabelText("Depression")).toHaveValue(10);
    expect(screen.getByLabelText("Anxiety")).toHaveValue(5);
    expect(screen.getByLabelText("Stress")).toHaveValue(15);
    expect(screen.getByLabelText("Assessed at")).toHaveValue("");
    confirmReview();
    submitForm();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("clears imported clinical fields after selecting a different PDF", async () => {
    mockPreview.mockResolvedValue(extractedPreview);
    renderForm();
    selectPdf(selectedPdf());
    extract();
    await screen.findByRole("checkbox", { name: /I reviewed the results/ });
    confirmReview();

    selectPdf(selectedPdf("replacement.pdf"));
    expect(screen.getByLabelText("Instrument")).toHaveValue("");
    expect(screen.getByLabelText("Assessed at")).toHaveValue("");
    expect(screen.queryByRole("checkbox", { name: /I reviewed the results/ })).not.toBeInTheDocument();
  });

  it("does not apply an ambiguous preview to the manual draft", async () => {
    mockPreview.mockResolvedValue({
      ...extractedPreview,
      instrument: null, score: null, assessed_at: null, ambiguous: true, conflicts: ["date", "score"],
    });
    const onSave = renderForm();
    selectInstrument("PHQ-9");
    fireEvent.change(screen.getByLabelText("Score"), { target: { value: "8" } });
    const file = selectedPdf();
    selectPdf(file);
    extract();

    await screen.findByText(/Check assessment date, score/);
    expect(screen.getByLabelText("Score")).toHaveValue(8);
    submitForm();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ source: "manual", score: 8 }), file);
  });

  it("ignores a late preview after cancellation", async () => {
    let resolve!: (value: AssessmentPdfPreview) => void;
    mockPreview.mockReturnValue(new Promise((done) => { resolve = done; }));
    renderForm();
    selectPdf(selectedPdf());
    extract();
    const signal = mockPreview.mock.calls[0][1];
    fireEvent.click(screen.getByRole("button", { name: "Cancel extraction" }));
    expect(signal?.aborted).toBe(true);
    await act(async () => { resolve(extractedPreview); });
    expect(screen.getByLabelText("Instrument")).toHaveValue("");
    expect(screen.queryByRole("checkbox", { name: /I reviewed the results/ })).not.toBeInTheDocument();
  });

  it("aborts extraction on form unmount", async () => {
    mockPreview.mockReturnValue(new Promise(() => undefined));
    const { unmount } = render(
      <ClinicalAssessmentForm catalog={catalog} events={[]} busy={false}
        onSave={vi.fn()} onCancel={vi.fn()} />
    );
    selectPdf(selectedPdf());
    extract();
    const signal = mockPreview.mock.calls[0][1];
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});

describe("Optional withdrawal assessment details", () => {
  function startWithdrawal(total: string) {
    const onSave = renderForm();
    selectInstrument("COWS");
    fireEvent.change(screen.getByLabelText("Score"), { target: { value: total } });
    return onSave;
  }

  it("allows a total-only record without opening details", () => {
    const onSave = startWithdrawal("12");
    expect(screen.getByText("Show details (optional)").closest("details"))
      .not.toHaveAttribute("open");
    submitForm();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ instrument: "COWS", score: 12, results: [] }),
      null
    );
  });

  it("preserves a documented zero and leaves absent components unrecorded", () => {
    const onSave = startWithdrawal("12");
    fireEvent.click(screen.getByText("Show details (optional)"));
    fireEvent.change(screen.getByLabelText("Pulse score"), { target: { value: "0" } });
    submitForm();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        score: 12,
        results: [{ component_key: "pulse", numeric_value: 0, coded_value: null }],
      }),
      null
    );
  });

  it("validates disallowed component scores and inconsistent totals", () => {
    const onSave = startWithdrawal("2");
    fireEvent.click(screen.getByText("Show details (optional)"));
    const pulse = screen.getByLabelText("Pulse score");
    fireEvent.change(pulse, { target: { value: "3" } });
    submitForm();
    expect(pulse).toHaveAttribute("aria-invalid", "true");
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(pulse, { target: { value: "4" } });
    submitForm();
    expect(screen.getByRole("alert")).toHaveTextContent("cannot exceed the overall score");
    expect(screen.getByLabelText("Score")).toHaveAttribute("aria-invalid", "true");
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Score"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Sweating"), { target: { value: "1" } });
    submitForm();
    expect(screen.getByRole("alert")).toHaveTextContent("must equal the sum");
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Score"), { target: { value: "5" } });
    submitForm();
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("expands extracted details for review and saves the reviewed values", async () => {
    mockPreview.mockResolvedValue({
      ...extractedPreview,
      instrument: extractedCandidate("COWS"),
      score: extractedCandidate("12.0"),
      results: [{ component_key: "pulse", candidate: extractedCandidate("2.0") }],
    });
    const onSave = renderForm();
    const file = selectedPdf();
    selectPdf(file);
    extract();
    await screen.findByRole("checkbox", { name: /I reviewed the results/ });
    expect(screen.getByText("Show details (optional)").closest("details")).toHaveAttribute("open");
    expect(screen.getByLabelText("Pulse score")).toHaveValue(2);
    expect(screen.queryByText("12.0")).not.toBeInTheDocument();
    expect(screen.queryByText("2.0")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Sweating")).toHaveValue(null);
    confirmReview();
    fireEvent.change(screen.getByLabelText("Pulse score"), { target: { value: "1" } });
    expect(screen.getByRole("button", { name: "Save assessment" })).toBeDisabled();
    confirmReview();
    submitForm();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        instrument: "COWS",
        score: 12,
        results: [{ component_key: "pulse", numeric_value: 1, coded_value: null }],
        source: "imported",
      }),
      file
    );
  });

  it("shows the overall interpretation and keeps component scores collapsed in history", () => {
    render(
      <AssessmentResultDisplay
        assessment={{
          ...record,
          instrument: "COWS",
          score: 12,
          results: [{ component_key: "pulse", numeric_value: 0, coded_value: null }],
        }}
        catalog={catalog}
      />
    );
    expect(screen.getByText("12")).toBeVisible();
    expect(screen.getByText("Mild opioid withdrawal score")).toBeVisible();
    const summary = screen.getByLabelText("Score 12: component scores");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(summary);
    expect(summary.closest("details")).toHaveAttribute("open");
    expect(screen.getByText("Pulse score")).toBeVisible();
    expect(screen.getByText("0")).toBeVisible();
  });

  it("loads recorded component values when editing and permits removal", () => {
    const onSave = renderForm({
      ...record,
      instrument: "COWS",
      score: 12,
      results: [{ component_key: "pulse", numeric_value: 2, coded_value: null }],
    });
    fireEvent.click(screen.getByText("Show details (optional)"));
    expect(screen.getByLabelText("Pulse score")).toHaveValue(2);
    fireEvent.change(screen.getByLabelText("Pulse score"), { target: { value: "" } });
    submitForm();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ results: [] }), null);
  });
});
