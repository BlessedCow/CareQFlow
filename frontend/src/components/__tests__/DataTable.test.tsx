import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AuthRequest, Status } from "../../types/auth";
import { DataTable } from "../DataTable";
import type { StatusTone } from "../ui/StatusIndicator";

const statuses: [Status, StatusTone][] = [
  ["Approved", "success"],
  ["Denied", "danger"],
  ["Pending", "warning"],
  ["P2P", "info"],
  ["Appealed", "info"],
  ["No PA Required", "neutral"],
  ["Completed", "neutral"],
  ["Discharged", "neutral"],
];

function makeRecord(status: Status, index: number): AuthRequest {
  return {
    id: String(index),
    patientId: `Sample ${index}`,
    memberId: "",
    authNumber: "",
    groupNumber: "",
    dateOfBirth: "",
    date: new Date(2026, 8, 1),
    dateStr: "2026-09-01",
    facility: "Sample Facility",
    payer: "Sample Payer",
    loc: "RTC",
    status,
    requestedDays: 5,
    approvedDays: status === "Approved" ? 5 : 0,
    urSpecialist: "Unassigned",
  };
}

describe("DataTable status presentation", () => {
  it("preserves the label and semantic tone of every authorization status", () => {
    render(
      <DataTable
        data={statuses.map(([status], index) => makeRecord(status, index))}
        darkMode={false}
        showActions={false}
      />
    );

    for (const [status, tone] of statuses) {
      const indicator = screen
        .getAllByText(status)
        .find((element) => element.hasAttribute("data-tone"));
      expect(indicator).toHaveAttribute("data-tone", tone);
    }
  });
});

describe("DataTable authorization actions", () => {
  it.each([false, true])(
    "preserves authorization actions with darkMode=%s",
    (darkMode) => {
      const record = makeRecord("Approved", 0);
      const voidedRecord = {
        ...makeRecord("Approved", 1),
        isVoided: true,
      };

      const onView = vi.fn();
      const onEdit = vi.fn();
      const onVoid = vi.fn();
      const onRestore = vi.fn();
      const onDelete = vi.fn();

      render(
        <DataTable
          data={[record, voidedRecord]}
          darkMode={darkMode}
          onView={onView}
          onEdit={onEdit}
          onVoid={onVoid}
          onRestore={onRestore}
          onDelete={onDelete}
        />
      );

      fireEvent.click(
        screen.getByRole("button", {
          name: "View authorization record for Sample 0",
        })
      );
      expect(onView).toHaveBeenCalledWith(record);

      fireEvent.click(
        screen.getByRole("button", {
          name: "Edit authorization record for Sample 0",
        })
      );
      expect(onEdit).toHaveBeenCalledWith(record);

      fireEvent.click(
        screen.getByRole("button", {
          name: "Void authorization record for Sample 0",
        })
      );
      expect(onVoid).toHaveBeenCalledWith(record);

      fireEvent.click(
        screen.getByRole("button", {
          name: "Restore authorization record for Sample 1",
        })
      );
      expect(onRestore).toHaveBeenCalledWith(voidedRecord);

      fireEvent.click(
        screen.getByRole("button", {
          name: "Delete authorization record for Sample 0",
        })
      );
      expect(onDelete).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole("button", {
          name: "Cancel delete authorization record for Sample 0",
        })
      );
      expect(onDelete).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole("button", {
          name: "Delete authorization record for Sample 0",
        })
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Confirm delete authorization record for Sample 0",
        })
      );
      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(onDelete).toHaveBeenCalledWith(record);
    }
  );
});

