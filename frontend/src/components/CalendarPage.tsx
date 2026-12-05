import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { AuthRequest } from "../types/auth";
import { parseDateOnly } from "../utils/authSchedule";
import { localDateKey, type DateRange } from "../utils/dateRanges";
import { cn } from "../utils/cn";
import { Button } from "./ui/Button";
import { SectionPanel } from "./ui/SectionPanel";
import { SelectField } from "./ui/SelectField";
import type { NoteReminder } from "../pages/notes/noteModels";
import { buildNoteEvents, buildCalendarEvents, calendarKinds, filterCalendarEvents, getMonthDays, type CalendarEvent, type CalendarEventKind } from "./calendar/calendarModels";

interface CalendarPageProps {
  data: AuthRequest[];
  darkMode: boolean;
  onSelectAuth: (auth: AuthRequest) => void;
  eventDateRange?: DateRange;
  reminders?: readonly NoteReminder[];
  onSelectNote?: (id: number) => void;
}

const dateFormat = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
function formatDay(day: string) { return dateFormat.format(parseDateOnly(day)!); }
function monthStart(day: string) { return `${day.slice(0, 7)}-01`; }
function shiftMonth(month: string, offset: number) {
  const date = parseDateOnly(month)!;
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : month;
}
function EventButton({ event, onSelectAuth, onSelectNote, compact = false }: { event: CalendarEvent; onSelectAuth: CalendarPageProps["onSelectAuth"]; onSelectNote?: CalendarPageProps["onSelectNote"]; compact?: boolean }) {
  if (event.kind === "note") return <button type="button" disabled={!onSelectNote} onClick={() => onSelectNote?.(event.note.id)}
    aria-label={`Note reminder: ${event.note.title}, ${formatDay(event.dateKey)}`}
    className={cn("w-full min-w-0 rounded border px-2 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]", calendarKinds.find((kind) => kind.value === "note")?.classes)}>
    <span className="block font-semibold">Note reminder</span>
    <span className={cn("block", compact ? "truncate" : "break-words")}>{event.note.title}</span>
  </button>;
  return <button type="button" onClick={() => onSelectAuth(event.auth)}
    aria-label={`${event.label}: ${event.auth.patientId}, ${formatDay(event.dateKey)}${event.detail ? `, recorded time ${event.detail}` : ""}${compact ? "" : `, ${event.auth.facility}, ${event.auth.loc}, ${event.auth.payer}`}`}
    className={cn("min-w-0 w-full rounded-[var(--cqf-radius-sm)] border px-2 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]", calendarKinds.find((kind) => kind.value === event.kind)?.classes)}>
    <span className="block font-semibold">{event.label}</span>
    <span className={cn("block", compact ? "truncate" : "break-words")}>{event.auth.patientId}</span>
    {compact && event.detail && <span className="block truncate">{event.detail}</span>}
    {!compact && <span className="block break-words opacity-90">{event.auth.facility} · {event.auth.loc} · {event.auth.payer}{event.detail ? ` · ${event.detail}` : ""}</span>}
  </button>;
}

const EMPTY_REMINDERS: readonly NoteReminder[] = [];

