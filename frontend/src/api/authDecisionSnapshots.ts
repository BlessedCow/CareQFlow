import { API_BASE_URL, authenticatedFetch } from "./client";

export interface DecisionClinicalEvidence {
  origin: "captured" | "no_score" | "reconstructed";
  assessment_state: "matches" | "modified" | "deleted" | null;
  saved_updated_at?: string | null;
  source_changes?: Partial<Record<
    "updated_at" | "assessment_event_id" | "assessed_at" | "instrument" |
    "instrument_version" | "scoring_method" | "score" | "source",
    string | number | null
  >> | null;
  added_document_ids?: number[] | null;
  assessment_id: number | null;
  assessment_event_id: number | null;
  source: "manual" | "imported" | "timeline" | "other" | null;
  assessed_at: string | null;
  instrument: string | null;
  instrument_version: string | null;
  scoring_method: string | null;
  score: number | null;
  age_days: number | null;
  previous_score: number | null;
  previous_score_calculated: boolean;
  change: number | null;
  trend: "increasing" | "decreasing" | "stable" | null;
  count: number;
  minimum: number | null;
  maximum: number | null;
  matching_time_count: number | null;
  documents: Array<{ id: number; still_linked: boolean }> | null;
}

function validEvidence(evidence: DecisionClinicalEvidence): boolean {
  const positiveId = (id: number | null) => id !== null && Number.isSafeInteger(id) && id > 0;
  const { origin, assessment_state: state, count, documents } = evidence;
  if (
    !["captured", "no_score", "reconstructed"].includes(origin) ||
    !Number.isSafeInteger(count) || count < 0 ||
    (origin === "captured"
      ? !state || !["matches", "modified", "deleted"].includes(state)
      : state !== null) ||
    (documents !== null && (
      origin !== "captured" || !Array.isArray(documents) ||
      documents.some((doc) => !doc || !positiveId(doc.id) || typeof doc.still_linked !== "boolean")
    ))
  ) return false;

  const { source_changes: changes, added_document_ids: added, saved_updated_at: updated } = evidence;
  if (updated != null && (origin !== "captured" || typeof updated !== "string")) return false;
  if (changes != null) {
    if (origin !== "captured" || state === "deleted" || typeof changes !== "object" ||
        Array.isArray(changes) || (Object.keys(changes).length > 0) !== (state === "modified")) return false;
    for (const [key, value] of Object.entries(changes)) {
      switch (key) {
        case "score":
          if (value !== null && !Number.isFinite(value)) return false;
          break;
        case "assessment_event_id":
          if (value !== null && (typeof value !== "number" || !positiveId(value))) return false;
          break;
        case "source":
          if (typeof value !== "string" || !["manual", "imported", "timeline", "other"].includes(value)) return false;
          break;
        case "instrument_version":
        case "scoring_method":
          if (value !== null && typeof value !== "string") return false;
          break;
        case "updated_at":
        case "assessed_at":
        case "instrument":
          if (typeof value !== "string") return false;
          break;
        default:
          return false;
      }
    }
  }
  if (added != null && (
    documents === null || state === "deleted" || !Array.isArray(added) ||
    new Set(added).size !== added.length ||
    added.some((id) => !positiveId(id) || documents.some((doc) => doc.id === id))
  )) return false;

  if (count === 0) {
    return origin !== "captured" && evidence.assessment_id === null && evidence.score === null;
  }
  return origin !== "no_score" &&
    positiveId(evidence.assessment_id) &&
    (evidence.assessment_event_id === null || positiveId(evidence.assessment_event_id)) &&
    typeof evidence.instrument === "string" && !!evidence.instrument.trim() &&
    typeof evidence.assessed_at === "string" && !!evidence.assessed_at.trim() &&
    [evidence.instrument_version, evidence.scoring_method].every((v) => v === null || typeof v === "string") &&
    (evidence.source === null || ["manual", "imported", "timeline", "other"].includes(evidence.source)) &&
    evidence.age_days !== null && Number.isSafeInteger(evidence.age_days) && evidence.age_days >= 0 &&
    [evidence.score, evidence.minimum, evidence.maximum].every(Number.isFinite) &&
    typeof evidence.previous_score_calculated === "boolean" &&
    (evidence.matching_time_count === null ||
      (positiveId(evidence.matching_time_count) && evidence.matching_time_count <= count)) &&
    (count === 1
      ? evidence.previous_score === null && evidence.change === null && evidence.trend === null
      : Number.isFinite(evidence.previous_score) && Number.isFinite(evidence.change) &&
        evidence.trend !== null && ["increasing", "decreasing", "stable"].includes(evidence.trend));
}

export interface AuthDecisionSnapshot {
  quality_issues?: string[];
  clinical_evidence?: DecisionClinicalEvidence | null;
  id: number;
  auth_id: number;
  auth_event_id: number | null;
  facility: string;
  insurance: string | null;
  insurance_plan: string | null;
  loc: string;
  auth_type: string;
  outcome: string;
  requested_days: number;
  approved_days: number;
  denied_days: number;
  decision_at: string;
  denial_reason_category: string | null;
  denial_source: string | null;
  days_at_current_loc: number | null;
  total_treatment_days: number | null;
  source: string;
  snapshot_role: string;
  review_type: string;
  p2p_reviewer?: string | null;
  parent_snapshot_id: number | null;
  root_snapshot_id: number | null;
  follow_up_decision_at: string | null;
  reviewed_from: string | null;
  reviewed_to: string | null;
  reviewed_loc: string | null;
  retro_reason: string | null;
  context_derivation_version: number;
  context_provenance: string;
  created_at: string;
  updated_at: string;
}

interface AuthDecisionSnapshotListResponse {
  snapshots: AuthDecisionSnapshot[];
}

export async function fetchAuthDecisionSnapshots(
  authId: string,
  signal?: AbortSignal
): Promise<AuthDecisionSnapshot[]> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/auths/${encodeURIComponent(authId)}/decision-snapshots`,
    { signal, cache: "no-store" }
  );

  if (!response.ok) {
    let message = "Unable to load decision history.";

    try {
      const data = (await response.json()) as {
        detail?: string;
      };

      if (typeof data?.detail === "string" && data.detail) {
        message = data.detail;
      }
    } catch {
      // Keep the generic message when the response is not JSON.
    }

    throw new Error(message);
  }

  const data = (await response.json()) as AuthDecisionSnapshotListResponse;

  const seenIds = new Set<number>();
  if (!Array.isArray(data?.snapshots)) {
    throw new Error("Invalid decision history response.");
  }
  for (const snapshot of data.snapshots) {
    if (
      !snapshot ||
      String(snapshot.auth_id) !== authId ||
      !Number.isSafeInteger(snapshot.id) ||
      snapshot.id <= 0 ||
      (snapshot.p2p_reviewer != null && typeof snapshot.p2p_reviewer !== "string") ||
      seenIds.has(snapshot.id)
    ) {
      throw new Error("Invalid decision history response.");
    }
    if (snapshot.clinical_evidence != null && !validEvidence(snapshot.clinical_evidence)) {
      // Keep the decision visible without presenting an invalid score as historical evidence.
      snapshot.clinical_evidence = null;
    }
    seenIds.add(snapshot.id);
  }
  return data.snapshots;
}
