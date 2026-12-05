import type { AuthRequest } from "../../types/auth";
import { parseDateOnly } from "../../utils/authSchedule";
import { resolveDateRange, type DateRange } from "../../utils/dateRanges";
import { isDecisionOutcome } from "../../pages/denialsPipeline/followUpModels";

import type { NoteReminder } from "../../pages/notes/noteModels";

export type AuthorizationEventKind = "start" | "review" | "coverage" | "followup" | "complete";
export type CalendarEventKind = AuthorizationEventKind | "note";
export interface AuthorizationCalendarEvent {
  id: string;
  dateKey: string;
  label: string;
  auth: AuthRequest;
  kind: AuthorizationEventKind;
  detail?: string;
}

export interface NoteCalendarEvent {
  id: string;
  dateKey: string;
  label: string;
  kind: "note";
  note: NoteReminder;
}

export type CalendarEvent = AuthorizationCalendarEvent | NoteCalendarEvent;

export function buildNoteEvents(reminders: readonly NoteReminder[]): NoteCalendarEvent[] {
  return reminders.filter((note) => parseDateOnly(note.dateKey)).map((note) => ({
    id: `note-${note.id}`, dateKey: note.dateKey, label: "Note reminder", kind: "note", note,
  }));
}

export const calendarKinds: { value: CalendarEventKind; label: string; classes: string }[] = [
  { value: "start", label: "Auth starts", classes: "cqf-tone-panel cqf-tone-info" },
  { value: "review", label: "Reviews due", classes: "cqf-tone-panel cqf-tone-warning" },
  { value: "coverage", label: "Coverage end", classes: "cqf-tone-panel cqf-tone-danger" },
  { value: "followup", label: "Follow-ups", classes: "cqf-tone-panel cqf-tone-warning" },
  { value: "complete", label: "Closed record decisions", classes: "cqf-tone-panel cqf-tone-success" },
  { value: "note", label: "Personal reminders", classes: "border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)] text-[color:var(--cqf-accent)]" },
];

function recordedDate(value?: string | null): string {
  if (!value) return "";
  const day = value.slice(0, 10);
  if (!parseDateOnly(day)) return "";
  if (value.length > 10 && (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value) || !Number.isFinite(new Date(value).getTime()))) return "";
  return day;
}

export function buildCalendarEvents(data: readonly AuthRequest[]): AuthorizationCalendarEvent[] {
  const events: AuthorizationCalendarEvent[] = [];
  for (const auth of data) {
    if (auth.isVoided) continue;
    const closed = ["Completed", "Discharged", "No PA Required"].includes(auth.status);
    const add = (suffix: string, kind: AuthorizationEventKind, label: string, value?: string | null, detail?: string) => {
      const dateKey = recordedDate(value);
      if (dateKey) events.push({ id: `${auth.id}-${suffix}`, dateKey, kind, label, auth, detail });
    };
    add("start", "start", "Auth Start", auth.dateStr);
    if (closed) {
      add("closed", "complete", `Decision · ${auth.status}`, auth.decisionAt);
    } else {
      add("review", "review", "Review Due", auth.reviewDueDate);
      add("coverage", "coverage", auth.approvedDays > 0 ? "LCD" : "Planned End", auth.authEndDate);
    }
    const pending = (type: "P2P" | "Appeal" | "Retro Auth", outcome?: string) =>
      outcome !== "Withdrawn" && !isDecisionOutcome(type, outcome ?? "");
    if (pending("P2P", auth.p2pOutcome)) {
      add("p2p-appointment", "followup", "P2P Appointment", auth.p2pScheduledAt, auth.p2pScheduledAt?.slice(11));
      add("p2p-deadline", "followup", "P2P Deadline", auth.p2pDeadline);
    }
    if (pending("Appeal", auth.appealOutcome)) add("appeal-deadline", "followup", "Appeal Deadline", auth.appealDeadline);
    if (pending("Retro Auth", auth.retroOutcome)) add("retro-deadline", "followup", "Retro Follow-up", auth.retroDeadline);
  }
  return events.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

export function filterCalendarEvents<T extends CalendarEvent>(events: readonly T[], range: DateRange, kind: CalendarEventKind | "all", today?: string): T[] {
  const bounds = resolveDateRange(range, today);
  return events.filter((event) => (kind === "all" || event.kind === kind) &&
    (range === "all" || (!!bounds && event.dateKey >= bounds.start && event.dateKey <= bounds.end)));
}

export function getMonthDays(month: string): (string | null)[] {
  const first = parseDateOnly(`${month.slice(0, 7)}-01`);
  if (!first) return [];
  const start = new Date(first);
  start.setUTCDate(1 - first.getUTCDay());
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  last.setUTCDate(last.getUTCDate() + 6 - last.getUTCDay());
  const result: (string | null)[] = [];
  for (const day = new Date(start); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    const year = day.getUTCFullYear();
    result.push(year >= 1 && year <= 9999 ? day.toISOString().slice(0, 10) : null);
  }
  return result;
}
