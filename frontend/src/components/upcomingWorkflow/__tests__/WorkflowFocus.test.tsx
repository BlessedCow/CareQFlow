import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthRequest, Status } from "../../../types/auth";
import { UpcomingWorkflowCard } from "../../UpcomingWorkflowCard";
import { WorkflowFocusNotice } from "../../authorizations/WorkflowFocusNotice";
import {
  getWorkflowFocusResult,
  type WorkflowFocus,
} from "../workflowModels";

function record(id: string, status: Status, overrides: Partial<AuthRequest> = {}): AuthRequest {
  return {
    id,
    patientId: `Sample ${id}`,
    memberId: "",
    authNumber: "",
    groupNumber: "",
    dateOfBirth: "",
    date: new Date(2026, 11, 1),
    dateStr: "2026-12-01",
    facility: "Sample Facility",
    payer: "Sample Payer",
    loc: "RTC",
    status,
    requestedDays: 5,
    approvedDays: status === "Approved" ? 5 : 0,
    urSpecialist: "Unassigned",
    ...overrides,
  };
}

const records = [
  record("pending", "Pending", { reviewDueDate: "2026-12-01", authEndDate: "2026-11-30" }),
  record("approved", "Approved", { reviewDueDate: "2026-12-03" }),
  record("p2p", "P2P"),
  record("appeal", "Appealed"),
  record("denied", "Denied"),
  record("completed", "Completed", { reviewDueDate: "2026-12-01" }),
];

const cases: [string, WorkflowFocus["tone"], string, number][] = [
  ["Overdue Items", "overdue", "pending", 2],
  ["Due Soon", "due", "approved", 1],
  ["Pending Auths", "pending", "pending", 1],
  ["P2P Needed", "p2p", "p2p", 1],
  ["Appeals Pending", "appeal", "appeal", 1],
  ["Denied Auths", "denied", "denied", 1],
  ["Approved Auths", "complete", "approved", 1],
];

describe("workflow drill-down", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12));
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(cases)("opens %s with matching records and count", (label, tone, id, count) => {
    const onOpen = vi.fn();
    render(<UpcomingWorkflowCard data={records} darkMode={false} onOpenWorkflowFocus={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: `Open ${label}: ${count}` }));
    const focus: WorkflowFocus = { tone, reviewDue: true, lcd: true };
    expect(onOpen).toHaveBeenCalledWith(focus);
    const result = getWorkflowFocusResult(records, focus);
    expect(result.records.map((item) => item.id)).toEqual([id]);
    expect(result.itemCount).toBe(count);
  });

  it("respects date-event preferences, including an LCD matching a disabled review", () => {
    const data = [record("lcd", "Approved", {
      reviewDueDate: "2026-12-02", authEndDate: "2026-12-02",
    })];
    const onOpen = vi.fn();
    render(<UpcomingWorkflowCard data={data} darkMode={true} onOpenWorkflowFocus={onOpen} />);
    fireEvent.click(screen.getByText("Filter workflow items"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Review Due" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Overdue Items: 1" }));
    const focus: WorkflowFocus = { tone: "overdue", reviewDue: false, lcd: true };
    expect(onOpen).toHaveBeenCalledWith(focus);
    expect(getWorkflowFocusResult(data, focus)).toEqual({ records: data, itemCount: 1 });
  });

  it("supports zero-count categories without broadening the selected data", () => {
    const data = [records[0]];
    const onOpen = vi.fn();
    render(<UpcomingWorkflowCard data={data} darkMode={false} onOpenWorkflowFocus={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Approved Auths: 0" }));
    const focus: WorkflowFocus = { tone: "complete", reviewDue: true, lcd: true };
    expect(onOpen).toHaveBeenCalledWith(focus);
    expect(getWorkflowFocusResult(data, focus)).toEqual({ records: [], itemCount: 0 });
  });

  it("shows event and record counts separately and clears focus without changing base data", () => {
    function Harness() {
      const [focus, setFocus] = useState<WorkflowFocus | null>({
        tone: "overdue", reviewDue: true, lcd: true,
      });
      const result = focus ? getWorkflowFocusResult(records, focus) : null;
      return (
        <>
          {focus && result && <WorkflowFocusNotice focus={focus} recordCount={result.records.length} itemCount={result.itemCount} onClear={() => setFocus(null)} />}
          <ul aria-label="Matching authorizations">
            {(result?.records ?? records).map((item) => <li key={item.id}>{item.patientId}</li>)}
          </ul>
        </>
      );
    }
    render(<Harness />);
    expect(screen.getByText(/1 matching authorization · 2 matching date-based items/)).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Matching authorizations" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Clear workflow focus" }));
    expect(screen.queryByRole("region", { name: "Workflow focus" })).not.toBeInTheDocument();
    expect(within(list).getAllByRole("listitem")).toHaveLength(records.length);
  });

  it("re-evaluates focus against updated data rather than retaining stale record IDs", () => {
    const focus: WorkflowFocus = { tone: "pending", reviewDue: true, lcd: true };
    expect(getWorkflowFocusResult(records, focus).itemCount).toBe(1);
    const updated = records.map((item): AuthRequest =>
      item.id === "pending" ? { ...item, status: "Approved" } : item
    );
    expect(getWorkflowFocusResult(updated, focus)).toEqual({ records: [], itemCount: 0 });
  });
});
