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

  it.each([
    { ...preview, ambiguous: true },
    { ...preview, instrument: null },
    { ...preview, score: { ...candidate("15"), needs_review: false } },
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
