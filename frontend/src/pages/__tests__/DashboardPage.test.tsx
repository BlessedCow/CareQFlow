import type { ComponentProps } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AuthRequest, Status } from "../../types/auth";
import { DashboardPage } from "../DashboardPage";

vi.mock("../../components/Charts", () => ({
  TrendChart: () => <div>Trend chart content</div>,
  LOCChart: ({ onLocDoubleClick }: {
    onLocDoubleClick?: (loc: string) => void;
  }) => (
    <button type="button" onDoubleClick={() => onLocDoubleClick?.("RTC")}>
      Sample LOC chart filter
    </button>
  ),
}));

vi.mock("../../components/UpcomingWorkflowCard", () => ({
  UpcomingWorkflowCard: ({ onOpenWorkflowFocus }: {
    onOpenWorkflowFocus: DashboardProps["onOpenWorkflowFocus"];
  }) => (
    <button type="button" onClick={() => onOpenWorkflowFocus({
      tone: "overdue", reviewDue: true, lcd: false,
    })}>
      Workflow content
    </button>
  ),
}));

vi.mock("../../components/DataTable", () => ({
  DataTable: ({ data, onView }: {
    data: AuthRequest[];
    onView?: (auth: AuthRequest) => void;
  }) => (
    <button type="button" onClick={() => data[0] && onView?.(data[0])}>
      Open sample record
    </button>
  ),
}));

type DashboardProps = ComponentProps<typeof DashboardPage>;

const allCards: DashboardProps["dashboardCardSettings"] = {
  kpis: true,
  trends: true,
  levelOfCare: true,
  upcomingWorkflow: true,
  recentAuthorizations: true,
};

