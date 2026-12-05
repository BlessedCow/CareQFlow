import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileWarning,
  RefreshCw,
} from "lucide-react";

import type { AuthRequest } from "../../types/auth";

export type WorkflowFilterKey =
  | "reviewDue"
  | "lcd"
  | "pending"
  | "p2p"
  | "appeals"
  | "denied"
  | "approved";

export type WorkflowFilterSettings = Record<WorkflowFilterKey, boolean>;

export interface DatedWorkflowItem {
  filterKey: "reviewDue" | "lcd";
  auth: AuthRequest;
  label: string;
  dateLabel: string;
  daysUntil: number;
  tone: "due" | "overdue";
}

export interface WorkflowStatusItem {
  label: string;
  count: number;
  description: string;
  icon: LucideIcon;
  tone:
    | "pending"
    | "p2p"
    | "appeal"
    | "denied"
    | "complete"
    | "due"
    | "overdue";
}

export interface WorkflowFocus {
  tone: WorkflowStatusItem["tone"];
  reviewDue: boolean;
  lcd: boolean;
}

export const workflowFocusLabels: Record<WorkflowFocus["tone"], string> = {
  overdue: "Overdue Items",
  due: "Due Soon",
  pending: "Pending Auths",
  p2p: "P2P Needed",
  appeal: "Appeals Pending",
  denied: "Denied Auths",
  complete: "Approved Auths",
};

function parseDateOnly(value?: string) {
  if (!value) {
    return null;
  }

  const [year, month, day] = value.split("-").map(Number);

  if (!year || !month || !day) {
    return null;
  }

  return new Date(year, month - 1, day);
}

function startOfToday() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

function getDaysUntil(value?: string) {
  const date = parseDateOnly(value);

  if (!date) {
    return null;
  }

  const millisecondsPerDay = 24 * 60 * 60 * 1000;

  return Math.round(
    (date.getTime() - startOfToday().getTime()) / millisecondsPerDay
  );
}

function formatDate(value?: string) {
  const date = parseDateOnly(value);

  if (!date) {
    return "No date";
  }

  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function isActiveWorkflowStatus(item: AuthRequest) {
  return !["Completed", "Discharged", "No PA Required"].includes(item.status);
}

export function getDatedWorkflowItems(
  data: AuthRequest[],
  workflowFilters: Pick<WorkflowFilterSettings, "reviewDue" | "lcd">
): DatedWorkflowItem[] {
  const items: DatedWorkflowItem[] = [];

  data.filter(isActiveWorkflowStatus).forEach((auth) => {
    const reviewDaysUntil = getDaysUntil(auth.reviewDueDate);
    const lcdDaysUntil = getDaysUntil(auth.authEndDate);

    const shouldShowReviewDue =
      workflowFilters.reviewDue &&
      reviewDaysUntil !== null &&
      reviewDaysUntil <= 7;

    const shouldShowLcd =
      workflowFilters.lcd && lcdDaysUntil !== null && lcdDaysUntil <= 7;

    const lcdMatchesReviewDue =
      Boolean(auth.reviewDueDate) && auth.reviewDueDate === auth.authEndDate;

    if (shouldShowReviewDue) {
      items.push({
        filterKey: "reviewDue",
        auth,
        label: "Review Due",
        dateLabel: formatDate(auth.reviewDueDate),
        daysUntil: reviewDaysUntil,
        tone: reviewDaysUntil < 0 ? "overdue" : "due",
      });
    }

    if (shouldShowLcd && !(shouldShowReviewDue && lcdMatchesReviewDue)) {
      items.push({
        filterKey: "lcd",
        auth,
        label: "LCD",
        dateLabel: formatDate(auth.authEndDate),
        daysUntil: lcdDaysUntil,
        tone: lcdDaysUntil < 0 ? "overdue" : "due",
      });
    }
  });

  return items.sort(
    (firstItem, secondItem) => firstItem.daysUntil - secondItem.daysUntil
  );
}

const statusByTone = {
  pending: "Pending",
  p2p: "P2P",
  appeal: "Appealed",
  denied: "Denied",
  complete: "Approved",
} as const;

function getWorkflowMatches(
  data: AuthRequest[],
  datedItems: DatedWorkflowItem[],
  tone: WorkflowFocus["tone"]
) {
  if (tone === "overdue" || tone === "due") {
    const matchingEvents = datedItems.filter((item) =>
      tone === "overdue" ? item.daysUntil < 0 : item.daysUntil >= 0
    );
    const ids = new Set(matchingEvents.map((item) => item.auth.id));

    return {
      records: data.filter((item) => ids.has(item.id)),
      itemCount: matchingEvents.length,
    };
  }

  const records = data.filter((item) => item.status === statusByTone[tone]);
  return { records, itemCount: records.length };
}

export function getWorkflowFocusResult(
  data: AuthRequest[],
  focus: WorkflowFocus
) {
  const datedItems =
    focus.tone === "overdue" || focus.tone === "due"
      ? getDatedWorkflowItems(data, focus)
      : [];

  return getWorkflowMatches(data, datedItems, focus.tone);
}

export function getWorkflowItems(
  data: AuthRequest[],
  datedItems: DatedWorkflowItem[],
  workflowFilters: WorkflowFilterSettings
): WorkflowStatusItem[] {
  let overdueCount = 0;
  let dueSoonCount = 0;
  let pendingCount = 0;
  let p2pCount = 0;
  let appealedCount = 0;
  let deniedCount = 0;
  let approvedCount = 0;

  for (const item of datedItems) {
    if (item.daysUntil < 0) overdueCount += 1;
    else if (item.daysUntil >= 0) dueSoonCount += 1;
  }

  for (const item of data) {
    switch (item.status) {
      case "Pending": pendingCount += 1; break;
      case "P2P": p2pCount += 1; break;
      case "Appealed": appealedCount += 1; break;
      case "Denied": deniedCount += 1; break;
      case "Approved": approvedCount += 1; break;
    }
  }

  const items: WorkflowStatusItem[] = [];

  if (workflowFilters.reviewDue || workflowFilters.lcd) {
    items.push(
      {
        label: "Overdue Items",
        count: overdueCount,
        description: "Review dates or LCDs that have already passed.",
        icon: AlertCircle,
        tone: "overdue",
      },
      {
        label: "Due Soon",
        count: dueSoonCount,
        description: "Reviews or LCDs due within the next 7 days.",
        icon: CalendarClock,
        tone: "due",
      }
    );
  }

  if (workflowFilters.pending) {
    items.push({
      label: "Pending Auths",
      count: pendingCount,
      description: "Awaiting payer response or next action.",
      icon: Clock,
      tone: "pending",
    });
  }

  if (workflowFilters.p2p) {
    items.push({
      label: "P2P Needed",
      count: p2pCount,
      description: "Peer review or escalation workflow needed.",
      icon: AlertCircle,
      tone: "p2p",
    });
  }

  if (workflowFilters.appeals) {
    items.push({
      label: "Appeals Pending",
      count: appealedCount,
      description: "Cases currently in appeal status.",
      icon: RefreshCw,
      tone: "appeal",
    });
  }

  if (workflowFilters.denied) {
    items.push({
      label: "Denied Auths",
      count: deniedCount,
      description: "Denied cases that may need follow-up.",
      icon: FileWarning,
      tone: "denied",
    });
  }

  if (workflowFilters.approved) {
    items.push({
      label: "Approved Auths",
      count: approvedCount,
      description: "Completed approvals in the selected filters.",
      icon: CheckCircle2,
      tone: "complete",
    });
  }

  return items;
}
