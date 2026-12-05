import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../client";
import {
  deleteAssessmentDocument,
  downloadAssessmentDocument,
  fetchAssessmentDocuments,
  fetchAssessmentPdf,
  uploadAssessmentDocument,
  type AssessmentDocumentRecord,
} from "../assessmentDocuments";

vi.mock("../client", () => ({ API_BASE_URL: "", authenticatedFetch: vi.fn() }));

const record: AssessmentDocumentRecord = {
  id: 5,
  auth_id: 1,
  assessment_id: 7,
  document_type: "clinical_assessment",
  original_filename: "sample.pdf",
  content_type: "application/pdf",
  file_size_bytes: 8,
  created_at: "2026-12-01T12:00:00Z",
  updated_at: "2026-12-01T12:00:00Z",
};

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("assessment documents API", () => {
  it("fetches document metadata using the authenticated client and abort signal", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ documents: [record] })
    );
    const signal = new AbortController().signal;
    await expect(fetchAssessmentDocuments("1", 7, signal)).resolves.toEqual([
      record,
    ]);
    expect(authenticatedFetch).toHaveBeenCalledWith(
      "/api/auths/1/clinical-assessments/7/documents",
      { signal }
    );
  });

  it("rejects metadata belonging to a different authorization or assessment", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ documents: [{ ...record, auth_id: 2 }] })
    );
    await expect(fetchAssessmentDocuments("1", 7)).rejects.toThrow(
      "Invalid assessment document response"
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ documents: [{ ...record, assessment_id: 8 }] })
    );
    await expect(fetchAssessmentDocuments("1", 7)).rejects.toThrow(
      "Invalid assessment document response"
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ documents: [{ ...record, document_type: "other" }] })
    );
    await expect(fetchAssessmentDocuments("1", 7)).rejects.toThrow(
      "Invalid assessment document response"
    );
  });

  it("uploads raw PDF bytes with the existing query parameters", async () => {
    const file = new File(["%PDF-1.7"], "sample.pdf", {
      type: "application/pdf",
    });
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse(record, 201)
    );
    await expect(uploadAssessmentDocument("1", 7, file)).resolves.toEqual(
      record
    );
    expect(authenticatedFetch).toHaveBeenCalledWith(
      "/api/auths/1/clinical-assessments/7/documents?filename=sample.pdf",
      {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: file,
      }
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ ...record, auth_id: 2 }, 201)
    );
    await expect(uploadAssessmentDocument("1", 7, file)).rejects.toThrow(
      "Invalid assessment document response"
    );
  });

  it("requires a matching deletion confirmation response", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ deleted: true, id: 5 })
    );
    await expect(deleteAssessmentDocument("1", 7, 5)).resolves.toBeUndefined();
    expect(authenticatedFetch).toHaveBeenCalledWith(
      "/api/auths/1/clinical-assessments/7/documents/5",
      { method: "DELETE" }
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ deleted: true, id: 6 })
    );
    await expect(deleteAssessmentDocument("1", 7, 5)).rejects.toThrow(
      "Invalid assessment document deletion response"
    );
  });

  it("rejects mismatched record references and non-PDF download responses", async () => {
    await expect(downloadAssessmentDocument("2", 7, record)).rejects.toThrow(
      "Invalid assessment document reference"
    );
    await expect(downloadAssessmentDocument("1", 8, record)).rejects.toThrow(
      "Invalid assessment document reference"
    );
    expect(authenticatedFetch).not.toHaveBeenCalled();
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ unexpected: true })
    );
    await expect(downloadAssessmentDocument("1", 7, record)).rejects.toThrow(
      "Invalid assessment PDF response"
    );
  });

  it("does not start a browser download if the request was cancelled while reading the PDF", async () => {
    const controller = new AbortController();
    const response = new Response("%PDF-1.7", {
      headers: { "Content-Type": "application/pdf" },
    });
    vi.spyOn(response, "blob").mockImplementation(async () => {
      controller.abort();
      return new Blob(["%PDF-1.7"], { type: "application/pdf" });
    });
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(response);
    await expect(
      downloadAssessmentDocument("1", 7, record, controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("downloads the PDF using its recorded filename and releases the object URL", async () => {
    const createObjectURL = vi.fn(() => "blob:synthetic-document");
    const revokeObjectURL = vi.fn();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("sample.pdf");
        expect(this.getAttribute("href")).toBe("blob:synthetic-document");
      });
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      }
    );
    try {
      vi.mocked(authenticatedFetch).mockResolvedValueOnce(
        new Response("%PDF-1.7", {
          headers: { "Content-Type": "application/pdf" },
        })
      );
      await downloadAssessmentDocument("1", 7, record);
      expect(click).toHaveBeenCalledTimes(1);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:synthetic-document");
      expect(document.querySelector('a[download="sample.pdf"]')).toBeNull();
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe("assessment PDF memory retrieval", () => {
  function pdfResponse(body = "%PDF-1.7") {
    return new Response(body, {
      headers: { "Content-Type": "application/pdf" },
    });
  }

  it("retrieves bytes without an object URL or browser download", async () => {
    const controller = new AbortController();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    try {
      vi.mocked(authenticatedFetch).mockResolvedValueOnce(pdfResponse());
      const bytes = await fetchAssessmentPdf("1", 7, record, controller.signal);
      expect(Array.from(bytes)).toEqual(
        Array.from(new TextEncoder().encode("%PDF-1.7"))
      );
      expect(authenticatedFetch).toHaveBeenCalledWith(
        "/api/auths/1/clinical-assessments/7/documents/5/pdf",
        { signal: controller.signal, cache: "no-store", redirect: "error" }
      );
      expect(click).not.toHaveBeenCalled();
      expect(document.querySelector("a[download]")).toBeNull();
    } finally {
      click.mockRestore();
    }
  });

  it("rejects invalid references and oversized metadata before requesting bytes", async () => {
    await expect(fetchAssessmentPdf("2", 7, record)).rejects.toThrow(
      "Invalid assessment document reference"
    );
    await expect(fetchAssessmentPdf("1", 8, record)).rejects.toThrow(
      "Invalid assessment document reference"
    );
    for (const size of [0, 4, -1, 8.5, 10 * 1024 * 1024 + 1]) {
      await expect(
        fetchAssessmentPdf("1", 7, { ...record, file_size_bytes: size })
      ).rejects.toThrow("Invalid assessment PDF size");
    }
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  it("rejects an unsuccessful response or non-PDF content type", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      new Response(null, { status: 403 })
    );
    await expect(fetchAssessmentPdf("1", 7, record)).rejects.toThrow(
      "Unable to retrieve assessment PDF"
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ unexpected: true })
    );
    await expect(fetchAssessmentPdf("1", 7, record)).rejects.toThrow(
      "Unable to retrieve assessment PDF"
    );
  });

  it("rejects a truncated response or bytes exceeding the recorded size", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(pdfResponse("%PDF-1"));
    await expect(fetchAssessmentPdf("1", 7, record)).rejects.toThrow(
      "Invalid assessment PDF size"
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      pdfResponse("%PDF-1.70")
    );
    await expect(fetchAssessmentPdf("1", 7, record)).rejects.toThrow(
      "Invalid assessment PDF size"
    );
  });

  it("rejects a non-PDF signature despite a PDF content type", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      pdfResponse("not pdf!")
    );
    await expect(fetchAssessmentPdf("1", 7, record)).rejects.toThrow(
      "Invalid assessment PDF header"
    );
  });

  it("rejects an already cancelled request without accessing the API", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchAssessmentPdf("1", 7, record, controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  it("cancels an unfinished response stream when the viewer closes", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode("%PDF-"));
        },
        cancel,
      }),
      { headers: { "Content-Type": "application/pdf" } }
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(response);
    const result = fetchAssessmentPdf("1", 7, record, controller.signal);
    await vi.waitFor(() => expect(response.body?.locked).toBe(true));
    const rejected = expect(result).rejects.toMatchObject({
      name: "AbortError",
    });
    controller.abort();
    await rejected;
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(response.body?.locked).toBe(false);
  });
});