describe("DataTable work queue", () => {
  function makeRecords(count: number): AuthRequest[] {
    return Array.from({ length: count }, (_, index) => ({
      ...makeRecord("Approved", index),
      date: new Date(2026, 8, index + 1),
    }));
  }

  it("displays and searches normalized LOCs without hiding custom values", () => {
    const records = [
      { ...makeRecord("Approved", 0), loc: "Residential" },
      { ...makeRecord("Approved", 1), loc: "Outpatient" },
      { ...makeRecord("Approved", 2), loc: "Custom LOC" },
    ];

    render(<DataTable data={records} darkMode={false} />);

    expect(
      screen.getByRole("columnheader", { name: "LOC" })
    ).toBeInTheDocument();
    expect(screen.getByText("RTC")).toBeInTheDocument();
    expect(screen.getByText("OP")).toBeInTheDocument();
    expect(screen.getByText("Custom LOC")).toBeInTheDocument();

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search authorization records" }),
      {
        target: { value: "RTC" },
      }
    );
    expect(screen.getByText("Sample 0")).toBeInTheDocument();
    expect(screen.queryByText("Sample 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Sample 2")).not.toBeInTheDocument();
  });

  it("sorts normalized LOC aliases stably and refreshes results for replacement records", () => {
    const records = [
      { ...makeRecord("Approved", 0), loc: "Residential" },
      { ...makeRecord("Approved", 1), loc: "RTC" },
      { ...makeRecord("Approved", 2), loc: "Detox" },
    ];
    const view = render(<DataTable data={records} darkMode={false} />);
    const locSort = screen.getByRole("button", { name: "LOC" });
    fireEvent.click(locSort);
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Sample 0");
    expect(screen.getAllByRole("row")[2]).toHaveTextContent("Sample 1");
    fireEvent.click(locSort);
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Sample 2");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "RTC" } });
    expect(screen.getAllByRole("row")).toHaveLength(3);
    view.rerender(<DataTable data={[{ ...records[0], loc: "OP" }, records[1], records[2]]} darkMode={false} />);
    expect(screen.queryByText("Sample 0")).not.toBeInTheDocument();
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Sample 1");
    expect(records.map((record) => record.id)).toEqual(["0", "1", "2"]);
  });

  it("exposes sort controls and updates the announced sort direction", () => {
    render(<DataTable data={makeRecords(3)} darkMode={false} />);
    const dateHeader = screen.getByRole("columnheader", { name: "Date" });
    const dateSort = within(dateHeader).getByRole("button", { name: "Date" });

    expect(dateHeader).toHaveAttribute("aria-sort", "descending");
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Sample 2");
    fireEvent.click(dateSort);
    expect(dateHeader).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Sample 0");
  });

  it("paginates records and resets to page one when the search changes", () => {
    render(<DataTable data={makeRecords(12)} darkMode={false} />);
    expect(
      screen.getByText("Showing 1-10 of 12 authorizations")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(
      screen.getByText("Showing 11-12 of 12 authorizations")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "Sample 11" },
    });
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
    expect(
      screen.getByText("Showing 1-1 of 1 authorizations")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      screen.getByText("Showing 1-10 of 12 authorizations")
    ).toBeInTheDocument();
  });

  it("supports larger page sizes and resets the current page", () => {
    render(<DataTable data={makeRecords(51)} darkMode={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Rows per page" }), {
      target: { value: "25" },
    });
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(26);
    fireEvent.change(screen.getByRole("combobox", { name: "Rows per page" }), {
      target: { value: "50" },
    });
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(51);
  });

  it("clamps pagination when the external filters reduce the dataset", () => {
    const records = makeRecords(35);
    const { rerender } = render(<DataTable data={records} darkMode={false} />);
    const next = screen.getByRole("button", { name: "Next" });
    fireEvent.click(next);
    fireEvent.click(next);
    fireEvent.click(next);
    expect(screen.getByText("Page 4 of 4")).toBeInTheDocument();
    rerender(<DataTable data={records.slice(0, 21)} darkMode={false} />);
    expect(screen.getByText("Page 3 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    rerender(<DataTable data={records} darkMode={false} />);
    expect(screen.getByText("Page 2 of 4")).toBeInTheDocument();
  });

  it("retains schedule and turnaround information only in detailed view", () => {
    const record = {
      ...makeRecord("Approved", 0),
      reviewDueDate: "2026-09-05",
      submittedAt: "2026-09-01T12:00:00Z",
      decisionAt: "2026-09-03T12:00:00Z",
    };
    const { rerender } = render(
      <DataTable data={[record]} darkMode={false} workflowViewMode="relaxed" />
    );
    expect(
      screen.queryByRole("columnheader", { name: "Schedule" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("columnheader", { name: "Turnaround" })
    ).not.toBeInTheDocument();
    rerender(
      <DataTable data={[record]} darkMode={false} workflowViewMode="detailed" />
    );
    expect(
      screen.getByRole("columnheader", { name: "Schedule" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Turnaround" })
    ).toBeInTheDocument();
    expect(screen.getByText("Sep 5, 2026")).toBeInTheDocument();
    expect(
      screen.getByText("Confirmed from approved days")
    ).toBeInTheDocument();
    expect(screen.getByText("2 days")).toBeInTheDocument();
  });

  it("does not expose mutation actions when the parent provides only view access", () => {
    const record = makeRecord("Approved", 0);
    const onView = vi.fn();
    render(<DataTable data={[record]} darkMode={false} onView={onView} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "View authorization record for Sample 0",
      })
    );
    expect(onView).toHaveBeenCalledWith(record);
    expect(
      screen.queryByRole("button", {
        name: /^(Edit|Void|Restore|Delete) authorization record/,
      })
    ).not.toBeInTheDocument();
  });

  it("preserves dashboard row selection and offers a native view button", () => {
    const record = makeRecord("Approved", 0);
    const onView = vi.fn();
    render(
      <DataTable
        data={[record]}
        darkMode={false}
        showActions={false}
        onView={onView}
      />
    );
    expect(
      screen.queryByRole("columnheader", { name: "Actions" })
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "View authorization record for Sample 0",
      })
    );
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenCalledWith(record);
    fireEvent.click(screen.getAllByRole("row")[1]);
    expect(onView).toHaveBeenCalledTimes(2);
  });

  it("shows an accurate empty count and spans the rendered table columns", () => {
    render(
      <DataTable
        data={[]}
        darkMode={false}
        workflowViewMode="detailed"
        onView={vi.fn()}
      />
    );
    expect(screen.getByText("No matching records found.")).toHaveAttribute(
      "colspan",
      "9"
    );
    expect(
      screen.getByText("Showing 0-0 of 0 authorizations")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });
});


describe("DataTable responsive record layout", () => {
  it("retains labeled cells and a single action set in detailed mode", () => {
    const record = makeRecord("Approved", 0);
    const onView = vi.fn();
    render(
      <DataTable data={[record]} darkMode={false} workflowViewMode="detailed" onView={onView} />
    );
    const table = screen.getByRole("table", { name: "Authorization records" });
    const rows = within(table).getAllByRole("row");
    const labels = within(rows[1]).getAllByRole("cell").map((cell) => cell.getAttribute("data-label"));
    expect(labels).toEqual([
      "Date", "Patient / Payer", "Facility", "LOC", "Status", "Days (Req/Appr)",
      "Schedule", "Turnaround", "Actions",
    ]);
    const action = within(rows[1]).getByRole("button", {
      name: "View authorization record for Sample 0",
    });
    fireEvent.click(action);
    expect(onView).toHaveBeenCalledExactlyOnceWith(record);
  });
});

it("shows live quality details and opens assessment shortcut before other actions", () => {
  const record = {
    ...makeRecord("Approved", 1),
    qualityAlerts: [{
      assessment_id: 12, instrument: "PHQ-9", assessed_at: "2025-01-01",
      issues: ["Assessment date precedes date of birth"],
    }],
  };
  const onAssessment = vi.fn();
  const onView = vi.fn();
  const onEdit = vi.fn();
  const onVoid = vi.fn();
  const { rerender } = render(<DataTable data={[record]} darkMode={false}
    onAssessment={onAssessment} onView={onView} onEdit={onEdit} onVoid={onVoid} />);
  const indicator = screen.getByLabelText("1 data quality issue");
  fireEvent.click(indicator);
  expect(screen.getByText("Assessment date precedes date of birth")).toBeInTheDocument();
  const row = screen.getByText("Sample 1").closest("tr")!;
  const actions = within(row).getAllByRole("button");
  expect(actions.map((button) => button.textContent)).toEqual(["Assessment", "View", "Edit", "Void"]);
  fireEvent.click(screen.getByRole("button", { name: "Open clinical assessments for Sample 1" }));
  expect(onAssessment).toHaveBeenCalledWith(record);
  expect(onView).not.toHaveBeenCalled();

  rerender(<DataTable data={[{ ...record, qualityAlerts: [] }]} darkMode={false} onView={onView} />);
  expect(screen.queryByLabelText("1 data quality issue")).toBeNull();
  expect(screen.queryByRole("button", { name: /Open clinical assessments/ })).toBeNull();
});
