import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AuthRequest } from "../../types/auth";
import { useAuthorizationForm } from "../useAuthorizationForm";

const existing: AuthRequest = {
  id: "1",
  patientId: "Synthetic Patient",
  memberId: "",
  authNumber: "",
  groupNumber: "",
  dateOfBirth: "",
  date: new Date("2026-03-06T00:00:00Z"),
  dateStr: "2026-03-06",
  facility: "Test Facility",
  payer: "Test Payer",
  loc: "PHP",
  status: "Approved",
  requestedDays: 5,
  approvedDays: 3,
  urSpecialist: "",
  programmingDays: "M-F",
  authEndDate: "2026-03-12",
  reviewDueDate: "2026-03-11",
};

describe("useAuthorizationForm date handling", () => {
  it("preserves persisted dates on load and unrelated field changes", () => {
    const { result } = renderHook(() => useAuthorizationForm());
    act(() => result.current.loadAuthIntoForm(existing));
    act(() =>
      result.current.handleNewAuthFieldChange("clientName", "Updated Patient")
    );
    expect(result.current.newAuthForm.endDate).toBe("2026-03-12");
    expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-11");
    act(() => result.current.handleNewAuthFieldChange("approvedDays", "4"));
    expect(result.current.newAuthForm.endDate).toBe("2026-03-11");
    expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-11");
    act(() => result.current.handleNewAuthFieldChange("approvedDays", "5"));
    expect(result.current.newAuthForm.endDate).toBe("2026-03-12");
    expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-11");
  });

  it("calculates inclusive dates from batched changes, preferring positive approved days", () => {
    const { result } = renderHook(() => useAuthorizationForm());
    act(() => {
      result.current.handleNewAuthFieldChange("admissionDate", "2026-03-06");
      result.current.handleNewAuthFieldChange("programmingDays", "M-F");
      result.current.handleNewAuthFieldChange("requestedDays", "5");
      result.current.handleNewAuthFieldChange("approvedDays", "2");
    });
    expect(result.current.newAuthForm.endDate).toBe("2026-03-09");
    expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-09");
    act(() => result.current.handleNewAuthFieldChange("approvedDays", "0"));
    expect(result.current.newAuthForm.endDate).toBe("2026-03-12");
  });

  it("preserves manually entered review dates when calculating new end dates", () => {
    const { result } = renderHook(() => useAuthorizationForm());
    act(() => {
      result.current.handleNewAuthFieldChange("admissionDate", "2026-03-06");
      result.current.handleNewAuthFieldChange("requestedDays", "2");
      result.current.handleNewAuthFieldChange("linkReviewToEnd", false);
      result.current.handleNewAuthFieldChange("reviewDueDate", "2026-03-20");
      result.current.handleNewAuthFieldChange("requestedDays", "3");
    });
    expect(result.current.newAuthForm.endDate).toBe("2026-03-08");
    expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-20");
  });

  it("clears calculated dates when inputs become invalid, but retains manually entered dates", () => {
    const { result } = renderHook(() => useAuthorizationForm());
    act(() => {
      result.current.handleNewAuthFieldChange("admissionDate", "2026-03-06");
      result.current.handleNewAuthFieldChange("requestedDays", "2");
      result.current.handleNewAuthFieldChange("requestedDays", "1.5");
    });
    expect(result.current.newAuthForm.endDate).toBe("");
    expect(result.current.newAuthForm.reviewDueDate).toBe("");
    act(() => {
      result.current.handleNewAuthFieldChange("endDate", "2026-03-10");
      result.current.handleNewAuthFieldChange("requestedDays", "");
    });
    expect(result.current.newAuthForm.endDate).toBe("2026-03-10");
    expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-10");
  });

  it("resets automatic date state when starting a new authorization or LOC change", () => {
    const { result } = renderHook(() => useAuthorizationForm());
    act(() => result.current.loadAuthIntoForm(existing));
    act(() => result.current.loadLocChangeAuthForm());
    expect(result.current.newAuthForm.endDate).toBe("");
    expect(result.current.newAuthForm.reviewDueDate).toBe("");
    act(() => {
      result.current.handleNewAuthFieldChange("startDate", "2026-03-06");
      result.current.handleNewAuthFieldChange("requestedDays", "2");
    });
    expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-09");
    act(() => result.current.resetNewAuthForm());
    expect(result.current.newAuthForm.reviewDueDate).toBe("");
  });

  it("retains outstanding payer review during LOC changes and clears it on reset", () => {
    const { result } = renderHook(() => useAuthorizationForm());

    act(() => {
      result.current.loadAuthIntoForm(existing);
      result.current.handleNewAuthFieldChange("payerReviewRequired", true);
    });

    expect(result.current.newAuthForm.payerReviewRequired).toBe(true);

    act(() => result.current.loadLocChangeAuthForm());

    expect(result.current.newAuthForm.payerReviewRequired).toBe(true);

    act(() => result.current.resetNewAuthForm());

    expect(result.current.newAuthForm.payerReviewRequired).toBe(false);

    act(() => {
      result.current.handleNewAuthFieldChange("payerReviewRequired", true);

      result.current.loadAuthIntoForm(existing);
    });

    expect(result.current.newAuthForm.payerReviewRequired).toBe(false);
  });
});


it("links admission and review dates independently and preserves exceptions", () => {
  const { result } = renderHook(() => useAuthorizationForm());
  act(() => {
    result.current.handleNewAuthFieldChange("admissionDate", "2026-03-06");
    result.current.handleNewAuthFieldChange("requestedDays", "3");
  });
  expect(result.current.newAuthForm.startDate).toBe("2026-03-06");
  expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-08");
  act(() => {
    result.current.handleNewAuthFieldChange("linkStartToAdmission", false);
    result.current.handleNewAuthFieldChange("startDate", "2026-03-03");
    result.current.handleNewAuthFieldChange("linkReviewToEnd", false);
    result.current.handleNewAuthFieldChange("reviewDueDate", "2026-03-07");
    result.current.handleNewAuthFieldChange("admissionDate", "2026-03-07");
  });
  expect(result.current.newAuthForm.startDate).toBe("2026-03-03");
  expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-07");
  act(() => {
    result.current.handleNewAuthFieldChange("linkStartToAdmission", true);
    result.current.handleNewAuthFieldChange("linkReviewToEnd", true);
  });
  expect(result.current.newAuthForm.startDate).toBe("2026-03-07");
  expect(result.current.newAuthForm.reviewDueDate).toBe("2026-03-09");
});
