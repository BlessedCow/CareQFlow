import type { CreateAuthRequestPayload } from "../../api/authStatus";
import type { AuthRequest } from "../../types/auth";
import { parseDateOnly, parseDayCount } from "../../utils/authSchedule";

export interface DenialFormState {
  denialReasonCategory: string;
  deniedDays: string;
  denialDate: string;
  denialThroughDate: string;
  denialLevelOfCare: string;
  denialSource: string;
  denialReasonNotes: string;
  denialPreventionNotes: string;
}

export interface P2PFormState {
  p2pRequested: boolean;
  p2pScheduledAt: string;
  p2pDeadline: string;
  p2pDecidedAt: string;
  p2pOutcome: string;
  p2pReviewer: string;
  p2pNotes: string;
}

export interface AppealFormState {
  appealSubmitted: boolean;
  appealDeadline: string;
  appealDecidedAt: string;
  appealOutcome: string;
  appealNotes: string;
}

export interface RetroFormState {
  retroRequested: boolean;
  retroDeadline: string;
  retroDecidedAt: string;
  retroOutcome: string;
  retroNotes: string;
  retroReviewedFrom: string;
  retroReviewedTo: string;
  retroReviewedLoc: string;
  retroReason: string;
}

export const DENIAL_REASON_OPTIONS = [
  "",
  "Not Medically Necessary",
  "Insufficient Clinical Documentation",
  "Lack of Progress",
  "Detox Scores Too Low",
  "Lower LOC Recommended",
  "Downcertified to Lower LOC",
  "No Active Treatment Needs",
  "Administrative Issue",
  "Timely Filing / Late Submission",
  "Benefit Issue",
  "Other",
];

export const DENIAL_LEVEL_OF_CARE_OPTIONS = [
  "",
  "DTX",
  "RTC",
  "PHP",
  "IOP",
  "Other",
];

export const DENIAL_SOURCE_OPTIONS = [
  "",
  "Initial Auth",
  "Concurrent Auth",
  "Retro Auth",
  "Appeal",
  "Other",
];

export const P2P_OUTCOME_OPTIONS = [
  "",
  "Pending",
  "Approved",
  "Denied",
  "Upheld",
  "Overturned",
  "Withdrawn",
  "Other",
];

export const APPEAL_OUTCOME_OPTIONS = [
  "",
  "Pending",
  "Submitted",
  "Approved",
  "Denied",
  "Upheld",
  "Overturned",
  "Withdrawn",
  "Other",
];

export const RETRO_OUTCOME_OPTIONS = [
  "",
  "Pending",
  "Submitted",
  "Approved",
  "Denied",
  "Partially Approved",
  "Withdrawn",
  "Other",
];

export type FollowUpType = "Denial" | "P2P" | "Appeal" | "Retro Auth";

export interface FollowUpListItem {
  auth: AuthRequest;
  type: FollowUpType;
  dueDate: string;
  reason: string;
  outcome: string;
}

export function getDenialFormFromAuth(auth: AuthRequest): DenialFormState {
  return {
    denialReasonCategory: auth.denialReasonCategory ?? "",
    deniedDays: String(auth.deniedDays ?? 0),
    denialDate: auth.denialDate ?? "",
    denialThroughDate: auth.denialThroughDate ?? "",
    denialLevelOfCare: auth.denialLevelOfCare ?? "",
    denialSource: auth.denialSource ?? "",
    denialReasonNotes: auth.denialReasonNotes ?? "",
    denialPreventionNotes: auth.denialPreventionNotes ?? "",
  };
}

export function buildDenialPayload(
  form: DenialFormState,
  auth: AuthRequest
): Partial<CreateAuthRequestPayload> {
  return {
    ...(!hasDenialDetails(auth) || auth.status === "Denied" ? { status: "Denied" } : {}),
    denial_reason_category: form.denialReasonCategory,
    denied_days: parseDayCount(form.deniedDays) ?? 0,
    denial_date: form.denialDate,
    denial_through_date: form.denialThroughDate,
    denial_level_of_care: form.denialLevelOfCare,
    denial_source: form.denialSource,
    denial_reason_notes: form.denialReasonNotes,
    denial_prevention_notes: form.denialPreventionNotes,
  };
}