function makeRecord(id: string, status: Status): AuthRequest {
  return {
    id,
    patientId: `Sample ${id}`,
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

function renderDashboard(overrides: Partial<DashboardProps> = {}) {
  const props: DashboardProps = {
    darkMode: false,
    isLoadingAuths: false,
    authsError: null,
    dateRange: "30d",
    setDateRange: vi.fn(),
    selectedFacility: "All",
    setSelectedFacility: vi.fn(),
    facilities: ["All"],
    selectedInsurance: "All",
    setSelectedInsurance: vi.fn(),
    insurances: ["All"],
    selectedLoc: "All",
    setSelectedLoc: vi.fn(),
    selectedWorkQueue: "All",
    setSelectedWorkQueue: vi.fn(),
    onClearFilters: vi.fn(),
    dashboardCardSettings: allCards,
    filteredData: [
      makeRecord("1", "Approved"),
      makeRecord("2", "Approved"),
      makeRecord("3", "Denied"),
      makeRecord("4", "Pending"),
    ],
    comparisonFilteredData: [makeRecord("5", "Denied")],
    comparisonPeriodLabel: "Compared with the previous 30 days",
    onViewAuth: vi.fn(),
    onOpenWorkflowFocus: vi.fn(),
    workflowViewMode: "detailed",
    ...overrides,
  };

  render(<DashboardPage {...props} />);
  return props;
}

const regions = [
  ["kpis", "Authorization metrics"],
  ["upcomingWorkflow", "Upcoming Workflow"],
  ["recentAuthorizations", "Recent Authorizations"],
  ["trends", "Authorization Trends"],
  ["levelOfCare", "Level of Care Breakdown"],
] as const;

function metric(label: string) {
  return within(screen.getByText(label, { selector: "dt" }).parentElement!);
}

describe("Dashboard workspace", () => {
  it("exposes the dashboard content as a single walkthrough target", () => {
    renderDashboard();
    const workspace = screen.getByRole("region", { name: "Authorization metrics" })
      .closest('[data-walkthrough="dashboard-workspace"]');
    expect(workspace).not.toBeNull();
    expect(workspace).toContainElement(screen.getByRole("region", { name: "Upcoming Workflow" }));
    expect(workspace).toContainElement(screen.getByRole("region", { name: "Recent Authorizations" }));
  });

  it("forwards the workflow drill-down to the application", () => {
    const props = renderDashboard();
    fireEvent.click(screen.getByRole("button", { name: "Workflow content" }));
    expect(props.onOpenWorkflowFocus).toHaveBeenCalledWith({
      tone: "overdue", reviewDue: true, lcd: false,
    });
  });

  it("places workload and recent authorizations before analytical charts", () => {
    renderDashboard();
    const panels = regions.map(([, name]) =>
      screen.getByRole("region", { name })
    );

    for (let index = 1; index < panels.length; index += 1) {
      expect(
        panels[index - 1].compareDocumentPosition(panels[index]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
  });

  it.each(regions)("honors the %s visibility preference", (key, name) => {
    renderDashboard({
      dashboardCardSettings: { ...allCards, [key]: false },
    });

    expect(screen.queryByRole("region", { name })).not.toBeInTheDocument();

    for (const [otherKey, otherName] of regions) {
      if (otherKey !== key) {
        expect(screen.getByRole("region", { name: otherName })).toBeInTheDocument();
      }
    }
  });

  it.each([
    ["trends", "Authorization Trends"],
    ["levelOfCare", "Level of Care Breakdown"],
  ] as const)("uses full width when only %s is enabled", (key, name) => {
    renderDashboard({
      dashboardCardSettings: {
        ...allCards,
        trends: key === "trends",
        levelOfCare: key === "levelOfCare",
      },
    });

    const panel = screen.getByRole("region", { name });
    expect(panel.parentElement).toHaveClass("grid-cols-1");
    expect(panel.parentElement).not.toHaveClass("lg:grid-cols-3");
    expect(panel).not.toHaveClass("lg:col-span-2");
  });

  it("keeps the record selection callback connected", () => {
    const props = renderDashboard();
    fireEvent.click(screen.getByRole("button", { name: "Open sample record" }));
    expect(props.onViewAuth).toHaveBeenCalledWith(props.filteredData[0]);
  });

  it.each([
    ["All", "RTC"],
    ["RTC", "All"],
  ] as const)("toggles the LOC filter from %s to %s", (selectedLoc, expected) => {
    const props = renderDashboard({ selectedLoc });
    fireEvent.doubleClick(screen.getByRole("button", { name: "Sample LOC chart filter" }));
    expect(props.setSelectedLoc).toHaveBeenCalledWith(expected);
  });
});

describe("Dashboard metrics", () => {
  it("preserves metric definitions and valid period comparisons", () => {
    renderDashboard();

    expect(metric("Total Requests").getByText("4")).toBeInTheDocument();
    expect(metric("Total Requests").getByText("+300%")).toBeInTheDocument();
    expect(metric("Approval Rate").getByText("50%")).toBeInTheDocument();
    expect(metric("Approval Rate").getByText("+50 pts")).toBeInTheDocument();
    expect(metric("Denied").getByText("1")).toBeInTheDocument();
    expect(metric("Pending").getByText("1")).toBeInTheDocument();
  });

  it("includes every status in the denominator without counting other statuses as pending", () => {
    renderDashboard({ filteredData: [
      makeRecord("1", "Approved"), makeRecord("2", "Denied"),
      makeRecord("3", "Pending"), makeRecord("4", "P2P"),
      makeRecord("5", "Appealed"), makeRecord("6", "Completed"),
      makeRecord("7", "Discharged"), makeRecord("8", "No PA Required"),
    ] });
    expect(metric("Total Requests").getByText("8")).toBeInTheDocument();
    expect(metric("Approval Rate").getByText("13%")).toBeInTheDocument();
    expect(metric("Denied").getByText("1")).toBeInTheDocument();
    expect(metric("Pending").getByText("1")).toBeInTheDocument();
  });

  it("does not display a period comparison for all dates", () => {
    renderDashboard({
      dateRange: "all",
      comparisonFilteredData: [],
      comparisonPeriodLabel: "Showing all authorization records",
    });

    const metrics = screen.getByRole("region", { name: "Authorization metrics" });
    expect(within(metrics).queryByText(/\+100%|pts|No prior count|No comparable rate/)).not.toBeInTheDocument();
    expect(metrics.querySelectorAll("dd")).toHaveLength(4);
    expect(screen.getByText("Showing all authorization records")).toBeInTheDocument();
  });

  it("does not invent percentage increases or rate changes from empty baselines", () => {
    renderDashboard({ comparisonFilteredData: [] });

    expect(metric("Total Requests").getByText("No prior count")).toBeInTheDocument();
    expect(metric("Approval Rate").getByText("No comparable rate")).toBeInTheDocument();
    expect(metric("Denied").queryByText("+100%")).not.toBeInTheDocument();
    expect(metric("Pending").queryByText("+100%")).not.toBeInTheDocument();
  });
});
