import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../client";
import {
  deleteAuthDocument,
  downloadAuthDocument,
  fetchAuthDocuments,
  uploadAuthDocument,
  type AuthDocumentRecord,
} from "../authDocuments";

vi.mock("../client", () => ({ API_BASE_URL: "", authenticatedFetch: vi.fn() }));

const record: AuthDocumentRecord = {
  id: 5,
  auth_id: 1,
  document_type: "approval_letter",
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

describe("authorization documents API", () => {
  it("fetches document metadata using the authenticated client and abort signal", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ documents: [record] })
    );
    const signal = new AbortController().signal;
    await expect(fetchAuthDocuments("1", signal)).resolves.toEqual([record]);
    expect(authenticatedFetch).toHaveBeenCalledWith("/api/auths/1/documents", {
      signal,
    });
  });

  it("rejects metadata belonging to a different authorization", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ documents: [{ ...record, auth_id: 2 }] })
    );
    await expect(fetchAuthDocuments("1")).rejects.toThrow(
      "Invalid authorization document response"
    );
  });

  it("uploads raw PDF bytes with the existing query parameters", async () => {
    const file = new File(["%PDF-1.7"], "sample.pdf", {
      type: "application/pdf",
    });
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse(record, 201)
    );
    await expect(
      uploadAuthDocument("1", "approval_letter", file)
    ).resolves.toEqual(record);
    expect(authenticatedFetch).toHaveBeenCalledWith(
      "/api/auths/1/documents?document_type=approval_letter&filename=sample.pdf",
      {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: file,
      }
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ ...record, auth_id: 2 }, 201)
    );
    await expect(
      uploadAuthDocument("1", "approval_letter", file)
    ).rejects.toThrow("Invalid authorization document response");
  });

  it("requires a matching deletion confirmation response", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ deleted: true, id: 5 })
    );
    await expect(deleteAuthDocument("1", 5)).resolves.toBeUndefined();
    expect(authenticatedFetch).toHaveBeenCalledWith(
      "/api/auths/1/documents/5",
      { method: "DELETE" }
    );
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ deleted: true, id: 6 })
    );
    await expect(deleteAuthDocument("1", 5)).rejects.toThrow(
      "Invalid authorization document deletion response"
    );
  });

  it("rejects mismatched record references and non-PDF download responses", async () => {
    await expect(downloadAuthDocument("2", record)).rejects.toThrow(
      "Invalid authorization document reference"
    );
    expect(authenticatedFetch).not.toHaveBeenCalled();
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ unexpected: true })
    );
    await expect(downloadAuthDocument("1", record)).rejects.toThrow(
      "Invalid authorization PDF response"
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
      downloadAuthDocument("1", record, controller.signal)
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
      await downloadAuthDocument("1", record);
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
