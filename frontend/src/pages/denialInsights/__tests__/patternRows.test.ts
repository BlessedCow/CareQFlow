import { describe, expect, it } from "vitest";
import type { DenialInsightsEvaluation, DenialInsightsGroup, DenialInsightsResponse } from "../../../api/denialInsights";
import { getPatternRows } from "../patternRows";

const group = (payer: string, count: number, rate: number | null): DenialInsightsGroup => ({
  dimensions: { insurance: payer }, decision_count: count, approved_count: 0,
  partial_count: 0, denied_count: 0, adverse_count: 0, unclassified_count: 0,
  observed_denial_rate: rate, observed_partial_rate: null, observed_adverse_rate: rate,
  requested_days: 0, approved_days: 0, denied_days: 0, sample_state: "preliminary",
});

const evaluation = (payer: string, triggered: boolean): DenialInsightsEvaluation => ({
  dimensions: { insurance: payer }, triggered, decision_count: 0,
  baseline_decision_count: 0, observed_denial_rate: null, baseline_denial_rate: null,
  absolute_rate_difference: null, relative_rate_increase: null, minimum_sample_size: 5,
  minimum_denial_rate: 0.2, minimum_relative_increase: 0.25, reason: payer,
  evidence_strength: { score: 0, level: "Insufficient", sample_size: 0, baseline_sample_size: 0, wilson_95_interval: null },
});

const metrics = { eligible_count: 0, initiated_count: 0, pending_count: 0, resolved_count: 0,
  approved_count: 0, denied_count: 0, upheld_count: 0, overturned_count: 0,
  partially_approved_count: 0, overturn_rate: null };
const result: DenialInsightsResponse = {
  dimensions: ["insurance"], filters: {}, baseline_filters: {}, start_at: null, end_at: null,
  summary: group("All", 20, 0.5), baseline: group("All", 20, 0.5),
  follow_up_metrics: { p2p: metrics, appeal: metrics, retro: metrics }, retro_root_metrics: group("All", 0, null),
  groups: [group("Payer A", 10, 0.2), group("Payer B", 5, 0.8), group("Payer C", 5, null)],
  evaluations: [evaluation("Payer B", true), evaluation("Payer A", false)],
};

describe("observed pattern rows", () => {
  it("matches evaluations by dimension values rather than array position", () => {
    const rows = getPatternRows(result, "", "default", false);
    expect(rows[0].evaluation?.reason).toBe("Payer A");
    expect(rows[1].evaluation?.reason).toBe("Payer B");
    expect(rows[2].evaluation).toBeUndefined();
  });

  it("sorts rates with missing values last without mutating the original groups", () => {
    const rows = getPatternRows(result, "", "denial", false);
    expect(rows.map((row) => row.group.dimensions.insurance)).toEqual(["Payer B", "Payer A", "Payer C"]);
    expect(result.groups[0].dimensions.insurance).toBe("Payer A");
  });

  it("combines display search and flagged filters without changing the cohort", () => {
    expect(getPatternRows(result, "payer", "sample", true).map((row) => row.group.dimensions.insurance)).toEqual(["Payer B"]);
    expect(getPatternRows(result, "payer a", "default", true)).toEqual([]);
    expect(result.summary.decision_count).toBe(20);
  });
});
