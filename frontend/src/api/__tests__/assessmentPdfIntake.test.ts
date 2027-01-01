import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../client";
import { previewAssessmentPdf } from "../assessmentPdfIntake";

vi.mock("../client", () => ({
  API_BASE_URL: "http://localhost:8000",
  authenticatedFetch: vi.fn(),
}));

const mockFetch = vi.mocked(authenticatedFetch);

const candidate = (value: string) => ({
  value,
  source: "embedded_text",
  confidence: "medium",
  needs_review: true,
});

const preview = {
  instrument: candidate("PHQ-9"),
  score: candidate("15.0"),
  assessed_at: candidate("2026-12-01T08:30"),
  instrument_version: null,
  scoring_method: null,
  results: [],
  has_usable_text: true,
  ambiguous: false,
};

function response(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const file = () => new File(["%PDF-1.7"], "assessment.pdf", { type: "application/pdf" });

describe("Assessment PDF preview API", () => {
  beforeEach(() => { mockFetch.mockReset(); });

  it("posts only the selected PDF to the authenticated preview endpoint", async () => {
    const selected = file();
    const signal = new AbortController().signal;
    mockFetch.mockResolvedValue(response(preview));

    await expect(previewAssessmentPdf(selected, signal)).resolves.toEqual(preview);
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      "http://localhost:8000/api/pdf-intake/assessment-preview",
      {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: selected,
        cache: "no-store",
        redirect: "error",
        signal,
      }
    );
  });

  it("retains OCR page provenance and extraction status", async () => {
    const ocrPreview = {
      ...preview,
      ocr_status: "completed",
      score: { ...candidate("15"), source: "ocr", confidence: "low", ocr_pages: [2] },
    };
    mockFetch.mockResolvedValue(response(ocrPreview));
    await expect(previewAssessmentPdf(file())).resolves.toEqual(ocrPreview);
  });

  it("retains a calculated mark-derived score with mandatory review", async () => {
    const calculation = {
      ...candidate("15"), source: "visual_mark", confidence: "low",
      calculated_from_responses: true, mark_pages: [1, 2],
    };
    const calculatedPreview = {
      ...preview, score: calculation, calculated_score: calculation,
      response_status: "calculated", response_count: 9,
    };
    mockFetch.mockResolvedValue(response(calculatedPreview));
    await expect(previewAssessmentPdf(file())).resolves.toEqual(calculatedPreview);
  });

  it("withholds a disputed score while retaining both sources for review", async () => {
    const calibration = {
      ...candidate("13"), source: "form_field", confidence: "low",
      calculated_from_responses: true, form_pages: [1],
    };
    const mismatch = {
      ...preview, score: null, calculated_score: calibration, reported_score: candidate("15"),
      response_status: "mismatch", response_count: 9,
    };
    mockFetch.mockResolvedValue(response(mismatch));
    await expect(previewAssessmentPdf(file())).resolves.toEqual(mismatch);
  });

  it.each([
    { ...preview, ambiguous: true },
    { ...preview, conflicts: ["score"] },
    { ...preview, score: { ...candidate("15"), form_pages: [0] } },
    { ...preview, score: { ...candidate("15"), text_pages: [2, 2] } },
    { ...preview, instrument: null },
    { ...preview, score: { ...candidate("15"), needs_review: false } },
    { ...preview, ocr_status: "unknown" },
    { ...preview, response_status: "calculated", response_count: 9 },
    { ...preview, response_status: "mismatch", score: candidate("15") },
    { ...preview, score: { ...candidate("15"), source: "visual_mark", confidence: "low" } },
    { ...preview, response_count: -1 },
    { ...preview, score: { ...candidate("15"), source: "ocr", confidence: "medium" } },
    { ...preview, score: { ...candidate("15"), ocr_pages: [501] } },
    {
      ...preview,
      results: [
        { component_key: "depression", candidate: candidate("10") },
        { component_key: "depression", candidate: candidate("11") },
      ],
    },
  ])("rejects an inconsistent preview response", async (invalid) => {
    mockFetch.mockResolvedValue(response(invalid));
    await expect(previewAssessmentPdf(file())).rejects.toThrow("Invalid PDF preview response.");
  });

  it("rejects access without exposing server details", async () => {
    mockFetch.mockResolvedValue(response({ detail: "Private synthetic detail" }, 403));
    await expect(previewAssessmentPdf(file())).rejects.toMatchObject({
      name: "PdfIntakeAccessError",
    });
  });

  it("does not request a preview after cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(previewAssessmentPdf(file(), controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
