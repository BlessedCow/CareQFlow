import { describe, expect, it } from "vitest";
import { makeAuthorization } from "../../calendar/__tests__/fixtures";
import { authorizationIssues } from "../authorizationQuality";

describe("authorization quality", () => {
  it("permits incomplete follow-ups while pending and accepts same-day coverage", () => {
    expect(authorizationIssues(makeAuthorization({
      authEndDate: "2026-09-01", p2pOutcome: "Pending", appealOutcome: "Submitted",
    }))).toEqual([]);
  });

  it("identifies calendar errors, reversed periods and incomplete decisions", () => {
    const auth = makeAuthorization({
      dateOfBirth: "2025-02-29",
      authEndDate: "2026-08-31",
      appealOutcome: "Upheld",
      retroReviewedFrom: "2026-09-01",
      deniedDays: 4,
    });
    expect(authorizationIssues(auth)).toEqual([
      "Invalid date of birth",
      "Authorization end precedes authorization start",
      "Incomplete retrospective review period",
      "Appeal decision needs both a date and an outcome",
      "Allocated days exceed requested days",
    ]);
    expect(auth.approvedDays).toBe(6);
  });
});
