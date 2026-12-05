import { addDaysToDate, parseDateOnly } from "./authSchedule";

export type DateRangePreset = "7d" | "30d" | "90d" | "all";
export interface DateRangeBounds { start: string; end: string }
export type DateRange = DateRangePreset | DateRangeBounds;

export function localDateKey(date: Date): string {
  if (!Number.isFinite(date.getTime())) return "";
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function validDateRange(range: DateRangeBounds): boolean {
  return !!parseDateOnly(range.start) && !!parseDateOnly(range.end) && range.start <= range.end;
}

export function resolveDateRange(range: DateRange, today = localDateKey(new Date())): DateRangeBounds | null {
  if (typeof range === "object") return validDateRange(range) ? range : null;
  if (range === "all") return null;
  const days = range === "7d" ? 7 : range === "90d" ? 90 : 30;
  const bounds = { start: addDaysToDate(today, 1 - days), end: today };
  return validDateRange(bounds) ? bounds : null;
}

export function previousDateRange(bounds: DateRangeBounds): DateRangeBounds | null {
  if (!validDateRange(bounds)) return null;
  const days = (parseDateOnly(bounds.end)!.getTime() - parseDateOnly(bounds.start)!.getTime()) / 86400000 + 1;
  const previous = { start: addDaysToDate(bounds.start, -days), end: addDaysToDate(bounds.start, -1) };
  return validDateRange(previous) ? previous : null;
}

export function formatUsDate(value: string): string {
  if (!parseDateOnly(value)) return "";
  return `${value.slice(5, 7)}/${value.slice(8, 10)}/${value.slice(0, 4)}`;
}

export function parseUsDate(value: string): string {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
  if (!match) return "";
  const iso = `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  return parseDateOnly(iso) ? iso : "";
}

export function dateRangeLabel(range: DateRange): string {
  if (typeof range === "object") return `${formatUsDate(range.start)} – ${formatUsDate(range.end)}`;
  return { "7d": "Last 7 Days", "30d": "Last 30 Days", "90d": "Last 90 Days", all: "All dates" }[range];
}
