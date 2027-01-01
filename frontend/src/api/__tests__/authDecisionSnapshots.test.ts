import { beforeEach, describe, expect, it, vi } from "vitest";

import { authenticatedFetch } from "../client";
import { fetchAuthDecisionSnapshots } from "../authDecisionSnapshots";

vi.mock("../client", () => ({
  API_BASE_URL: "http://localhost:8000",
  authenticatedFetch: vi.fn(),
}));

const mockedAuthenticatedFetch = vi.mocked(authenticatedFetch);

describe("authorization decision snapshots API", () => {
  beforeEach(() => {
    mockedAuthenticatedFetch.mockReset();
  });

  it("loads decision snapshots for an authorization", async () => {
    mockedAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          snapshots: [
            {
              id: 10,
              auth_id: 42,
              outcome: "Denied",
            },
          ],
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
          },
        }
      )
    );

    const controller = new AbortController();
    const snapshots = await fetchAuthDecisionSnapshots("42", controller.signal);

    expect(snapshots).toEqual([
      {
        id: 10,
        auth_id: 42,
        outcome: "Denied",
      },
    ]);

    expect(mockedAuthenticatedFetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/auths/42/decision-snapshots",
      { signal: controller.signal, cache: "no-store" }
    );
  });

  it("keeps a zero score and isolates malformed evidence without losing other decisions", async () => {
    const evidence = {
      origin: "captured", assessment_state: "matches", assessment_id: 3, assessment_event_id: null,
      source: "manual", assessed_at: "2025-04-01", instrument: "PHQ-9", instrument_version: null,
      scoring_method: null, score: 0, age_days: 0, previous_score: null, previous_score_calculated: false,
      change: null, trend: null, count: 1, minimum: 0, maximum: 0, matching_time_count: 1, documents: [],
    };
    const snapshots = [
      { id: 1, auth_id: 42, clinical_evidence: evidence },
      { id: 2, auth_id: 42, clinical_evidence: { ...evidence, documents: [{ id: -1, still_linked: true }] } },
      { id: 3, auth_id: 42, clinical_evidence: { ...evidence, origin: "no_score" } },
      { id: 4, auth_id: 42, clinical_evidence: { ...evidence, source_changes: { score: 5 } } },
      { id: 5, auth_id: 42, clinical_evidence: { ...evidence, added_document_ids: [2, 2] } },
      { id: 6, auth_id: 42, clinical_evidence: {
        ...evidence, assessment_state: "modified", source_changes: { score: "bad" },
      } },
    ];
    mockedAuthenticatedFetch.mockResolvedValue(new Response(JSON.stringify({ snapshots })));
    const result = await fetchAuthDecisionSnapshots("42");
    expect(result.map((item) => item.clinical_evidence)).toEqual([evidence, null, null, null, null, null]);
  });

  it("returns the backend detail when loading fails", async () => {
    mockedAuthenticatedFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: "Auth record not found.",
        }),
        {
          status: 404,
          headers: {
            "Content-Type": "application/json",
          },
        }
      )
    );

    await expect(fetchAuthDecisionSnapshots("42")).rejects.toThrow(
      "Auth record not found."
    );
  });
  it.each([
    ["missing list", {}],
    ["different authorization", { snapshots: [{ id: 10, auth_id: 43 }] }],
    ["invalid decision ID", { snapshots: [{ id: 0, auth_id: 42 }] }],
    ["duplicate IDs", { snapshots: [{ id: 10, auth_id: 42 }, { id: 10, auth_id: 42 }] }],
  ])("rejects an invalid response: %s", async (_label, payload) => {
    mockedAuthenticatedFetch.mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    await expect(fetchAuthDecisionSnapshots("42")).rejects.toThrow("Invalid decision history response.");
  });
});
