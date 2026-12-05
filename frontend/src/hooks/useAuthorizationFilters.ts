import { useEffect, useMemo, useState } from "react";
import { dateRangeLabel, localDateKey, previousDateRange, resolveDateRange, type DateRange } from "../utils/dateRanges";

import type { LocFilter, WorkQueueFilter } from "../components/Filters";
import type { AuthRequest } from "../types/auth";
import { normalizeLoc } from "../utils/levelOfCare";

export type { DateRange } from "../utils/dateRanges";

function matchesWorkQueueFilter(
  item: AuthRequest,
  workQueueFilter: WorkQueueFilter
) {
  if (workQueueFilter === "All") {
    return true;
  }

  if (workQueueFilter === "Needs Action") {
    return (
      item.status === "Pending" ||
      item.status === "P2P" ||
      item.status === "Appealed" ||
      item.status === "Denied" ||
      (item.status === "Approved" && item.approvedDays < item.requestedDays)
    );
  }

  if (workQueueFilter === "Partial Approvals") {
    return item.status === "Approved" && item.approvedDays < item.requestedDays;
  }

  return item.status === workQueueFilter;
}

function matchesLocFilter(item: AuthRequest, locFilter: LocFilter) {
  if (locFilter === "All") {
    return true;
  }

  return normalizeLoc(item.loc) === locFilter;
}

function getComparisonPeriodLabel(range: DateRange) {
  if (typeof range === "object") {
    const previous = previousDateRange(range);
    return previous ? `Compared with ${dateRangeLabel(previous)}` : "Comparison unavailable";
  }
  if (range === "all") {
    return "Showing all authorization records";
  }

  if (range === "7d") {
    return "Compared with the previous 7 days";
  }

  if (range === "90d") {
    return "Compared with the previous 90 days";
  }

  return "Compared with the previous 30 days";
}

interface UseAuthorizationFiltersArgs {
  authRequests: AuthRequest[];
  facilityOptions: string[];
  insuranceOptions: string[];
}

export function useAuthorizationFilters({
  authRequests,
  facilityOptions,
  insuranceOptions,
}: UseAuthorizationFiltersArgs) {
  const [dateRange, setDateRange] = useState<DateRange>("30d");
  const [selectedFacility, setSelectedFacility] = useState("All");
  const [selectedInsurance, setSelectedInsurance] = useState("All");
  const [selectedLoc, setSelectedLoc] = useState<LocFilter>("All");
  const [selectedWorkQueue, setSelectedWorkQueue] =
    useState<WorkQueueFilter>("All");

  const calendarData = useMemo(() => authRequests.filter((item) =>
    (selectedFacility === "All" || item.facility === selectedFacility) &&
    (selectedInsurance === "All" || item.payer === selectedInsurance) &&
    matchesLocFilter(item, selectedLoc) && matchesWorkQueueFilter(item, selectedWorkQueue)
  ), [authRequests, selectedFacility, selectedInsurance, selectedLoc, selectedWorkQueue]);

  const filteredData = useMemo(() => {
    const bounds = resolveDateRange(dateRange);
    return calendarData.filter((item) => {
      const day = localDateKey(item.date);
      return dateRange === "all" || (!!bounds && day >= bounds.start && day <= bounds.end);
    });
  }, [calendarData, dateRange]);

  const comparisonFilteredData = useMemo(() => {
    if (dateRange === "all") {
      return [];
    }
    const current = resolveDateRange(dateRange);
    const previous = current ? previousDateRange(current) : null;
    if (!previous) return [];
    return calendarData.filter((item) => {
      const day = localDateKey(item.date);
      return day >= previous.start && day <= previous.end;
    });
  }, [calendarData, dateRange]);

  const handleClearFilters = () => {
    setDateRange("30d");
    setSelectedFacility("All");
    setSelectedInsurance("All");
    setSelectedWorkQueue("All");
    setSelectedLoc("All");
  };

  useEffect(() => {
    if (!facilityOptions.includes(selectedFacility)) {
      setSelectedFacility("All");
    }
  }, [facilityOptions, selectedFacility]);

  useEffect(() => {
    if (!insuranceOptions.includes(selectedInsurance)) {
      setSelectedInsurance("All");
    }
  }, [insuranceOptions, selectedInsurance]);

  return {
    dateRange,
    setDateRange,
    selectedFacility,
    setSelectedFacility,
    selectedInsurance,
    setSelectedInsurance,
    selectedLoc,
    setSelectedLoc,
    selectedWorkQueue,
    setSelectedWorkQueue,
    filteredData,
    calendarData,
    comparisonFilteredData,
    comparisonPeriodLabel: getComparisonPeriodLabel(dateRange),
    handleClearFilters,
  };
}
