const PROGRAMMING_DAY_MAP: Record<string, number[]> = {
  "M-F": [1, 2, 3, 4, 5],
  "M-Sa": [1, 2, 3, 4, 5, 6],
  "T-Sa": [2, 3, 4, 5, 6],
  MWF: [1, 3, 5],
  "7 days/week": [0, 1, 2, 3, 4, 5, 6],
};

export const PROGRAMMING_WEEKDAYS = ["M", "T", "W", "Th", "F", "Sa", "Su"] as const;

export function getProgrammingDays(value: string): number[] | null {
  if (Object.prototype.hasOwnProperty.call(PROGRAMMING_DAY_MAP, value)) {
    return [...PROGRAMMING_DAY_MAP[value]];
  }
  const tokens = value.split(",").map((token) => token.trim());
  const days = tokens.map((token) => PROGRAMMING_WEEKDAYS.findIndex((day) => day === token));
  if (days.some((day) => day < 0) || new Set(days).size !== days.length) return null;
  return days.map((day) => (day + 1) % 7);
}

export function formatProgrammingDays(days: readonly number[]): string {
  const selected = PROGRAMMING_WEEKDAYS.filter((_, index) => days.includes((index + 1) % 7));
  const legacy = Object.entries(PROGRAMMING_DAY_MAP).find(([, preset]) =>
    preset.length === selected.length && preset.every((day) => days.includes(day))
  );
  return legacy?.[0] ?? selected.join(", ");
}

export function parseDateOnly(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) {
    return null;
  }

  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

function formatDateOnly(date: Date): string {
  const year = date.getUTCFullYear();
  if (!Number.isFinite(year) || year < 1 || year > 9999) return "";
  return date.toISOString().slice(0, 10);
}

function localToday(): string {
  const date = new Date();
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function parseDayCount(value: string): number | null {
  const normalized = value.trim();
  if (!normalized) return 0;
  if (!/^\d+$/.test(normalized)) return null;
  const count = Number(normalized);
  return Number.isSafeInteger(count) ? count : null;
}

export function calculateAuthEndDate(
  startDateValue: string,
  coveredDaysValue: string,
  programmingDays: string
): string {
  const startDate = parseDateOnly(startDateValue);
  const coveredDays = parseDayCount(coveredDaysValue);
  const allowedDays = getProgrammingDays(programmingDays);

  if (!startDate || coveredDays === null || coveredDays === 0 || !allowedDays?.length) {
    return "";
  }

  // Skip complete weeks, then count at most one week inclusively.
  const completeWeeks = Math.floor((coveredDays - 1) / allowedDays.length);
  const remainingDays = coveredDays - completeWeeks * allowedDays.length;
  const currentDate = new Date(startDate);
  currentDate.setUTCDate(currentDate.getUTCDate() + completeWeeks * 7);
  if (!formatDateOnly(currentDate)) return "";

  let countedDays = 0;
  for (let offset = 0; offset < 7; offset += 1) {
    if (allowedDays.includes(currentDate.getUTCDay())) countedDays += 1;
    if (countedDays === remainingDays) return formatDateOnly(currentDate);
    currentDate.setUTCDate(currentDate.getUTCDate() + 1);
  }
  return "";
}

export function addDaysToDate(dateValue: string, numberOfDays: number): string {
  const date = parseDateOnly(dateValue);
  if (!date || !Number.isSafeInteger(numberOfDays)) return "";
  date.setUTCDate(date.getUTCDate() + numberOfDays);
  return formatDateOnly(date);
}

export interface ContinuedStayDefaults {
  authDate: string;
  authStartDate: string;
  authEndDate: string;
  reviewDueDate: string;
  requestedDays: string;
  approvedDays: string;
}

export function calculateContinuedStayDefaults(params: {
  previousEndDate: string;
  requestedDays: string;
  approvedDays: string;
  programmingDays: string;
}): ContinuedStayDefaults {
  const authDate = localToday();

  const authStartDate = addDaysToDate(params.previousEndDate, 1);

  const coveredDays = params.approvedDays || params.requestedDays;

  const authEndDate = calculateAuthEndDate(
    authStartDate,
    coveredDays,
    params.programmingDays
  );
  return {
    authDate,
    authStartDate,
    authEndDate,
    reviewDueDate: authEndDate,
    requestedDays: params.requestedDays,
    approvedDays: params.approvedDays,
  };
}
