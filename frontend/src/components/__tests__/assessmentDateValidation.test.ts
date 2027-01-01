import { describe, expect, it } from "vitest";
import { getAssessmentDateError } from "../authorizations/assessmentDateValidation";

describe("clinical assessment date validation", () => {
  it("allows assessment on the admission date", () => {
    expect(getAssessmentDateError("2026-01-02", "2026-01-02")).toBeNull();
  });

  it("allows assessment after admission", () => {
    expect(getAssessmentDateError("2026-01-03", "2026-01-02")).toBeNull();
  });

  it("rejects assessment before admission without supporting evidence", () => {
    expect(getAssessmentDateError("2026-01-01", "2026-01-02")).toBe(
      "A pre-admission assessment requires a supporting PDF."
    );
  });

  it("allows a pre-admission assessment with supporting evidence", () => {
    expect(getAssessmentDateError("2026-01-01", "2026-01-02", true)).toBeNull();
  });

  it("rejects future assessments even with supporting evidence", () => {
    expect(getAssessmentDateError("9999-12-31", "2026-01-02", true)).toBe(
      "Assessment date cannot be in the future."
    );
  });

  it("rejects future assessments", () => {
    expect(getAssessmentDateError("9999-12-31")).toBe(
      "Assessment date cannot be in the future."
    );
  });

  it("allows assessment when admission date is unknown", () => {
    expect(getAssessmentDateError("2026-01-02")).toBeNull();
  });

  it("supports assessment timestamps with timezone offsets", () => {
    expect(
      getAssessmentDateError("2026-01-02T08:00:00-08:00", "2026-01-02")
    ).toBeNull();
  });

  it("rejects invalid assessment calendar dates", () => {
    expect(getAssessmentDateError("2026-02-30")).toBe(
      "Enter a valid assessment date."
    );
  });
  it("rejects assessments before birth even with evidence", () => {
    expect(getAssessmentDateError("1999-12-31", "2026-01-02", true, "2000-01-01")).toBe(
      "Assessment date cannot precede date of birth."
    );
  });

  it("allows historical assessments after birth with evidence", () => {
    expect(getAssessmentDateError("2005-01-01", "2026-01-02", true, "2000-01-01")).toBeNull();
  });
});