export function CalendarPage({ data, onSelectAuth, eventDateRange = "all", reminders = EMPTY_REMINDERS, onSelectNote }: CalendarPageProps) {
  const today = localDateKey(new Date());
  const [month, setMonth] = useState(() => monthStart(today));
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [kind, setKind] = useState<CalendarEventKind | "all">("all");
  const [showLegend, setShowLegend] = useState(true);
  const [mode, setMode] = useState<"month" | "agenda">("month");
  const rangeStart = typeof eventDateRange === "object" ? eventDateRange.start : null;
  useEffect(() => {
    if (rangeStart && parseDateOnly(rangeStart)) {
      setMonth(monthStart(rangeStart));
      setSelectedDay(null);
    }
  }, [rangeStart]);
  const authorizationEvents = useMemo(() => buildCalendarEvents(data), [data]);
  const noteEvents = useMemo(() => buildNoteEvents(reminders), [reminders]);
  const allEvents = useMemo(() => {
    if (!noteEvents.length) return authorizationEvents;
    return [...authorizationEvents, ...noteEvents].sort(
      (a, b) => a.dateKey.localeCompare(b.dateKey) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
    );
  }, [authorizationEvents, noteEvents]);
  const events = useMemo(
    () => filterCalendarEvents(allEvents, eventDateRange, kind, today),
    [allEvents, eventDateRange, kind, today]
  );
  const grouped = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) {
      const day = map.get(event.dateKey);
      if (day) day.push(event); else map.set(event.dateKey, [event]);
    }
    return map;
  }, [events]);
  const monthDays = useMemo(() => getMonthDays(month), [month]);
  const monthEvents = useMemo(
    () => events.filter((event) => event.dateKey.startsWith(month.slice(0, 7))),
    [events, month]
  );
  const upcoming = useMemo(() => {
    const result: CalendarEvent[] = [];
    for (const event of events) {
      if (event.dateKey < today) continue;
      result.push(event);
      if (result.length === 8) break;
    }
    return result;
  }, [events, today]);
  const selected = selectedDay ? grouped.get(selectedDay) ?? [] : [];
  const goMonth = (offset: number) => { setMonth((current) => shiftMonth(current, offset)); setSelectedDay(null); };
  return <div className="space-y-3 text-[color:var(--cqf-text)]">
    <SectionPanel title="Authorization Calendar" description="Calendar filters apply to event dates. Appointment times are shown as recorded; closed records show their recorded decision date, not a discharge date. Personal reminders follow event dates, not patient filters.">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <Button aria-label="Previous month" onClick={() => goMonth(-1)}><ChevronLeft aria-hidden="true" className="h-4 w-4" /></Button>
          <h3 className="min-w-32 text-center text-sm font-semibold" aria-live="polite">{monthFormat.format(parseDateOnly(month)!)}</h3>
          <Button aria-label="Next month" onClick={() => goMonth(1)}><ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>
          <Button onClick={() => { setMonth(monthStart(today)); setSelectedDay(today); }}>Today</Button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <SelectField label="Event type" value={kind} onChange={(event) => setKind(event.target.value as CalendarEventKind | "all")}>
            <option value="all">All events</option>
            {calendarKinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </SelectField>
          <div role="group" aria-label="Calendar view" className="flex gap-1">
            <Button variant={mode === "month" ? "primary" : "secondary"} aria-pressed={mode === "month"} onClick={() => setMode("month")}>Month</Button>
            <Button variant={mode === "agenda" ? "primary" : "secondary"} aria-pressed={mode === "agenda"} onClick={() => setMode("agenda")}>Agenda</Button>
          </div>
          <Button aria-expanded={showLegend} onClick={() => setShowLegend((value) => !value)}>{showLegend ? "Hide Legend" : "Show Legend"}</Button>
        </div>
      </div>
      {showLegend && <div className="mb-3 flex flex-wrap gap-1" aria-label="Calendar legend">{calendarKinds.map((item) => <span key={item.value} className={cn("rounded border px-2 py-1 text-xs", item.classes)}>{item.label}</span>)}</div>}
      <p role="status" className="mb-2 text-xs text-[color:var(--cqf-text-secondary)]">{monthEvents.length} {monthEvents.length === 1 ? "event" : "events"} in this month</p>
      {mode === "month" ? <div className="overflow-x-auto" role="region" tabIndex={0} aria-label="Monthly calendar">
        <div className="min-w-[660px]">
          <div className="grid grid-cols-7 gap-1 pb-1">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span key={day} className="text-center text-xs font-medium text-[color:var(--cqf-text-secondary)]">{day}</span>)}</div>
          <div className="grid grid-cols-7 gap-1">{monthDays.map((day, index) => {
            if (!day) return <div key={`empty-${index}`} aria-hidden="true" />;
            const items = grouped.get(day) ?? [];
            const outside = !day.startsWith(month.slice(0, 7));
            return <div key={day} className={cn("min-w-0 min-h-24 rounded-[var(--cqf-radius-sm)] border p-1", outside ? "border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)]" : "border-[var(--cqf-border)] bg-[var(--cqf-surface)]", selectedDay === day && "ring-2 ring-inset ring-[color:var(--cqf-accent)]")}>
              <button type="button" aria-label={`${formatDay(day)}, ${items.length} ${items.length === 1 ? "event" : "events"}`} aria-current={day === today ? "date" : undefined} aria-pressed={selectedDay === day} onClick={() => setSelectedDay(day)} className={cn("mb-1 flex w-full items-center justify-between rounded px-1 text-xs font-semibold hover:bg-[var(--cqf-surface-hover)] focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]", outside && "text-[color:var(--cqf-text-muted)]", day === today && "bg-[var(--cqf-accent-subtle)] text-[color:var(--cqf-accent)]")}><span>{Number(day.slice(8))}</span>{day === today && <span>Today</span>}</button>
              <div className="space-y-1">{items.slice(0, 3).map((event) => <EventButton key={event.id} event={event} compact onSelectAuth={onSelectAuth} onSelectNote={onSelectNote} />)}</div>
              {items.length > 3 && <Button className="mt-1 w-full" onClick={() => setSelectedDay(day)} aria-label={`Show all ${items.length} events for ${formatDay(day)}`}>+{items.length - 3} more</Button>}
            </div>;
          })}</div>
        </div>
      </div> : <div aria-label="Monthly agenda" className="space-y-2">
        {!monthEvents.length && <p className="text-sm text-[color:var(--cqf-text-secondary)]">No calendar items for this month.</p>}
        {[...grouped.entries()].filter(([day]) => day.startsWith(month.slice(0, 7))).map(([day, items]) => <div key={day} className="grid gap-2 border-b border-[var(--cqf-border)] py-2 sm:grid-cols-[12rem_1fr]"><h4 className="text-xs font-semibold">{formatDay(day)}</h4><div className="grid gap-1 md:grid-cols-2">{items.map((event) => <EventButton key={event.id} event={event} onSelectAuth={onSelectAuth} onSelectNote={onSelectNote} />)}</div></div>)}
      </div>}
      {selectedDay && <section aria-label={`Calendar items for ${formatDay(selectedDay)}`} className="mt-3 rounded border border-[var(--cqf-border-strong)] p-3">
        <div className="mb-2 flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">Calendar items for {formatDay(selectedDay)}</h4><Button onClick={() => setSelectedDay(null)}>Close</Button></div>
        {selected.length ? <div className="grid gap-2 md:grid-cols-2">{selected.map((event) => <EventButton key={event.id} event={event} onSelectAuth={onSelectAuth} onSelectNote={onSelectNote} />)}</div> : <p className="text-sm text-[color:var(--cqf-text-secondary)]">No calendar items for this day.</p>}
      </section>}
    </SectionPanel>
    <SectionPanel title="Upcoming Calendar Items" description="Next eight matching events from today, including follow-ups.">
      {upcoming.length ? <div className="grid gap-2 md:grid-cols-2">{upcoming.map((event) => <div key={event.id}><p className="mb-1 text-xs text-[color:var(--cqf-text-secondary)]">{formatDay(event.dateKey)}</p><EventButton event={event} onSelectAuth={onSelectAuth} onSelectNote={onSelectNote} /></div>)}</div> : <p className="text-sm text-[color:var(--cqf-text-secondary)]">No upcoming calendar items match the current filters.</p>}
    </SectionPanel>
  </div>;
}
