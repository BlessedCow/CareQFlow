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
