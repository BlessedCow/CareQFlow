import { Button } from "./ui/Button";
import { SelectField } from "./ui/SelectField";
import { DateRangeControl } from "./ui/DateRangeControl";
import { dateRangeLabel, type DateRange } from "../utils/dateRanges";

export type WorkQueueFilter =
  | "All"
  | "Needs Action"
  | "Pending"
  | "P2P"
  | "Appealed"
  | "Denied"
  | "Approved"
  | "Completed"
  | "Discharged"
  | "Partial Approvals";

export type LocFilter =
  | "All"
  | "DTX"
  | "RTC"
  | "PHP"
  | "IOP"
  | "OP"
  | "UNKNOWN";

interface FiltersProps {
  dateRange: DateRange;
  setDateRange: (val: DateRange) => void;
  selectedFacility: string;
  setSelectedFacility: (val: string) => void;
  facilities: string[];
  selectedInsurance: string;
  setSelectedInsurance: (val: string) => void;
  insurances: string[];
  selectedLoc: LocFilter;
  setSelectedLoc: (val: LocFilter) => void;
  selectedWorkQueue: WorkQueueFilter;
  setSelectedWorkQueue: (val: WorkQueueFilter) => void;
  darkMode: boolean;
  onClearFilters: () => void;
  hasExtraFilters?: boolean;
  defaultDateRange?: DateRange;
  dateLabel?: string;
}

export default function Filters({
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
  hasExtraFilters = false,
  defaultDateRange = "30d",
  dateLabel = "Date Range",
}: FiltersProps) {
  const hasActiveFilters =
    hasExtraFilters ||
    dateRange !== defaultDateRange ||
    selectedFacility !== "All" ||
    selectedInsurance !== "All" ||
    selectedLoc !== "All" ||
    selectedWorkQueue !== "All";

  const filterSummary = [
    `Date: ${dateRangeLabel(dateRange)}`,
    `Facility: ${selectedFacility}`,
    `Insurance: ${selectedInsurance}`,
    `LOC: ${selectedLoc === "All" ? "All LOCs" : selectedLoc}`,
    `Queue: ${selectedWorkQueue}`,
  ].join(" · ");

  return (
    <section
      aria-label="Authorization filters"
      className="min-w-0 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-3"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <DateRangeControl value={dateRange} onChange={setDateRange} label={dateLabel} />

        <SelectField
          label="Facility"
          value={selectedFacility}
          onChange={(event) => setSelectedFacility(event.target.value)}
        >
          {facilities.map((facility) => (
            <option key={facility} value={facility}>
              {facility}
            </option>
          ))}
        </SelectField>

        <SelectField
          label="Insurance"
          value={selectedInsurance}
          onChange={(event) => setSelectedInsurance(event.target.value)}
        >
          {insurances.map((insurance) => (
            <option key={insurance} value={insurance}>
              {insurance}
            </option>
          ))}
        </SelectField>

        <SelectField
          label="Level of Care"
          value={selectedLoc}
          onChange={(event) => setSelectedLoc(event.target.value as LocFilter)}
        >
          <option value="All">All LOCs</option>
          <option value="DTX">DTX</option>
          <option value="RTC">RTC</option>
          <option value="PHP">PHP</option>
          <option value="IOP">IOP</option>
          <option value="OP">OP</option>
          <option value="UNKNOWN">UNKNOWN</option>
        </SelectField>

        <SelectField
          label="Work Queue"
          value={selectedWorkQueue}
          onChange={(event) =>
            setSelectedWorkQueue(event.target.value as WorkQueueFilter)
          }
        >
          <option value="All">All</option>
          <option value="Needs Action">Needs Action</option>
          <option value="Pending">Pending</option>
          <option value="P2P">P2P</option>
          <option value="Appealed">Appealed</option>
          <option value="Denied">Denied</option>
          <option value="Approved">Approved</option>
          <option value="Completed">Completed</option>
          <option value="Discharged">Discharged</option>
          <option value="Partial Approvals">Partial Approvals</option>
        </SelectField>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cqf-border)] pt-2">
        <p className="min-w-0 flex-1 break-words text-xs leading-5 text-[color:var(--cqf-text-secondary)]">
          <span className="font-medium">Active filters: </span>
          {filterSummary}
        </p>
        <Button onClick={onClearFilters} disabled={!hasActiveFilters}>
          Clear Filters
        </Button>
      </div>
    </section>
  );
}
