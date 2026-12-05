import { useEffect, useId, useRef, useState } from "react";
import { addDaysToDate, parseDateOnly } from "../../utils/authSchedule";
import { dateRangeLabel, formatUsDate, localDateKey, parseUsDate, resolveDateRange, type DateRange } from "../../utils/dateRanges";
import { cn } from "../../utils/cn";
import { Button } from "./Button";
import { SelectField } from "./SelectField";

const months = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const fullDates = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const inputClass = "w-full min-w-0 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] p-2 text-[13px] focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]";
const earliestMonth = "0001-01-01";
const latestMonth = "9999-11-01";

function monthStart(day: string): string {
  const first = `${day.slice(0, 7)}-01`;
  return first > latestMonth ? latestMonth : first;
}

function shiftMonth(month: string, amount: number): string {
  const date = parseDateOnly(month)!;
  date.setUTCMonth(date.getUTCMonth() + amount);
  const year = date.getUTCFullYear();
  if (year < 1 || year > 9999) return month;
  return date.toISOString().slice(0, 10);
}

function Month({ month, start, end, onSelect }: { month: string; start: string; end: string; onSelect: (day: string) => void }) {
  const first = parseDateOnly(month)!;
  const offset = (first.getUTCDay() + 6) % 7;
  const dates: string[] = [];
  for (let i = 0; i < 31; i++) {
    const day = addDaysToDate(month, i);
    if (!day || day.slice(0, 7) !== month.slice(0, 7)) break;
    dates.push(day);
  }
  return (
    <div className="min-w-0" aria-label={months.format(first)}>
      <p className="mb-1 text-center text-xs font-semibold">{months.format(first)}</p>
      <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
        {["M", "T", "W", "Th", "F", "Sa", "Su"].map((day) => <span key={day} className="text-[color:var(--cqf-text-muted)]">{day}</span>)}
        {Array.from({ length: offset }, (_, i) => <span key={`blank-${i}`} aria-hidden="true" />)}
        {dates.map((day) => {
          const endpoint = day === start || day === end;
          const inRange = !!start && !!end && day >= start && day <= end;
          return <button type="button" key={day} aria-label={fullDates.format(parseDateOnly(day)!)} aria-pressed={endpoint || inRange}
            className={cn("h-7 min-w-0 rounded text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]", endpoint ? "bg-[var(--cqf-accent)] text-[color:var(--cqf-accent-text)] font-semibold" : inRange ? "bg-[var(--cqf-accent-subtle)] text-[color:var(--cqf-text)]" : "hover:bg-[var(--cqf-surface-hover)]")}
            onClick={() => onSelect(day)}>{Number(day.slice(8))}</button>;
        })}
      </div>
    </div>
  );
}

export function DateRangeControl({ value, onChange, label = "Date Range", align = "start" }: { value: DateRange; onChange: (value: DateRange) => void; label?: string; align?: "start" | "end" }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [month, setMonth] = useState(() => monthStart(localDateKey(new Date())));
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const start = parseUsDate(from);
  const end = parseUsDate(to);
  const valid = !!start && !!end && start <= end;
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const begin = () => {
    const range = resolveDateRange(value);
    setFrom(formatUsDate(range?.start ?? ""));
    setTo(formatUsDate(range?.end ?? ""));
    setMonth(monthStart(range?.start || localDateKey(new Date())));
    setOpen(true);
  };
  const select = (day: string) => {
    if (!start || end) { setFrom(formatUsDate(day)); setTo(""); }
    else if (day < start) { setFrom(formatUsDate(day)); setTo(formatUsDate(start)); }
    else { setTo(formatUsDate(day)); }
  };
  return (
    <div ref={root} className="relative min-w-0">
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1">
          <SelectField label={label} value={typeof value === "object" ? "custom" : value}
            onChange={(event) => {
              const preset = event.target.value;
              if (preset === "7d" || preset === "30d" || preset === "90d" || preset === "all") { setOpen(false); onChange(preset); }
            }}>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
            <option value="all">All dates</option>
            {typeof value === "object" && <option value="custom">{dateRangeLabel(value)}</option>}
          </SelectField>
        </div>
        <Button ref={trigger} aria-label="Choose custom date range" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => open ? close() : begin()} className="shrink-0 px-2">Custom</Button>
      </div>
      {open && (
        <section id={id} aria-label="Custom date range" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}
          className={cn("absolute left-0 z-30 mt-1 w-[min(35rem,calc(100vw-5rem))] space-y-2 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] p-3 text-[color:var(--cqf-text)] shadow-lg", align === "end" && "md:left-auto md:right-0")}>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">From<input className={inputClass} placeholder="MM/DD/YYYY" value={from} onChange={(event) => { const text = event.target.value; setFrom(text); const day = parseUsDate(text); if (day) setMonth(monthStart(day)); }} aria-invalid={!!from && !start} /></label>
            <label className="space-y-1 text-xs">To<input className={inputClass} placeholder="MM/DD/YYYY" value={to} onChange={(event) => setTo(event.target.value)} aria-invalid={!!to && (!end || (!!start && start > end))} /></label>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button aria-label="Previous month" disabled={month <= earliestMonth} onClick={() => setMonth(shiftMonth(month, -1))}>‹</Button>
            <p className="text-xs text-[color:var(--cqf-text-secondary)]">Select start and end dates</p>
            <Button aria-label="Next month" disabled={month >= latestMonth} onClick={() => setMonth(shiftMonth(month, 1))}>›</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Month month={month} start={start} end={end} onSelect={select} />
            <Month month={shiftMonth(month, 1)} start={start} end={end} onSelect={select} />
          </div>
          {(!valid && !!from && !!to) && <p role="alert" className="text-xs text-[color:var(--cqf-danger)]">Enter valid dates with the end on or after the start.</p>}
          <div className="flex justify-end gap-2 border-t border-[var(--cqf-border)] pt-2">
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" disabled={!valid} onClick={() => { if (valid) { onChange({ start, end }); close(); } }}>Apply range</Button>
          </div>
        </section>
      )}
    </div>
  );
}
