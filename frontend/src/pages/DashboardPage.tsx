import type { AuthRequest } from "../types/auth";
import { LOCChart, TrendChart } from "../components/Charts";
import { DataTable } from "../components/DataTable";
import Filters, {
  type LocFilter,
  type WorkQueueFilter,
} from "../components/Filters";
import KPICards from "../components/KPICards";
import { UpcomingWorkflowCard } from "../components/UpcomingWorkflowCard";
import type { WorkflowFocus } from "../components/upcomingWorkflow/workflowModels";
import type { WorkflowViewMode } from "../hooks/useWorkflowViewMode";
import { Notice } from "../components/ui/Notice";
import { SectionPanel } from "../components/ui/SectionPanel";

import type { DateRange } from "../utils/dateRanges";

type DashboardCardKey =
  | "kpis"
  | "trends"
  | "levelOfCare"
  | "upcomingWorkflow"
  | "recentAuthorizations";

type DashboardCardSettings = Record<DashboardCardKey, boolean>;

interface DashboardPageProps {
  darkMode: boolean;
  isLoadingAuths: boolean;
  authsError: string | null;
  dateRange: DateRange;
  setDateRange: (value: DateRange) => void;
  selectedFacility: string;
  setSelectedFacility: (value: string) => void;
  facilities: string[];
  selectedInsurance: string;
  setSelectedInsurance: (value: string) => void;
  insurances: string[];
  selectedLoc: LocFilter;
  setSelectedLoc: (value: LocFilter) => void;
  selectedWorkQueue: WorkQueueFilter;
  setSelectedWorkQueue: (value: WorkQueueFilter) => void;
  onClearFilters: () => void;
  dashboardCardSettings: DashboardCardSettings;
  filteredData: AuthRequest[];
  comparisonFilteredData: AuthRequest[];
  comparisonPeriodLabel: string;
  onViewAuth: (auth: AuthRequest) => void;
  onOpenWorkflowFocus: (focus: WorkflowFocus) => void;
  workflowViewMode: WorkflowViewMode;
}

export function DashboardPage({
  darkMode,
  workflowViewMode,
  isLoadingAuths,
  authsError,
  dateRange,
  setDateRange,
  selectedFacility,
  setSelectedFacility,
  facilities,
  selectedInsurance,
  setSelectedInsurance,
  insurances,
  selectedLoc,
  setSelectedLoc,
  selectedWorkQueue,
  setSelectedWorkQueue,
  onClearFilters,
  dashboardCardSettings,
  filteredData,
  comparisonFilteredData,
  comparisonPeriodLabel,
  onViewAuth,
  onOpenWorkflowFocus,
}: DashboardPageProps) {
  const showBothCharts =
    dashboardCardSettings.trends && dashboardCardSettings.levelOfCare;

  return (
    <div data-walkthrough="dashboard-workspace" className="min-w-0 space-y-4">
      {isLoadingAuths && (
        <Notice>Loading authorization records from AuthStatus...</Notice>
      )}

      {authsError && (
        <Notice tone="danger">
          Unable to load AuthStatus backend data: {authsError}
        </Notice>
      )}

      <Filters
        dateRange={dateRange}
        setDateRange={setDateRange}
        selectedFacility={selectedFacility}
        setSelectedFacility={setSelectedFacility}
        facilities={facilities}
        selectedInsurance={selectedInsurance}
        setSelectedInsurance={setSelectedInsurance}
        insurances={insurances}
        selectedLoc={selectedLoc}
        setSelectedLoc={setSelectedLoc}
        selectedWorkQueue={selectedWorkQueue}
        setSelectedWorkQueue={setSelectedWorkQueue}
        darkMode={darkMode}
        onClearFilters={onClearFilters}
      />

      {dashboardCardSettings.kpis && (
        <div className="space-y-2">
          <KPICards
            data={filteredData}
            comparisonData={comparisonFilteredData}
            showComparison={dateRange !== "all"}
          />
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            {comparisonPeriodLabel}
          </p>
        </div>
      )}

      {dashboardCardSettings.upcomingWorkflow && (
        <SectionPanel
          title="Upcoming Workflow"
          description="Due dates and status-based follow-up items for the selected filters."
        >
          <UpcomingWorkflowCard
            data={filteredData}
            darkMode={darkMode}
            onOpenWorkflowFocus={onOpenWorkflowFocus}
          />
        </SectionPanel>
      )}

      {dashboardCardSettings.recentAuthorizations && (
        <SectionPanel
          title="Recent Authorizations"
          description="Select a row to view authorization details."
        >
          <DataTable
            data={filteredData}
            darkMode={darkMode}
            onView={onViewAuth}
            showActions={false}
            workflowViewMode={workflowViewMode}
          />
        </SectionPanel>
      )}

      {(dashboardCardSettings.trends || dashboardCardSettings.levelOfCare) && (
        <div
          className={
            showBothCharts
              ? "grid grid-cols-1 gap-4 lg:grid-cols-3"
              : "grid grid-cols-1 gap-4"
          }
        >
          {dashboardCardSettings.trends && (
            <SectionPanel
              title="Authorization Trends"
              className={showBothCharts ? "lg:col-span-2" : undefined}
            >
              <TrendChart data={filteredData} darkMode={darkMode} />
            </SectionPanel>
          )}

          {dashboardCardSettings.levelOfCare && (
            <SectionPanel title="Level of Care Breakdown">
              <LOCChart
                data={filteredData}
                darkMode={darkMode}
                onLocDoubleClick={(loc) => {
                  const nextLoc = loc as LocFilter;
                  setSelectedLoc(selectedLoc === nextLoc ? "All" : nextLoc);
                }}
              />
            </SectionPanel>
          )}
        </div>
      )}
    </div>
  );
}
