import type { ReactNode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AuthRequest } from "../../types/auth";
import { LOCChart } from "../Charts";

// The HTML legend is real; chart geometry is not available in jsdom.
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PieChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pie: ({
    data,
    onDoubleClick,
    onMouseEnter,
    onMouseLeave,
  }: {
    data: { name: string; value: number }[];
    onDoubleClick: (entry: unknown) => void;
    onMouseEnter: (entry: unknown, index: number) => void;
    onMouseLeave: () => void;
  }) => (
    <div>
      {data.map((entry, index) => (
        <button
          key={entry.name}
          type="button"
          onDoubleClick={() => onDoubleClick(entry)}
          onMouseEnter={() => onMouseEnter(entry, index)}
          onMouseLeave={onMouseLeave}
        >
          Slice {entry.name}
        </button>
      ))}
    </div>
  ),
  Tooltip: () => null,
  LineChart: () => null,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Legend: () => null,
  BarChart: () => null,
  Bar: () => null,
}));

function record(id: string, loc: string): AuthRequest {
  return {
    id,
    patientId: `Sample ${id}`,
    memberId: "",
    authNumber: "",
    groupNumber: "",
    dateOfBirth: "",
    date: new Date(2026, 10, 30),
    dateStr: "2026-11-30",
    facility: "Sample Facility",
    payer: "Sample Payer",
    loc,
    status: "Approved",
    requestedDays: 5,
    approvedDays: 5,
    urSpecialist: "Unassigned",
  };
}

const data = [
  record("1", "OP"),
  record("2", "Outpatient"),
  record("3", "Residential"),
  record("4", "Unspecified"),
];

describe("LOCChart", () => {
  it("shows normalized category counts and percentages", () => {
    render(<LOCChart data={data} darkMode={false} />);
    const table = screen.getByRole("table", {
      name: "Level of care distribution",
    });
    for (const [name, count, share] of [
      ["OP", "2", "50.0%"],
      ["RTC", "1", "25.0%"],
      ["UNKNOWN", "1", "25.0%"],
    ]) {
      const heading = within(table).getByRole("rowheader", { name });
      const row = within(heading.closest("tr")!);
      expect(row.getByText(count)).toBeInTheDocument();
      expect(row.getByText(share)).toBeInTheDocument();
    }
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("Authorizations")).toBeInTheDocument();
  });

  it("supports a single click on the accessible legend control", () => {
    const onLocDoubleClick = vi.fn();
    render(
      <LOCChart
        data={data}
        darkMode={true}
        onLocDoubleClick={onLocDoubleClick}
      />
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle OP level of care filter" })
    );
    expect(onLocDoubleClick).toHaveBeenCalledExactlyOnceWith("OP");
  });

  it("preserves double-click filtering on pie slices", () => {
    const onLocDoubleClick = vi.fn();
    render(
      <LOCChart
        data={data}
        darkMode={false}
        onLocDoubleClick={onLocDoubleClick}
      />
    );
    fireEvent.doubleClick(screen.getByRole("button", { name: "Slice RTC" }));
    expect(onLocDoubleClick).toHaveBeenCalledExactlyOnceWith("RTC");
  });

  it("shows an explicit empty state without invalid percentages", () => {
    render(<LOCChart data={[]} darkMode={false} />);
    expect(
      screen.getByText(
        "No level of care data available for the selected filters."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
  });
  it("shows every hovered category in the same fixed readout outside the plot", () => {
    render(<LOCChart data={[...data, record("5", "IOP")]} darkMode={false} />);
    const plot = screen.getByTestId("loc-chart-plot");
    expect(plot).toHaveClass("h-56", "w-full");
    for (const [name, count] of [
      ["OP", "2"],
      ["RTC", "1"],
      ["UNKNOWN", "1"],
      ["IOP", "1"],
    ]) {
      const slice = screen.getByRole("button", { name: `Slice ${name}` });
      fireEvent.mouseEnter(slice);
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip).toHaveTextContent(`${name}: ${count}`);
      expect(plot).not.toContainElement(tooltip);
      expect(tooltip.parentElement).toBe(plot.nextElementSibling);
      expect(within(plot).getByText("5")).toBeVisible();
      fireEvent.mouseLeave(slice);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    }
  });

  it("clears the readout when the filtered dataset changes", () => {
    const { rerender } = render(
      <LOCChart data={[record("1", "OP")]} darkMode={false} />
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Slice OP" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("OP: 1");
    rerender(<LOCChart data={[record("2", "PHP")]} darkMode={false} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Slice PHP" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("PHP: 1");
  });

  it("keeps the readout stationary on mouse movement and clears it on leaving the plot", () => {
    render(<LOCChart data={data} darkMode={false} />);
    const plot = screen.getByTestId("loc-chart-plot");
    const readout = plot.nextElementSibling;
    expect(readout).toHaveClass("min-h-6");
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Slice OP" }));
    const tooltip = screen.getByRole("tooltip");
    fireEvent.mouseMove(plot, { clientX: 200, clientY: 120 });
    fireEvent.mouseMove(plot, { clientX: 120, clientY: 200 });
    expect(screen.getByRole("tooltip")).toBe(tooltip);
    expect(tooltip.parentElement).toBe(readout);
    expect(tooltip).toHaveTextContent("OP: 2");
    fireEvent.mouseLeave(plot);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(plot.nextElementSibling).toBe(readout);
  });
});
