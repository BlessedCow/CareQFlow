import { useMemo, useState } from "react";
import type { AuthRequest } from "../../types/auth";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { SectionPanel } from "../../components/ui/SectionPanel";
import { StatusIndicator } from "../../components/ui/StatusIndicator";
import { cn } from "../../utils/cn";
import { followUpControlClass } from "./followUpControls";
import {
  formatDate,
  isFollowUpOverdue,
  isResolved,
  FOLLOW_UP_TYPES,
  type FollowUpListItem,
  type FollowUpType,
} from "./followUpModels";

interface FollowUpDashboardProps {
  data: AuthRequest[];
  darkMode: boolean;
  selectedAuth: AuthRequest | null;
  followUpItems: FollowUpListItem[];
  onSelectAuth: (auth: AuthRequest, type: FollowUpType) => void;
}

const labels: Record<FollowUpType, string> = {
  Denial: "Denials",
  P2P: "P2P",
  Appeal: "Appeals",
  "Retro Auth": "Retro Auths",
};
const pageSize = 25;

export function FollowUpDashboard({
  selectedAuth,
  followUpItems,
  onSelectAuth,
}: FollowUpDashboardProps) {
  const [selectedFilters, setSelectedFilters] = useState<Set<FollowUpType>>(
    () => new Set()
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [workState, setWorkState] = useState("all");
  const [page, setPage] = useState(0);
  const summary = useMemo(() => {
    const counts = Object.fromEntries(
      FOLLOW_UP_TYPES.map((type) => [type, { total: 0, active: 0, overdue: 0 }])
    ) as Record<FollowUpType, { total: number; active: number; overdue: number }>;
    for (const item of followUpItems) {
      const count = counts[item.type];
      count.total++;
      if (!isResolved(item)) count.active++;
      if (isFollowUpOverdue(item)) count.overdue++;
    }
    return counts;
  }, [followUpItems]);
  const [sortOrder, setSortOrder] = useState("priority");
  const invalidRange = !!startDate && !!endDate && startDate > endDate;
  const filtered = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (invalidRange) return [];
    const matches = followUpItems.filter((item) => {
      if (selectedFilters.size && !selectedFilters.has(item.type)) return false;
      if (workState === "open" && isResolved(item)) return false;
      if (workState === "resolved" && !isResolved(item)) return false;
      if (workState === "overdue" && !isFollowUpOverdue(item)) return false;
      if (
        query &&
        ![
          item.auth.patientId,
          item.auth.facility,
          item.auth.payer,
          item.auth.insurancePlan ?? "",
          item.auth.loc,
          item.auth.authNumber,
        ].some((value) => value.toLowerCase().includes(query))
      )
        return false;
      if (startDate && (!item.dueDate || item.dueDate < startDate))
        return false;
      if (endDate && (!item.dueDate || item.dueDate > endDate)) return false;
      return true;
    });
    if (sortOrder === "original") return matches;
    const priority = (item: FollowUpListItem) =>
      isFollowUpOverdue(item) ? 0 : isResolved(item) ? 2 : 1;
    return matches.sort((a, b) => {
      const state = sortOrder === "priority" ? priority(a) - priority(b) : 0;
      return state || (a.dueDate || "9999-99-99").localeCompare(b.dueDate || "9999-99-99");
    });
  }, [
    followUpItems,
    invalidRange,
    selectedFilters,
    workState,
    searchQuery,
    startDate,
    endDate,
    sortOrder,
  ]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  return (
    <div hidden={selectedAuth !== null} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Workflow overview</h3>
        <p className="text-xs text-[color:var(--cqf-text-secondary)]">Select one or more workflow types to filter the queue.</p>
      </div>
      <div
        data-walkthrough="denials-summary"
        className="grid grid-cols-2 gap-2 lg:grid-cols-4"
      >
        {FOLLOW_UP_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            aria-label={`${labels[type]} ${
              summary[type].total
            }`}
            aria-pressed={selectedFilters.has(type)}
            className={cn(
              "rounded-[var(--cqf-radius-md)] border p-3 text-left focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]",
              selectedFilters.has(type)
                ? "border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)]"
                : "border-[var(--cqf-border)] bg-[var(--cqf-surface)] hover:bg-[var(--cqf-surface-hover)]"
            )}
            onClick={() => {
              setPage(0);
              setSelectedFilters((current) => {
                const next = new Set(current);
                if (next.has(type)) next.delete(type);
                else next.add(type);
                return next;
              });
            }}
          >
            <span className="block text-xs font-medium text-[color:var(--cqf-text-secondary)]">
              {labels[type]}
            </span>
            <span className="block text-xl font-semibold tabular-nums">
              {summary[type].total}
            </span>
            <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <span>{summary[type].active} active</span>
              {summary[type].overdue > 0 && (
                <span className="font-semibold text-[color:var(--cqf-danger)]">{summary[type].overdue} overdue</span>
              )}
            </span>
          </button>
        ))}
      </div>
      <div data-walkthrough="denials-follow-up-dashboard">
        <SectionPanel
          title="Follow-up Dashboard"
          description="Select a workflow to open its details. Counts include historical tracking records; use the work-state filter to focus on active work."
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_auto] xl:items-end">
            <label className="space-y-1 text-xs font-medium">
              Search follow-up records
              <input
                type="search"
                value={searchQuery}
                placeholder="Search client, facility, insurance, or LOC"
                className={followUpControlClass}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <label className="space-y-1 text-xs font-medium">
              From (recorded / due date)
              <input
                type="date"
                value={startDate}
                className={followUpControlClass}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <label className="space-y-1 text-xs font-medium">
              To (recorded / due date)
              <input
                type="date"
                value={endDate}
                className={followUpControlClass}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <label className="space-y-1 text-xs font-medium">
              Work state
              <select
                value={workState}
                className={followUpControlClass}
                onChange={(e) => {
                  setWorkState(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">All tracking records</option>
                <option value="open">Active / unresolved</option>
                <option value="overdue">Overdue follow-ups</option>
                <option value="resolved">Resolved / historical</option>
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              Sort by
              <select value={sortOrder} className={followUpControlClass} onChange={(e) => {
                setSortOrder(e.target.value);
                setPage(0);
              }}>
                <option value="priority">Overdue and active first</option>
                <option value="date">Earliest recorded / due date</option>
                <option value="original">Original order</option>
              </select>
            </label>
            <Button
              onClick={() => {
                setSelectedFilters(new Set());
                setSearchQuery("");
                setStartDate("");
                setEndDate("");
                setWorkState("all");
                setSortOrder("priority");
                setPage(0);
              }}
            >
              Clear filters
            </Button>
          </div>
          {invalidRange && (
            <div className="mt-3">
              <Notice tone="danger">
                The end of the date range cannot be before its start.
              </Notice>
            </div>
          )}
          <p
            role="status"
            className="my-3 text-xs text-[color:var(--cqf-text-secondary)]"
          >
            {filtered.length} matching workflow{" "}
            {filtered.length === 1 ? "record" : "records"}
          </p>
          {!filtered.length ? (
            <div className="py-6 text-center">
              <h3 className="text-sm font-semibold">No matching items</h3>
              <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
                No follow-up items match the current filters.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)]">
              <table
                aria-label="Follow-up work queue"
                className="w-full min-w-[720px] text-left text-[13px]"
              >
                <thead className="bg-[var(--cqf-surface-subtle)] text-xs text-[color:var(--cqf-text-secondary)]">
                  <tr>
                    {[
                      "Client / workflow",
                      "Facility / insurance",
                      "LOC",
                      "Recorded / due date",
                      "Outcome / work state",
                    ].map((label) => (
                      <th
                        key={label}
                        scope="col"
                        className="px-3 py-2 font-semibold"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--cqf-border)]">
                  {filtered
                    .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                    .map((item) => (
                      <tr
                        key={`${item.auth.id}-${item.type}`}
                        className={cn("hover:bg-[var(--cqf-surface-hover)] align-top", isFollowUpOverdue(item) && "bg-[var(--cqf-danger-surface)]")}
                      >
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            className="text-left font-semibold text-[color:var(--cqf-accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]"
                            onClick={() => onSelectAuth(item.auth, item.type)}
                          >
                            {item.type}: {item.auth.patientId}
                          </button>
                          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                            {item.reason}
                          </p>
                        </td>
                        <td className="px-3 py-2">
                          {item.auth.facility}
                          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                            {item.auth.payer}
                            {item.auth.insurancePlan
                              ? ` · ${item.auth.insurancePlan}`
                              : ""}
                          </p>
                        </td>
                        <td className="px-3 py-2">{item.auth.loc}</td>
                        <td className="px-3 py-2">
                          <span className="block">
                            {item.type === "Denial"
                              ? "Recorded: "
                              : item.type === "P2P"
                              ? "Next: "
                              : "Due: "}
                            {formatDate(item.dueDate)}
                          </span>
                          {item.type === "P2P" && item.auth.p2pScheduledAt && (
                            <span className="block text-xs">
                              Appointment:{" "}
                              {item.auth.p2pScheduledAt.replace("T", " ")}
                            </span>
                          )}
                          {item.type === "P2P" && item.auth.p2pDeadline && (
                            <span className="block text-xs">
                              Deadline: {formatDate(item.auth.p2pDeadline)}
                            </span>
                          )}
                          {item.type === "Denial" &&
                            item.auth.denialThroughDate && (
                              <span className="block text-xs">
                                Denied through:{" "}
                                {formatDate(item.auth.denialThroughDate)}
                              </span>
                            )}
                        </td>
                        <td className="px-3 py-2">
                          <p>{item.outcome || "Not recorded"}</p>
                          <StatusIndicator
                            tone={
                              isFollowUpOverdue(item)
                                ? "danger"
                                : isResolved(item)
                                ? "neutral"
                                : "warning"
                            }
                            label={
                              isFollowUpOverdue(item)
                                ? "Overdue"
                                : isResolved(item)
                                ? "Resolved / historical"
                                : item.type === "Denial"
                                ? "Denial recorded"
                                : "Active / unresolved"
                            }
                          />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && (
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              <span className="text-xs">
                Page {currentPage + 1} of {pages}
              </span>
              <Button
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous
              </Button>
              <Button
                disabled={currentPage === pages - 1}
                onClick={() => setPage(currentPage + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </SectionPanel>
      </div>
    </div>
  );
}