export function buildClearDenialPayload(auth: AuthRequest): Partial<CreateAuthRequestPayload> {
  return {
    ...(auth.status === "Denied" ? { status: "In Progress" } : {}),
    denial_reason_category: "",
    denied_days: 0,
    denial_date: "",
    denial_through_date: "",
    denial_level_of_care: "",
    denial_source: "",
    denial_reason_notes: "",
    denial_prevention_notes: "",
  };
}

export function getP2PFormFromAuth(auth: AuthRequest): P2PFormState {
  return {
    p2pRequested: Boolean(auth.p2pRequested),
    p2pScheduledAt: auth.p2pScheduledAt ?? "",
    p2pDeadline: auth.p2pDeadline ?? "",
    p2pDecidedAt: auth.p2pDecidedAt ?? "",
    p2pOutcome: auth.p2pOutcome ?? "",
    p2pReviewer: auth.p2pReviewer ?? "",
    p2pNotes: auth.p2pNotes ?? "",
  };
}

export function buildP2PPayload(
  form: P2PFormState
): Partial<CreateAuthRequestPayload> {
  return {
    p2p_requested: form.p2pRequested,
    p2p_scheduled_at: form.p2pScheduledAt,
    p2p_deadline: form.p2pDeadline,
    p2p_decided_at: form.p2pDecidedAt,
    p2p_outcome: form.p2pOutcome,
    p2p_reviewer: form.p2pReviewer,
    p2p_notes: form.p2pNotes,
  };
}

export function buildClearP2PPayload(): Partial<CreateAuthRequestPayload> {
  return {
    p2p_requested: false,
    p2p_scheduled_at: "",
    p2p_deadline: "",
    p2p_decided_at: "",
    p2p_outcome: "",
    p2p_reviewer: "",
    p2p_notes: "",
  };
}

export function getAppealFormFromAuth(auth: AuthRequest): AppealFormState {
  return {
    appealSubmitted: Boolean(auth.appealSubmitted),
    appealDeadline: auth.appealDeadline ?? "",
    appealDecidedAt: auth.appealDecidedAt ?? "",
    appealOutcome: auth.appealOutcome ?? "",
    appealNotes: auth.appealNotes ?? "",
  };
}

export function buildAppealPayload(
  form: AppealFormState
): Partial<CreateAuthRequestPayload> {
  return {
    appeal_submitted: form.appealSubmitted,
    appeal_deadline: form.appealDeadline,
    appeal_decided_at: form.appealDecidedAt,
    appeal_outcome: form.appealOutcome,
    appeal_notes: form.appealNotes,
  };
}

export function buildClearAppealPayload(): Partial<CreateAuthRequestPayload> {
  return {
    appeal_submitted: false,
    appeal_deadline: "",
    appeal_decided_at: "",
    appeal_outcome: "",
    appeal_notes: "",
  };
}

export function getRetroFormFromAuth(auth: AuthRequest): RetroFormState {
  return {
    retroRequested: Boolean(auth.retroRequested),
    retroDeadline: auth.retroDeadline ?? "",
    retroDecidedAt: auth.retroDecidedAt ?? "",
    retroOutcome: auth.retroOutcome ?? "",
    retroNotes: auth.retroNotes ?? "",
    retroReviewedFrom: auth.retroReviewedFrom ?? "",
    retroReviewedTo: auth.retroReviewedTo ?? "",
    retroReviewedLoc: auth.retroReviewedLoc ?? "",
    retroReason: auth.retroReason ?? "",
  };
}

export function buildRetroPayload(
  form: RetroFormState
): Partial<CreateAuthRequestPayload> {
  return {
    retro_requested: form.retroRequested,
    retro_deadline: form.retroDeadline,
    retro_decided_at: form.retroDecidedAt,
    retro_outcome: form.retroOutcome,
    retro_notes: form.retroNotes,
    retro_reviewed_from: form.retroReviewedFrom,
    retro_reviewed_to: form.retroReviewedTo,
    retro_reviewed_loc: form.retroReviewedLoc,
    retro_reason: form.retroReason,
  };
}

