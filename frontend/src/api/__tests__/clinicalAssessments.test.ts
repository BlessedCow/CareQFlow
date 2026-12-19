import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../client";
import {
  fetchClinicalAssessmentCatalog,
} from "../clinicalAssessmentCatalog";
import {
  fetchClinicalAssessments,
  createClinicalAssessment,
  createClinicalAssessmentWithDocument,
  updateClinicalAssessment,
  deleteClinicalAssessment,
  ClinicalAssessmentMutationError,
  type ClinicalAssessmentPayload,
  type ClinicalAssessmentRecord,
} from "../clinicalAssessments";

vi.mock("../client", () => ({
  API_BASE_URL: "http://localhost:8000",
  authenticatedFetch: vi.fn(),
}));

const mockFetch = vi.mocked(authenticatedFetch);
const record: ClinicalAssessmentRecord = {
  id: 1,
  auth_id: 42,
  auth_event_id: null,
  instrument: "PHQ-9",
  score: 0,
  assessed_at: "2026-12-01T09:00:00+00:00",
  loc: null,
  source: "manual",
  created_at: "2026-12-01T09:00:00+00:00",
  updated_at: "2026-12-01T09:00:00+00:00",
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("clinical assessments API", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("uses the authenticated authorization-scoped endpoint and preserves recorded scores", async () => {
    const controller = new AbortController();
    mockFetch.mockResolvedValue(jsonResponse({ assessments: [record] }));
    await expect(
      fetchClinicalAssessments("42", controller.signal)
    ).resolves.toEqual([record]);
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/auths/42/clinical-assessments",
      { signal: controller.signal }
    );
  });

  it("returns an empty list for an authorization without assessments", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ assessments: [] }));
    await expect(fetchClinicalAssessments("42")).resolves.toEqual([]);
  });

  it("rejects unsuccessful requests", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ detail: "Forbidden" }, 403));
    await expect(fetchClinicalAssessments("42")).rejects.toThrow(
      "Unable to load clinical assessments."
    );
  });

  it("rejects responses with missing lists or records from another authorization", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({}));
    await expect(fetchClinicalAssessments("42")).rejects.toThrow(
      "Invalid clinical assessment response."
    );
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ assessments: [{ ...record, auth_id: 43 }] })
    );
    await expect(fetchClinicalAssessments("42")).rejects.toThrow(
      "Invalid clinical assessment response."
    );
  });
});

const payload: ClinicalAssessmentPayload = {
  instrument: "PHQ-9",
  score: 0,
  assessed_at: "2026-12-01",
  loc: null,
  source: "manual",
  auth_event_id: null,
};

