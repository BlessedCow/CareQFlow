import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthRequest } from "../../../types/auth";
import {
  getDatedWorkflowItems,
  getWorkflowFocusResult,
  getWorkflowItems,
  type WorkflowFilterSettings,
} from "../workflowModels";

const allFilters: WorkflowFilterSettings = {
  reviewDue: true,
  lcd: true,
  pending: true,
  p2p: true,
  appeals: true,
  denied: true,
  approved: true,
};

function record(id: string, overrides: Partial<AuthRequest> = {}): AuthRequest {
  return {
    id,
    patientId: `Sample ${id}`,
    memberId: "",
    authNumber: "",
    groupNumber: "",
    dateOfBirth: "",
    date: new Date(2026, 10, 1),
    dateStr: "2026-11-01",
    facility: "Sample Facility",
    payer: "Sample Payer",
    loc: "RTC",
    status: "Approved",
    requestedDays: 5,
    approvedDays: 5,
    urSpecialist: "Unassigned",
    ...overrides,
  };
}

describe("dated workflow totals", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 2, 12));
  });

  afterEach(() => vi.useRealTimers());

  it("counts every matching event, not just the five displayed items", () => {
    const data = [
      ...Array.from({ length: 8 }, (_, i) =>
        record(`overdue-${i}`, { reviewDueDate: "2026-11-30" })
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        record(`due-${i}`, { authEndDate: "2026-12-04" })
      ),
    ];
    const dated = getDatedWorkflowItems(data, allFilters);
    const summary = getWorkflowItems(data, dated, allFilters);

    expect(dated).toHaveLength(11);
    expect(summary.find((item) => item.label === "Overdue Items")?.count).toBe(
      8
    );
    expect(summary.find((item) => item.label === "Due Soon")?.count).toBe(3);
  });

  it("keeps summary counts consistent with drill-downs for every status and dated event", () => {
    const data = [
      record("pending", { status: "Pending", reviewDueDate: "2026-11-30", authEndDate: "2026-12-01" }),
      record("approved", { authEndDate: "2026-12-04" }),
      record("denied", { status: "Denied" }),
      record("p2p", { status: "P2P" }),
      record("appealed", { status: "Appealed" }),
      record("closed", { status: "Completed" }),
      record("discharged", { status: "Discharged" }),
      record("no-pa", { status: "No PA Required" }),
    ];
    const dated = getDatedWorkflowItems(data, allFilters);
    const summary = getWorkflowItems(data, dated, allFilters);
    expect(summary.map(({ tone, count }) => [tone, count])).toEqual([
      ["overdue", 2], ["due", 1], ["pending", 1], ["p2p", 1],
      ["appeal", 1], ["denied", 1], ["complete", 1],
    ]);
    for (const item of summary) {
      expect(getWorkflowFocusResult(data, { tone: item.tone, reviewDue: true, lcd: true }).itemCount)
        .toBe(item.count);
    }
    expect(getWorkflowFocusResult(data, { tone: "overdue", reviewDue: true, lcd: true }).records)
      .toEqual([data[0]]);
    expect(getWorkflowItems(data, dated, { ...allFilters, pending: false, lcd: false, reviewDue: false })
      .map(({ tone }) => tone)).toEqual(["p2p", "appeal", "denied", "complete"]);
  });

  it("deduplicates an LCD only when the matching review is displayed", () => {
    const data = [
      record("1", { reviewDueDate: "2026-12-04", authEndDate: "2026-12-04" }),
    ];
    expect(
      getDatedWorkflowItems(data, allFilters).map((item) => item.filterKey)
    ).toEqual(["reviewDue"]);
    expect(
      getDatedWorkflowItems(data, { ...allFilters, reviewDue: false }).map(
        (item) => item.filterKey
      )
    ).toEqual(["lcd"]);
    expect(
      getDatedWorkflowItems(data, { ...allFilters, lcd: false }).map(
        (item) => item.filterKey
      )
    ).toEqual(["reviewDue"]);
    expect(
      getDatedWorkflowItems(data, {
        ...allFilters,
        lcd: false,
        reviewDue: false,
      })
    ).toEqual([]);
  });

  it("preserves inactive-status exclusions and the seven-day boundary", () => {
    const data = [
      record("completed", { status: "Completed", reviewDueDate: "2026-11-30" }),
      record("discharged", {
        status: "Discharged",
        reviewDueDate: "2026-12-02",
      }),
      record("no-pa", {
        status: "No PA Required",
        reviewDueDate: "2026-12-02",
      }),
      record("today", { reviewDueDate: "2026-12-02" }),
      record("day-seven", { reviewDueDate: "2026-12-09" }),
      record("day-eight", { reviewDueDate: "2026-12-10" }),
    ];
    expect(
      getDatedWorkflowItems(data, allFilters).map((item) => item.auth.id)
    ).toEqual(["today", "day-seven"]);
  });
});