export function buildClearRetroPayload(): Partial<CreateAuthRequestPayload> {
  return {
    retro_requested: false,
    retro_deadline: "",
    retro_decided_at: "",
    retro_outcome: "",
    retro_notes: "",
    retro_reviewed_from: "",
    retro_reviewed_to: "",
    retro_reviewed_loc: "",
    retro_reason: "",
  };
}

// Operational tracking is distinct from immutable decision snapshots.
export const FOLLOW_UP_TYPES: readonly FollowUpType[] = ["Denial", "P2P", "Appeal", "Retro Auth"];

export function hasDenialDetails(auth: AuthRequest): boolean {
  return auth.status === "Denied" || Boolean(auth.denialReasonCategory || auth.denialDate ||
    auth.denialThroughDate || auth.denialLevelOfCare || auth.denialSource ||
    auth.denialReasonNotes || auth.denialPreventionNotes || auth.deniedDays);
}

const snapshotOutcomes = {
  P2P: ["Approved", "Denied", "Upheld", "Overturned"],
  Appeal: ["Approved", "Denied", "Upheld", "Overturned"],
  "Retro Auth": ["Approved", "Denied", "Partially Approved"],
} as const;

export function isDecisionOutcome(type: Exclude<FollowUpType, "Denial">, value: string): boolean {
  return (snapshotOutcomes[type] as readonly string[]).includes(value);
}

export function isResolved(item: FollowUpListItem): boolean {
  if (item.type === "Denial") {
    return !["Denied", "P2P", "Appealed"].includes(item.auth.status);
  }
  return item.outcome === "Withdrawn" || isDecisionOutcome(item.type, item.outcome);
}

function earliestDate(...values: (string | undefined)[]): string {
  return values.filter((value): value is string => !!value && parseDateOnly(value) !== null).sort()[0] ?? "";
}

