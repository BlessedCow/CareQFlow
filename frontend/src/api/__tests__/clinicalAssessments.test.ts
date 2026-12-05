import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "../client";
import {
  fetchClinicalAssessments,
  createClinicalAssessment,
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
