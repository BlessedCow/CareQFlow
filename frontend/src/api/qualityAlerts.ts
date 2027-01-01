import { API_BASE_URL, authenticatedFetch } from "./client";

export type ReviewReason = "known_exception" | "reviewed_no_action" | "tracked_elsewhere";
export type AlertStatus = "active" | "acknowledged" | "dismissed" | "resolved" | "reopened";
export interface QualityAlert {
  key: string;
  auth_id: number;
  assessment_id: number;
  issue: string;
  status: AlertStatus;
  reason: ReviewReason | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
}
export type QualityAlertChange = ({ key: string; keys?: never } | { keys: string[]; key?: never }) & {
  action: "acknowledge" | "dismiss" | "restore";
  reason?: ReviewReason;
}

export async function reviewQualityAlerts(change?: QualityAlertChange, signal?: AbortSignal): Promise<QualityAlert[]> {
  const response = await authenticatedFetch(`${API_BASE_URL}/api/auths/quality-alerts/review`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change ?? null),
    cache: "no-store", signal,
  });
  if (!response.ok) throw new Error(response.status === 409
    ? "The alert changed. Refresh the alerts before trying again."
    : "Unable to review authorization data quality alerts.");
  const data = await response.json() as { alerts?: QualityAlert[] };
  if (!Array.isArray(data.alerts) || data.alerts.some(row => !row ||
    !/^[a-f0-9]{64}$/.test(row.key) || !Number.isSafeInteger(row.auth_id) ||
    !Number.isSafeInteger(row.assessment_id) || typeof row.issue !== "string" ||
    !["active", "acknowledged", "dismissed", "resolved", "reopened"].includes(row.status))) {
    throw new Error("Invalid quality alert response.");
  }
  return data.alerts;
}
