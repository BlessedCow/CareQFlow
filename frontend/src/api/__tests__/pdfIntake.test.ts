import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../client";
import { previewPdfIntake, type PdfIntakePreview } from "../pdfIntake";

vi.mock("../client", () => ({ API_BASE_URL: "", authenticatedFetch: vi.fn() }));

const candidate = {
  value: "Synthetic Patient",
  source: "embedded_text",
  confidence: "high",
  needs_review: false,
} as const;
const preview: PdfIntakePreview = {
  template_id: "standard_vob_v1",
  template_matched: true,
  has_usable_text: true,
  facility: null,
  client_name: candidate,
  admit_date_range: null,
  date_of_birth: null,
  insurance: null,
  insurance_phone: null,
  authorization_phone: null,
  medical_member_id: null,
  medical_group_number: null,
  behavioral_health_member_id: null,
  behavioral_health_group_number: null,
};
const pdf = () => new File(["%PDF-1.4"], "synthetic.pdf", { type: "application/pdf" });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json; charset=utf-8" },
});
const invalid = "Invalid PDF preview response.";

beforeEach(() => { vi.resetAllMocks(); });

describe("PDF intake API boundary", () => {
  it("posts raw PDF bytes with cancellation, no-store and redirect protection", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(preview));
    const file = pdf();
    const signal = new AbortController().signal;
    await expect(previewPdfIntake(file, signal)).resolves.toEqual(preview);
    expect(authenticatedFetch).toHaveBeenCalledWith("/api/pdf-intake/preview", {
      method: "POST", headers: { "Content-Type": "application/pdf" },
      body: file, cache: "no-store", redirect: "error", signal,
    });
  });

  it("allows an unmatched template with no extracted candidates", async () => {
    const unmatched = { ...preview, template_id: null, template_matched: false,
      client_name: null, has_usable_text: false };
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(unmatched));
    await expect(previewPdfIntake(pdf())).resolves.toEqual(unmatched);
  });

  it("discards fields outside the preview contract", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json({ ...preview,
      combined_text: "Not a review field", client_name: { ...candidate, extra: "ignored" } }));
    await expect(previewPdfIntake(pdf())).resolves.toEqual(preview);
  });

  it.each([
    null, [], { ...preview, client_name: undefined },
    { ...preview, template_matched: "true" }, { ...preview, template_id: "unknown" },
    { ...preview, has_usable_text: 1 }, { ...preview, template_matched: false, template_id: null },
    { ...preview, client_name: "wrong" }, { ...preview, client_name: { ...candidate, value: " " } },
    { ...preview, client_name: { ...candidate, source: "other" } },
    { ...preview, client_name: { ...candidate, confidence: "" } },
    { ...preview, client_name: { ...candidate, needs_review: "false" } },
    { ...preview, client_name: { ...candidate, value: "x".repeat(4097) } },
  ].map((value) => ({ value })))("rejects malformed preview %#", async ({ value }) => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(value));
    await expect(previewPdfIntake(pdf())).rejects.toThrow(invalid);
  });

  it("retains low-confidence OCR provenance and conflicts", async () => {
    const ocrPreview = {
      ...preview, ocr_status: "limited", conflicts: ["facility"],
      client_name: { ...candidate, source: "ocr", confidence: "low", needs_review: true, ocr_pages: [2] },
    };
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(ocrPreview));
    await expect(previewPdfIntake(pdf())).resolves.toEqual(ocrPreview);
  });

  it.each([
    { ...preview, ocr_status: "unknown" },
    { ...preview, conflicts: ["other"] },
    { ...preview, client_name: { ...candidate, source: "ocr", confidence: "low", needs_review: false } },
    { ...preview, client_name: { ...candidate, source: "ocr", confidence: "high", needs_review: true } },
    { ...preview, client_name: { ...candidate, ocr_pages: [2, 2] } },
  ])("rejects invalid OCR metadata %#", async (invalidPreview) => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(invalidPreview));
    await expect(previewPdfIntake(pdf())).rejects.toThrow(invalid);
  });

  it("accepts candidate text at the Unicode character boundary", async () => {
    const atLimit = { ...preview, client_name: { ...candidate, value: "𐐀".repeat(4096) } };
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json(atLimit));
    await expect(previewPdfIntake(pdf())).resolves.toEqual(atLimit);
  });

  it("rejects non-JSON and invalid JSON responses", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(new Response("<html>Login</html>"));
    await expect(previewPdfIntake(pdf())).rejects.toThrow(invalid);
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(new Response("{", {
      headers: { "Content-Type": "application/json" },
    }));
    await expect(previewPdfIntake(pdf())).rejects.toThrow(invalid);
  });

  it("rejects oversized declared responses without consuming the body", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(new Response(body, {
      headers: { "Content-Type": "application/json", "Content-Length": "1048577" },
    }));
    await expect(previewPdfIntake(pdf())).rejects.toThrow(invalid);
    expect(cancel).toHaveBeenCalled();
  });

  it("enforces the streaming response limit even without Content-Length", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(1048577)); }, cancel,
    });
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(new Response(body, {
      headers: { "Content-Type": "application/json" },
    }));
    await expect(previewPdfIntake(pdf())).rejects.toThrow(invalid);
    expect(cancel).toHaveBeenCalled();
  });

  it.each([401, 403, 428])("classifies access denial %i without exposing server details", async (status) => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json({ detail: "Private server detail" }, status));
    await expect(previewPdfIntake(pdf())).rejects.toMatchObject({ name: "PdfIntakeAccessError" });
  });

  it("does not expose arbitrary server error details", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(json({ detail: "Private server detail" }, 503));
    await expect(previewPdfIntake(pdf())).rejects.toThrow("PDF preview capacity is temporarily unavailable.");
  });

  it("does not expose network error details", async () => {
    vi.mocked(authenticatedFetch).mockRejectedValueOnce(new Error("Private server detail"));
    await expect(previewPdfIntake(pdf())).rejects.toThrow("Unable to contact the PDF intake service.");
  });

  it("does not upload after cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(previewPdfIntake(pdf(), controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  it("cancels a pending body read when the caller aborts", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const controller = new AbortController();
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(new Response(body, {
      headers: { "Content-Type": "application/json" },
    }));
    const pending = previewPdfIntake(pdf(), controller.signal);
    const assertion = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    controller.abort();
    await assertion;
    expect(cancel).toHaveBeenCalled();
  });
});
