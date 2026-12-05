import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthRequest } from "../../types/auth";
import { normalizeLoc } from "../../utils/levelOfCare";
import { useAuthorizationFilters } from "../useAuthorizationFilters";

function record(id: string, loc: string, date: Date): AuthRequest {
  return {
    id,
    patientId: `Sample ${id}`,
    memberId: "",
    authNumber: "",
    groupNumber: "",
    dateOfBirth: "",
    date,
    dateStr: "",
    facility: "Sample Facility",
    payer: "Sample Payer",
    loc,
    status: "Approved",
    requestedDays: 5,
    approvedDays: 5,
    urSpecialist: "Unassigned",
  };
}

const current = new Date(2026, 10, 30, 12);
const previous = new Date(2026, 9, 25, 12);
const args = {
  authRequests: [
    record("current-op", "OP", current),
    record("current-rtc", "Residential", current),
    record("current-unknown", "Unspecified", current),
    record("previous-op", "Outpatient", previous),
    record("previous-rtc", "RTC", previous),
    record("previous-unknown", "", previous),
  ],
  facilityOptions: ["All", "Sample Facility"],
  insuranceOptions: ["All", "Sample Payer"],
};

describe("authorization LOC filtering", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 2, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("preserves existing LOC aliases and recognizes outpatient records", () => {
    const cases = [
      [" Detox ", "DTX"],
      ["DTX", "DTX"],
      ["Residential", "RTC"],
      ["rtc", "RTC"],
      ["PHP", "PHP"],
      ["IOP", "IOP"],
      [" op ", "OP"],
      ["Outpatient", "OP"],
      ["Unspecified", "UNKNOWN"],
      [null, "UNKNOWN"],
    ] as const;

    for (const [input, expected] of cases) {
      expect(normalizeLoc(input)).toBe(expected);
    }
  });

  it("updates current and comparison records whenever LOC changes", () => {
    const { result } = renderHook(() => useAuthorizationFilters(args));
    expect(result.current.filteredData).toHaveLength(3);
    expect(result.current.comparisonFilteredData).toHaveLength(3);

    act(() => result.current.setSelectedLoc("OP"));
    expect(result.current.filteredData.map((item) => item.id)).toEqual([
      "current-op",
    ]);
    expect(
      result.current.comparisonFilteredData.map((item) => item.id)
    ).toEqual(["previous-op"]);

    act(() => result.current.setSelectedLoc("RTC"));
    expect(result.current.filteredData.map((item) => item.id)).toEqual([
      "current-rtc",
    ]);
    expect(
      result.current.comparisonFilteredData.map((item) => item.id)
    ).toEqual(["previous-rtc"]);
  });

  it("includes both calendar endpoints and compares an equally long previous interval", () => {
    const { result } = renderHook(() => useAuthorizationFilters({ ...args, authRequests: [
      record("first", "RTC", new Date(2026, 10, 29, 0)),
      record("last", "RTC", new Date(2026, 10, 30, 23, 59)),
      record("previous", "RTC", new Date(2026, 10, 28, 23, 59)),
      record("after", "RTC", new Date(2026, 11, 1, 0)),
    ] }));
    act(() => result.current.setDateRange({ start: "2026-11-29", end: "2026-11-30" }));
    expect(result.current.filteredData.map((item) => item.id)).toEqual(["first", "last"]);
    expect(result.current.comparisonFilteredData.map((item) => item.id)).toEqual(["previous"]);
    act(() => result.current.handleClearFilters());
    expect(result.current.dateRange).toBe("30d");
  });

  it("keeps unknown records separate and clears the LOC filter", () => {
    const { result } = renderHook(() => useAuthorizationFilters(args));
    act(() => result.current.setSelectedLoc("UNKNOWN"));
    expect(result.current.filteredData.map((item) => item.id)).toEqual([
      "current-unknown",
    ]);
    expect(
      result.current.comparisonFilteredData.map((item) => item.id)
    ).toEqual(["previous-unknown"]);

    act(() => result.current.handleClearFilters());
    expect(result.current.selectedLoc).toBe("All");
    expect(result.current.filteredData).toHaveLength(3);
    expect(result.current.comparisonFilteredData).toHaveLength(3);
  });
  it("keeps calendar records outside the authorization date range while applying other filters", () => {
    const { result } = renderHook(() => useAuthorizationFilters(args));
    expect(result.current.filteredData).toHaveLength(3);
    expect(result.current.calendarData).toHaveLength(6);
    act(() => result.current.setSelectedLoc("RTC"));
    expect(result.current.filteredData.map((item) => item.id)).toEqual(["current-rtc"]);
    expect(result.current.calendarData.map((item) => item.id)).toEqual(["current-rtc", "previous-rtc"]);
  });

});
