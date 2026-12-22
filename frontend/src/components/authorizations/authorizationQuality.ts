import { isDecisionOutcome } from "../../pages/denialsPipeline/followUpModels";
import { parseDateOnly } from "../../utils/authSchedule";
import type { AuthRequest } from "../../types/auth";

type DateValue = string | null | undefined;

export function authorizationIssues(auth: AuthRequest): string[] {
  const issues = new Set<string>();
  function calendarDay(value: DateValue, label: string) {
    if (!value?.trim()) return null;
    const day = value.slice(0, 10);
    if (!parseDateOnly(day)) {
      issues.add("Invalid " + label);
      return null;
    }
    return day;
  }

  function checkOrder(first: DateValue, second: DateValue, start: string, end: string) {
    const a = calendarDay(first, start);
    const b = calendarDay(second, end);
    if (a && b && b < a) issues.add(end[0].toUpperCase() + end.slice(1) + " precedes " + start);
  }

  if (!auth.payer?.trim()) issues.add("Missing payer");
  if (!auth.facility?.trim()) issues.add("Missing facility");
  if (!auth.loc?.trim()) issues.add("Missing level of care");
  checkOrder(auth.dateOfBirth, auth.admissionDate, "date of birth", "admission date");
  checkOrder(auth.dateStr, auth.authEndDate, "authorization start", "authorization end");
  checkOrder(auth.submittedAt, auth.decisionAt, "submission date", "decision date");
  checkOrder(auth.denialDate, auth.denialThroughDate, "denial start", "denial end");
  checkOrder(auth.retroReviewedFrom, auth.retroReviewedTo, "review start", "review end");
  if (Boolean(auth.retroReviewedFrom) !== Boolean(auth.retroReviewedTo)) {
    issues.add("Incomplete retrospective review period");
  }
  for (const [label, decided, outcome] of [
    ["P2P", auth.p2pDecidedAt, auth.p2pOutcome],
    ["Appeal", auth.appealDecidedAt, auth.appealOutcome],
    ["Retro Auth", auth.retroDecidedAt, auth.retroOutcome],
  ] as const) {
    calendarDay(decided, label + " decision date");
    if (outcome === "Withdrawn") continue;
    if (Boolean(decided?.trim()) !== isDecisionOutcome(label, outcome ?? "")) {
      issues.add(label + " decision needs both a date and an outcome");
    }
  }
  const assigned = auth.approvedDays + (auth.deniedDays ?? 0);
  if (assigned > auth.requestedDays) issues.add("Allocated days exceed requested days");
  if (auth.status === "Denied" && !auth.denialReasonCategory?.trim() && !auth.denialReason) {
    issues.add("Missing denial category");
  }
  return [...issues];
}
