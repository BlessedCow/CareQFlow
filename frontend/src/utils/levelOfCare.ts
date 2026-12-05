export type NormalizedLoc = "DTX" | "RTC" | "PHP" | "IOP" | "OP" | "UNKNOWN";

export function normalizeLoc(loc: unknown): NormalizedLoc {
  const value = String(loc ?? "")
    .trim()
    .toLowerCase();

  if (value === "dtx" || value.includes("detox")) {
    return "DTX";
  }

  if (value === "rtc" || value.includes("residential")) {
    return "RTC";
  }

  if (value === "php") {
    return "PHP";
  }

  if (value === "iop") {
    return "IOP";
  }

  if (value === "op" || value === "outpatient") {
    return "OP";
  }

  return "UNKNOWN";
}