describe("clinical assessment mutations", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("posts a scoped assessment without converting a date or zero score", async () => {
    mockFetch.mockResolvedValue(jsonResponse(record, 201));
    await expect(createClinicalAssessment("42", payload)).resolves.toEqual(
      record
    );
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/auths/42/clinical-assessments",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
  });

  it("posts the assessment and PDF in one authenticated request", async () => {
    mockFetch.mockResolvedValue(jsonResponse(record, 201));
    const file = new File(["%PDF-1.7"], "evidence.pdf", { type: "application/pdf" });
    const controller = new AbortController();

    await expect(
      createClinicalAssessmentWithDocument("42", payload, file, controller.signal)
    ).resolves.toEqual(record);

    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      "http://localhost:8000/api/auths/42/clinical-assessments/with-document",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assessment: payload,
          filename: "evidence.pdf",
          pdf_base64: btoa("%PDF-1.7"),
        }),
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      }
    );
  });

  it("does not start an upload if cancelled while preparing the PDF", async () => {
    const file = new File(["%PDF-1.7"], "evidence.pdf", { type: "application/pdf" });
    const controller = new AbortController();
    const pending = createClinicalAssessmentWithDocument("42", payload, file, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("reports storage limit rejection without retrying the atomic upload", async () => {
    mockFetch.mockResolvedValue(jsonResponse({}, 413));
    const file = new File(["%PDF-1.7"], "evidence.pdf", { type: "application/pdf" });
    await expect(createClinicalAssessmentWithDocument("42", payload, file)).rejects.toMatchObject({
      status: 413,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("requires an explicit request to delete supporting documents together", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ deleted: true, id: 1 }));
    await deleteClinicalAssessment("42", 1, true);
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      "http://localhost:8000/api/auths/42/clinical-assessments/1?delete_documents=true",
      { method: "DELETE" }
    );
  });

  it("patches the specified assessment and explicitly clears optional fields", async () => {
    mockFetch.mockResolvedValue(jsonResponse(record));
    await expect(updateClinicalAssessment("42", 1, payload)).resolves.toEqual(
      record
    );
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/auths/42/clinical-assessments/1",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
  });

  it("deletes only the specified assessment and requires confirmation from the API", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ deleted: true, id: 1 }));
    await expect(deleteClinicalAssessment("42", 1)).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/auths/42/clinical-assessments/1",
      { method: "DELETE" }
    );
    mockFetch.mockResolvedValueOnce(jsonResponse({ deleted: true, id: 2 }));
    await expect(deleteClinicalAssessment("42", 1)).rejects.toThrow(
      "Invalid clinical assessment deletion response."
    );
  });

  it("rejects write responses for a different authorization or assessment", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ ...record, auth_id: 43 }, 201)
    );
    await expect(createClinicalAssessment("42", payload)).rejects.toThrow(
      "Invalid clinical assessment response."
    );
    mockFetch.mockResolvedValueOnce(jsonResponse({ ...record, id: 2 }));
    await expect(updateClinicalAssessment("42", 1, payload)).rejects.toThrow(
      "Invalid clinical assessment response."
    );
  });

  it.each([403, 409, 422])(
    "reports an explicit HTTP %s rejection without exposing server details",
    async (status) => {
      mockFetch.mockResolvedValue(
        jsonResponse({ detail: "Private response detail" }, status)
      );
      await expect(
        createClinicalAssessment("42", payload)
      ).rejects.toMatchObject({
        name: "Error",
        status,
        message: "Clinical assessment request was rejected.",
      });
      mockFetch.mockResolvedValue(jsonResponse({}, status));
      await expect(
        updateClinicalAssessment("42", 1, payload)
      ).rejects.toBeInstanceOf(ClinicalAssessmentMutationError);
    }
  );

  it("does not retry an uncertain write", async () => {
    mockFetch.mockResolvedValue(jsonResponse({}, 500));
    await expect(createClinicalAssessment("42", payload)).rejects.toThrow(
      "Unable to confirm clinical assessment operation."
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});




describe("clinical assessment instrument catalog API", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("retrieves registered instruments using the authenticated endpoint", async () => {
    const controller = new AbortController();

    mockFetch.mockResolvedValue(
      jsonResponse({
        instruments: [
          {
            instrument: "PHQ-9",
            category: "Depression",
            min_score: 0,
            max_score: 27,
            whole_number: true,
            version_required: false,
            version_options: [],
            aliases: [],
            score_bands: [],
            result_formats: [],
          },
        ],
      })
    );

    const instruments = await fetchClinicalAssessmentCatalog(
      controller.signal
    );

    expect(instruments[0].instrument).toBe("PHQ-9");

    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/auths/clinical-assessments/instruments",
      { signal: controller.signal }
    );
  });

  it("rejects unsuccessful catalog requests", async () => {
    mockFetch.mockResolvedValue(jsonResponse({}, 403));

    await expect(
      fetchClinicalAssessmentCatalog()
    ).rejects.toThrow(
      "Unable to load clinical assessment instruments."
    );
  });

  it("rejects malformed catalog responses", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        instruments: [{ instrument: "PHQ-9" }],
      })
    );

    await expect(
      fetchClinicalAssessmentCatalog()
    ).rejects.toThrow(
      "Invalid clinical assessment instrument catalog."
    );
  });
});

describe("Optional withdrawal component definitions", () => {
  const component = {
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
  };

  const instrument = {
    instrument: "COWS",
    category: "Withdrawal",
    min_score: 0,
    max_score: 48,
    whole_number: true,
    version_required: false,
    version_options: [],
    aliases: [],
    score_bands: [],
    result_formats: [],
    optional_components: [component],
  };

  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("preserves optional components and permitted discrete scores", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ instruments: [instrument] }));
    await expect(fetchClinicalAssessmentCatalog()).resolves.toEqual([instrument]);
  });

  it.each([
    { ...component, allowed_scores: [0, 5] },
    { ...component, allowed_scores: ["0"] },
    { ...component, required: true },
  ])("rejects invalid optional component definitions", async (invalidComponent) => {
    mockFetch.mockResolvedValue(jsonResponse({
      instruments: [{ ...instrument, optional_components: [invalidComponent] }],
    }));
    await expect(fetchClinicalAssessmentCatalog()).rejects.toThrow(
      "Invalid clinical assessment instrument catalog."
    );
  });
});
