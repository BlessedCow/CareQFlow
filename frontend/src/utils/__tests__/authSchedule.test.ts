import { describe, expect, it } from "vitest";
import {
  addDaysToDate,
  calculateAuthEndDate,
  formatProgrammingDays,
  getProgrammingDays,
  parseDateOnly,
  parseDayCount,
} from "../authSchedule";
import { validateAuthorizationForm } from "../authorizationFormValidation";
import { DEFAULT_AUTH_FORM } from "../../hooks/useAuthorizationForm";

const validForm = {
  ...DEFAULT_AUTH_FORM,
  clientName: "Synthetic Patient",
  facility: "Test Facility",
};

describe("authorization calendar dates", () => {
  it.each([
    "2026-02-29",
    "2026-04-31",
    "2026-1-01",
    "0000-01-01",
    "2026-13-01",
  ])("rejects invalid calendar date %s", (value) => {
    expect(parseDateOnly(value)).toBeNull();
    expect(calculateAuthEndDate(value, "2", "M-F")).toBe("");
    expect(
      validateAuthorizationForm({ ...validForm, startDate: value }).startDate
    ).toBeDefined();
  });

  it("handles leap dates and rejects overflow outside supported years", () => {
    expect(addDaysToDate("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDaysToDate("2024-02-29", 1)).toBe("2024-03-01");
    expect(addDaysToDate("9999-12-31", 1)).toBe("");
    expect(addDaysToDate("0001-01-01", -1)).toBe("");
    expect(addDaysToDate("2026-01-01", 0.5)).toBe("");
  });

  it.each([
    ["2026-03-06", "3", "T, W, Th, F, Sa", "2026-03-10"],
    ["2026-03-06", "3", "Su", "2026-03-22"],
    ["2026-03-06", "3", "M-F", "2026-03-10"],
    ["2026-03-07", "1", "M-F", "2026-03-09"],
    ["2026-03-06", "3", "M-Sa", "2026-03-09"],
    ["2026-03-06", "4", "MWF", "2026-03-13"],
    ["2026-03-06", "3", "7 days/week", "2026-03-08"],
    ["2026-10-30", "3", "M-F", "2026-11-03"],
    ["2026-03-07", "11", "M-F", "2026-03-23"],
  ])("counts %s + %s on %s inclusively", (start, days, schedule, end) => {
    expect(calculateAuthEndDate(start, days, schedule)).toBe(end);
  });

  it("round-trips every nonempty weekly schedule and preserves standard presets", () => {
    for (let mask = 1; mask < 128; mask++) {
      const days = Array.from({ length: 7 }, (_, day) => day).filter(
        (day) => mask & (1 << day)
      );
      expect(getProgrammingDays(formatProgrammingDays(days))?.sort()).toEqual(
        days
      );
    }
    expect(formatProgrammingDays([1, 2, 3, 4, 5])).toBe("M-F");
    expect(getProgrammingDays("M, M")).toBeNull();
    expect(getProgrammingDays("M, X")).toBeNull();
  });

  it("returns no calculated date for zero, invalid schedules or extreme counts", () => {
    expect(calculateAuthEndDate("2026-03-06", "0", "M-F")).toBe("");
    expect(calculateAuthEndDate("2026-03-06", "2", "unknown")).toBe("");
    expect(calculateAuthEndDate("2026-03-06", "2", "constructor")).toBe("");
    expect(calculateAuthEndDate("2026-03-06", "9007199254740991", "M-F")).toBe(
      ""
    );
  });

  it("accepts valid optional dates and rejects reversed ranges and future birth dates", () => {
    expect(
      validateAuthorizationForm({
        ...validForm,
        startDate: "2024-02-29",
        endDate: "2024-03-01",
      })
    ).toEqual({});
    expect(
      validateAuthorizationForm({
        ...validForm,
        startDate: "2024-03-01",
        endDate: "2024-02-29",
      }).endDate
    ).toBeDefined();
    expect(
      validateAuthorizationForm({ ...validForm, dateOfBirth: "9999-12-31" })
        .dateOfBirth
    ).toBeDefined();
  });
});

describe("authorization day counts", () => {
  it.each(["-1", "1.5", "abc", "1e3", "Infinity", "9007199254740992"])(
    "rejects invalid count %s",
    (value) => {
      expect(parseDayCount(value)).toBeNull();
      expect(
        validateAuthorizationForm({
          ...validForm,
          requestedDays: value,
          approvedDays: value,
        })
      ).toMatchObject({
        requestedDays: expect.any(String),
        approvedDays: expect.any(String),
      });
      expect(calculateAuthEndDate("2026-01-01", value, "M-F")).toBe("");
    }
  );

  it("preserves optional and zero counts without adding allocation rules", () => {
    expect(parseDayCount("")).toBe(0);
    expect(parseDayCount("0")).toBe(0);
    expect(parseDayCount("15")).toBe(15);
    expect(validateAuthorizationForm(validForm)).toEqual({});
    expect(
      validateAuthorizationForm({
        ...validForm,
        requestedDays: "0",
        approvedDays: "15",
      })
    ).toEqual({});
  });
});

describe("admission date validation", () => {
  it("allows an unknown admission date", () => {
    expect(
      validateAuthorizationForm({
        ...validForm,
        admissionDate: "",
      }).admissionDate
    ).toBeUndefined();
  });

  it("rejects an invalid admission date", () => {
    expect(
      validateAuthorizationForm({
        ...validForm,
        admissionDate: "2026-02-30",
      }).admissionDate
    ).toBeDefined();
  });

  it("rejects a future admission date", () => {
    expect(
      validateAuthorizationForm({
        ...validForm,
        admissionDate: "9999-12-31",
      }).admissionDate
    ).toBeDefined();
  });

  it("allows admission and authorization dates to differ", () => {
    expect(
      validateAuthorizationForm({
        ...validForm,
        admissionDate: "2026-01-02",
        startDate: "2026-01-01",
      }).admissionDate
    ).toBeUndefined();
  });
});
