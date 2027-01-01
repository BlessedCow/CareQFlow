import { API_BASE_URL, authenticatedFetch } from "./client";

export type DenialInsightsDimension =
  | "facility"
  | "insurance"
  | "insurance_plan"
  | "loc"
  | "auth_type"
  | "outcome"
  | "denial_reason_category"
  | "denial_source"
  | "source"
  | "days_at_current_loc"
  | "total_treatment_days"
  | "clinical_context_origin"
  | "clinical_instrument"
  | "clinical_latest_score"
  | "clinical_score_age_days"
  | "clinical_score_change"
  | "clinical_score_trend"
  | "clinical_assessment_count"
  | "clinical_min_score"
  | "clinical_max_score";

export interface DenialInsightsSummary {
  decision_count: number;
  approved_count: number;
  partial_count: number;
  denied_count: number;
  adverse_count: number;
  unclassified_count: number;
  observed_denial_rate: number | null;
  observed_partial_rate: number | null;
  observed_adverse_rate: number | null;
  requested_days: number;
  approved_days: number;
  denied_days: number;
}

export interface FollowUpMetricSummary {
  eligible_count: number;
  initiated_count: number;
  pending_count: number;
  resolved_count: number;
  approved_count: number;
  denied_count: number;
  upheld_count: number;
  overturned_count: number;
  partially_approved_count: number;
  overturn_rate: number | null;
  resolution_rate?: number | null;
  timed_count?: number;
  median_days_from_decision?: number | null;
  appeal_paths?: Record<"direct" | "after_p2p" | "unknown", {
    resolved_count: number;
    overturned_count: number;
  }> | null;
}

export interface DenialInsightsFollowUpMetrics {
  p2p: FollowUpMetricSummary;
  appeal: FollowUpMetricSummary;
  retro: FollowUpMetricSummary;
}

export interface DenialInsightsGroup extends DenialInsightsSummary {
  dimensions: Record<string, string>;
  sample_state: "insufficient" | "preliminary" | "standard";
}

export interface EvidenceStrengthCalculation {
  version: string;
  sample_strength: {
    points: number;
    maximum_points: number;
    effective_sample_size: number;
    standard_sample_size: number;
  };
  baseline_separation: {
    points: number;
    maximum_points: number;
    absolute_rate_difference: number | null;
    full_points_difference: number;
  };
  rate_stability: {
    points: number;
    maximum_points: number;
    wilson_interval_width: number | null;
  };
  data_completeness: {
    points: number;
    maximum_points: number;
    ratio: number;
  };
  uncapped_score: number;
  sample_cap: number;
  final_score: number;
}

export interface EvidenceStrength {
  score: number;
  level: string;
  sample_size: number;
  baseline_sample_size: number;
  wilson_95_interval: {
    lower: number;
    upper: number;
  } | null;
  calculation?: EvidenceStrengthCalculation;
}

export interface DenialInsightsEvaluation {
  triggered: boolean;
  dimensions: Record<string, string>;
  decision_count: number;
  baseline_decision_count: number;
  observed_denial_rate: number | null;
  baseline_denial_rate: number | null;
  absolute_rate_difference: number | null;
  relative_rate_increase: number | null;
  minimum_sample_size: number;
  minimum_denial_rate: number;
  minimum_relative_increase: number;
  reason: string;
  evidence_strength: EvidenceStrength;
}

export type ComparisonAxis = "payer" | "plan" | "facility" | "payer_facility";

export interface DecisionQuality {
  decision_count: number;
  flagged_count: number;
  issues: Record<string, number>;
  evidence: Record<string, number>;
}

export interface DecisionComparison {
  names: string[];
  review: string;
  loc: string;
  summary: DenialInsightsSummary;
  classified_count: number;
  sample_state: string;
  interval: [number, number] | null;
  peer_count: number;
  peer_denied: number;
  peer_rate: number | null;
  difference_points: number | null;
  denial_categories: Record<string, number>;
  duration: {
    valid_count: number;
    grant_count: number;
    requested_days: number;
    approved_days: number;
    denied_days: number;
    mean_granted_days: number | null;
    median_granted_days: number | null;
    min_granted_days: number | null;
    max_granted_days: number | null;
    approved_day_share: number | null;
    grant_sample_state: string;
    peer_grant_count: number;
    peer_mean_granted_days: number | null;
    difference_days: number | null;
  };
  quality: DecisionQuality;
  follow_ups: Pick<DenialInsightsFollowUpMetrics, "p2p" | "appeal">;
}

export type ComparisonChoice = ComparisonAxis | "p2p_reviewer";

export interface ReviewerOutcome {
  payer: string;
  review_type: string;
  loc: string;
  reviewer: string | null;
  resolved_count: number;
  overturned_count: number;
  upheld_count: number;
  other_count: number;
  overturn_rate: number;
  sample_state: "insufficient" | "preliminary" | "standard";
}

export interface DenialInsightsResponse {
  reviewer_outcomes?: ReviewerOutcome[] | null;
  quality?: DecisionQuality;
  comparisons?: DecisionComparison[] | null;
  dimensions: string[];
  filters: Record<string, string>;
  baseline_filters: Record<string, string>;
  start_at: string | null;
  end_at: string | null;
  summary: DenialInsightsSummary;
  follow_up_metrics: DenialInsightsFollowUpMetrics;
  retro_root_metrics: DenialInsightsSummary;
  baseline: DenialInsightsGroup;
  groups: DenialInsightsGroup[];
  evaluations: DenialInsightsEvaluation[];
}

export interface DenialInsightsQuery {
  compare_by?: ComparisonChoice;
  dimensions: DenialInsightsDimension[];
  filters?: Record<string, string>;
  baseline_filters?: Record<string, string>;
  start_at?: string | null;
  end_at?: string | null;
  preliminary_minimum?: number;
  standard_minimum?: number;
  rule_thresholds?: {
    minimum_sample_size?: number;
    minimum_denial_rate?: number;
    minimum_relative_increase?: number;
  };
  include_evidence_calculation?: boolean;
}

export async function fetchDenialInsights(
  payload: DenialInsightsQuery,
  signal?: AbortSignal
): Promise<DenialInsightsResponse> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/denial-insights/query`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal,
    }
  );

  if (!response.ok) {
    let message = "Unable to load denial insights.";

    try {
      const data = (await response.json()) as {
        detail?: string;
      };

      if (data.detail) {
        message = data.detail;
      }
    } catch {
      // Keep the generic message when the response is not JSON.
    }

    throw new Error(message);
  }

  return (await response.json()) as DenialInsightsResponse;
}