export function getFollowUpItems(data: AuthRequest[]): FollowUpListItem[] {
  return data.filter((auth) => !auth.isVoided).flatMap((auth) => {
    const items: FollowUpListItem[] = [];
    if (hasDenialDetails(auth)) {
      items.push({ auth, type: "Denial", dueDate: auth.denialDate || auth.denialThroughDate || "",
        reason: auth.denialReasonCategory || "Denial recorded", outcome: auth.status });
    }
    if (auth.p2pRequested || auth.p2pScheduledAt || auth.p2pDeadline || auth.p2pDecidedAt || auth.p2pOutcome || auth.p2pReviewer || auth.p2pNotes || auth.status === "P2P") {
      items.push({ auth, type: "P2P", dueDate: earliestDate(auth.p2pScheduledAt?.slice(0, 10), auth.p2pDeadline),
        reason: auth.p2pRequested ? "P2P requested" : "P2P tracking", outcome: auth.p2pOutcome || "" });
    }
    if (auth.appealSubmitted || auth.appealDeadline || auth.appealDecidedAt || auth.appealOutcome || auth.appealNotes || auth.status === "Appealed") {
      items.push({ auth, type: "Appeal", dueDate: auth.appealDeadline || "",
        reason: auth.appealSubmitted ? "Appeal submitted" : "Appeal tracking", outcome: auth.appealOutcome || "" });
    }
    if (auth.retroRequested || auth.retroDeadline || auth.retroDecidedAt || auth.retroOutcome || auth.retroNotes || auth.retroReviewedFrom || auth.retroReviewedTo || auth.retroReviewedLoc || auth.retroReason || auth.authType?.toLowerCase() === "retro") {
      items.push({ auth, type: "Retro Auth", dueDate: auth.retroDeadline || "",
        reason: auth.retroRequested ? "Retro auth requested" : "Retro tracking", outcome: auth.retroOutcome || "" });
    }
    return items;
  }).sort((a, b) => Number(isResolved(a)) - Number(isResolved(b)) ||
    (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31"));
}

export function formatDate(value: string) {
  const date = parseDateOnly(value);
  return date ? date.toLocaleDateString(undefined, { timeZone: "UTC" }) : value || "Not set";
}

export function confirmClear(label: string) {
  return window.confirm(`Clear ${label} tracking details for this authorization? The synced timeline event may be removed. Recorded decision snapshots are not deleted by this action.`);
}

export function isOverdue(value: string, today = new Date()): boolean {
  const due = parseDateOnly(value);
  if (!due) return false;
  const localToday = `${String(today.getFullYear()).padStart(4,"0")}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
  return value < localToday;
}

export function isFollowUpOverdue(item: FollowUpListItem, today = new Date()): boolean {
  return item.type !== "Denial" && !isResolved(item) && isOverdue(item.dueDate, today);
}

export interface FollowUpDrafts {
  Denial: DenialFormState;
  P2P: P2PFormState;
  Appeal: AppealFormState;
  "Retro Auth": RetroFormState;
}

export function getFollowUpDrafts(auth: AuthRequest): FollowUpDrafts {
  return { Denial: getDenialFormFromAuth(auth), P2P: getP2PFormFromAuth(auth),
    Appeal: getAppealFormFromAuth(auth), "Retro Auth": getRetroFormFromAuth(auth) };
}

export function buildFollowUpPayload(type: FollowUpType, drafts: FollowUpDrafts, auth: AuthRequest): Partial<CreateAuthRequestPayload> {
  switch (type) {
    case "Denial": return buildDenialPayload(drafts.Denial, auth);
    case "P2P": return buildP2PPayload(drafts.P2P);
    case "Appeal": return buildAppealPayload(drafts.Appeal);
    case "Retro Auth": return buildRetroPayload(drafts["Retro Auth"]);
  }
}

export function buildClearFollowUpPayload(type: FollowUpType, auth: AuthRequest): Partial<CreateAuthRequestPayload> {
  switch (type) {
    case "Denial": return buildClearDenialPayload(auth);
    case "P2P": return buildClearP2PPayload();
    case "Appeal": return buildClearAppealPayload();
    case "Retro Auth": return buildClearRetroPayload();
  }
}

export function validateFollowUp(type: FollowUpType, drafts: FollowUpDrafts): string | null {
  const invalidDate = (value: string) => !!value && !parseDateOnly(value);
  switch (type) {
    case "Denial": {
      const f = drafts.Denial;
      if (parseDayCount(f.deniedDays) === null) return "Denied days must be a non-negative whole number.";
      if (invalidDate(f.denialDate) || invalidDate(f.denialThroughDate)) return "Enter valid denial dates.";
      // Issuance date and denied service dates describe different facts.
      return null;
    }
    case "P2P": {
      const f = drafts.P2P;
      if (f.p2pScheduledAt && (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.test(f.p2pScheduledAt) || invalidDate(f.p2pScheduledAt.slice(0,10)))) return "Enter a valid P2P appointment date and time.";
      if (invalidDate(f.p2pDeadline) || invalidDate(f.p2pDecidedAt)) return "Enter valid P2P dates.";
      if (isDecisionOutcome(type, f.p2pOutcome) && !f.p2pDecidedAt) return "Enter the P2P decision date to record the outcome in decision history.";
      return null;
    }
    case "Appeal": {
      const f = drafts.Appeal;
      if (invalidDate(f.appealDeadline) || invalidDate(f.appealDecidedAt)) return "Enter valid appeal dates.";
      if (isDecisionOutcome(type, f.appealOutcome) && !f.appealDecidedAt) return "Enter the appeal decision date to record the outcome in decision history.";
      return null;
    }
    case "Retro Auth": {
      const f = drafts["Retro Auth"];
      if ([f.retroDeadline,f.retroDecidedAt,f.retroReviewedFrom,f.retroReviewedTo].some(invalidDate)) return "Enter valid retro authorization dates.";
      if (f.retroReviewedFrom && f.retroReviewedTo && f.retroReviewedTo < f.retroReviewedFrom) return "Reviewed through date cannot precede the reviewed from date.";
      if (isDecisionOutcome(type, f.retroOutcome)) {
        if (!f.retroDecidedAt) return "Enter the retro decision date.";
        if (![f.retroReviewedFrom,f.retroReviewedTo,f.retroReviewedLoc,f.retroReason].every((value) => value.trim())) return "Record the reviewed service dates, level of care and retro reason before saving a retro decision.";
      }
      return null;
    }
  }
}
