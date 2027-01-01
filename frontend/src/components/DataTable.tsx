import { useEffect, useMemo, useRef, useState } from "react";
import "../styles/authorization-table.css";
import type { AuthRequest } from "../types/auth";
import { format } from "date-fns";
import { cn } from "../utils/cn";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Eye,
  Plus,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import type { WorkflowViewMode } from "../hooks/useWorkflowViewMode";
import { normalizeLoc } from "../utils/levelOfCare";
import { AuthorizationQualityIndicator } from "./authorizations/AuthorizationQualityIndicator";
import { Button } from "./ui/Button";
import { SelectField } from "./ui/SelectField";
import { StatusIndicator, type StatusTone } from "./ui/StatusIndicator";

interface DataTableProps {
  data: AuthRequest[];
  darkMode: boolean;
  onView?: (auth: AuthRequest) => void;
  onAssessment?: (auth: AuthRequest) => void;
  onEdit?: (auth: AuthRequest) => void;
  onDelete?: (auth: AuthRequest) => void;
  onVoid?: (auth: AuthRequest) => void;
  onRestore?: (auth: AuthRequest) => void;
  deletingId?: string | null;
  showActions?: boolean;
  workflowViewMode?: WorkflowViewMode;
}

type SortField = keyof Pick<
  AuthRequest,
  "date" | "patientId" | "loc" | "facility" | "status" | "requestedDays"
>;
type SortOrder = "asc" | "desc";

function parseDateOnly(value?: string | null) {
  if (!value) {
    return null;
  }

  const date = new Date(`${value}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
}

function formatDateOnly(value?: string | null) {
  const date = parseDateOnly(value);

  if (!date) {
    return "Not set";
  }

  return format(date, "MMM d, yyyy");
}

function isClosedStatus(status: AuthRequest["status"]) {
  return ["Completed", "Discharged", "No PA Required"].includes(status);
}

function calculateDaysUntil(value?: string | null) {
  const date = parseDateOnly(value);

  if (!date) {
    return null;
  }

  const today = new Date();
  const startOfToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  );
  const startOfDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  const millisecondsPerDay = 1000 * 60 * 60 * 24;

  return Math.ceil(
    (startOfDate.getTime() - startOfToday.getTime()) / millisecondsPerDay
  );
}

function getScheduleCue(row: AuthRequest) {
  const reviewDaysUntil = calculateDaysUntil(row.reviewDueDate);
  const lcdDaysUntil = calculateDaysUntil(row.authEndDate);

  if (["Completed", "Discharged", "No PA Required"].includes(row.status)) {
    return "Closed";
  }

  if (reviewDaysUntil !== null && reviewDaysUntil < 0) {
    return `Overdue review ${Math.abs(reviewDaysUntil)}d`;
  }

  if (reviewDaysUntil === 0) {
    return "Review due today";
  }

  if (reviewDaysUntil !== null && reviewDaysUntil <= 7) {
    return `Review due in ${reviewDaysUntil}d`;
  }

  if (lcdDaysUntil !== null && lcdDaysUntil < 0) {
    return `LCD passed ${Math.abs(lcdDaysUntil)}d`;
  }

  if (lcdDaysUntil === 0) {
    return "LCD today";
  }

  if (lcdDaysUntil !== null && lcdDaysUntil <= 7) {
    return `LCD in ${lcdDaysUntil}d`;
  }

  if (!row.reviewDueDate && !row.authEndDate) {
    return "No schedule date";
  }

  return "Scheduled";
}

function getDaysConfirmationCue(row: AuthRequest) {
  if (Number(row.approvedDays) > 0) {
    return "Confirmed from approved days";
  }

  if (Number(row.requestedDays) > 0) {
    return "Days not confirmed";
  }

  return "No days recorded";
}

function getScheduleCueColor(row: AuthRequest) {
  const reviewDaysUntil = calculateDaysUntil(row.reviewDueDate);
  const lcdDaysUntil = calculateDaysUntil(row.authEndDate);

  if (["Completed", "Discharged", "No PA Required"].includes(row.status)) {
    return "text-[color:var(--cqf-text-muted)]";
  }

  if (
    (reviewDaysUntil !== null && reviewDaysUntil < 0) ||
    (lcdDaysUntil !== null && lcdDaysUntil < 0)
  ) {
    return "text-[color:var(--cqf-danger)]";
  }

  if (
    (reviewDaysUntil !== null && reviewDaysUntil <= 7) ||
    (lcdDaysUntil !== null && lcdDaysUntil <= 7)
  ) {
    return "text-[color:var(--cqf-warning)]";
  }

  if (!row.reviewDueDate && !row.authEndDate) {
    return "text-[color:var(--cqf-text-muted)]";
  }

  return "text-[color:var(--cqf-success)]";
}

function calculateTurnaroundDays(
  submittedAt?: string | null,
  decisionAt?: string | null
) {
  if (!submittedAt || !decisionAt) {
    return "Pending";
  }

  const submittedDate = new Date(submittedAt);
  const decisionDate = new Date(decisionAt);

  if (
    Number.isNaN(submittedDate.getTime()) ||
    Number.isNaN(decisionDate.getTime())
  ) {
    return "Pending";
  }

  const millisecondsPerDay = 1000 * 60 * 60 * 24;
  const difference = decisionDate.getTime() - submittedDate.getTime();
  const days = Math.max(0, Math.ceil(difference / millisecondsPerDay));

  return `${days} day${days === 1 ? "" : "s"}`;
}

function calculateDaysSince(date: Date) {
  const today = new Date();
  const startOfToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  );
  const startOfDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  const millisecondsPerDay = 1000 * 60 * 60 * 24;

  return Math.max(
    0,
    Math.floor(
      (startOfToday.getTime() - startOfDate.getTime()) / millisecondsPerDay
    )
  );
}

function getWorkflowCue(row: AuthRequest) {
  const status = String(row.status);
  const daysSinceAuthDate = calculateDaysSince(row.date);

  if (status === "Pending") {
    return daysSinceAuthDate === 0
      ? "Pending today"
      : `Pending ${daysSinceAuthDate}d`;
  }

  if (status === "P2P") {
    return "Peer review needed";
  }

  if (status === "Appealed") {
    return "Appeal pending";
  }

  if (status === "Denied") {
    return "Follow-up needed";
  }

  if (
    status === "Approved" &&
    row.requestedDays > 0 &&
    row.approvedDays > 0 &&
    row.approvedDays < row.requestedDays
  ) {
    return "Partial approval";
  }

  if (status === "Approved") {
    return "Complete";
  }

  if (status === "No PA Required") {
    return "No PA required";
  }

  if (status === "Completed") {
    return "Completed";
  }

  if (status === "Discharged") {
    return "Discharged";
  }

  return "Review status";
}

function getWorkflowCueColor(status: AuthRequest["status"]) {
  const cleanStatus = String(status);

  if (cleanStatus === "Pending") {
    return "text-[color:var(--cqf-warning)]";
  }

  if (cleanStatus === "P2P" || cleanStatus === "Appealed") {
    return "text-[color:var(--cqf-info)]";
  }

  if (cleanStatus === "Denied") {
    return "text-[color:var(--cqf-danger)]";
  }

  if (cleanStatus === "Approved") {
    return "text-[color:var(--cqf-success)]";
  }

  return "text-[color:var(--cqf-text-secondary)]";
}

const PAGE_SIZES = [10, 25, 50] as const;
type PageSize = (typeof PAGE_SIZES)[number];

function displayLoc(loc: AuthRequest["loc"]): string {
  const normalized = normalizeLoc(loc);
  return normalized === "UNKNOWN"
    ? String(loc ?? "").trim() || "UNKNOWN"
    : normalized;
}

function getStatusTone(status: AuthRequest["status"]): StatusTone {
  switch (status) {
    case "Approved":
      return "success";
    case "Denied":
      return "danger";
    case "Pending":
      return "warning";
    case "P2P":
    case "Appealed":
      return "info";
    default:
      return "neutral";
  }
}

const headerClass =
  "sticky top-0 z-10 border-b border-[var(--cqf-border)] " +
  "bg-[var(--cqf-surface-subtle)] px-2 py-2 text-left " +
  "text-xs font-semibold text-[color:var(--cqf-text-secondary)]";
const cellClass =
  "border-b border-[var(--cqf-border)] px-2 py-2 align-top text-[13px]";
const secondaryText = "text-xs text-[color:var(--cqf-text-secondary)]";
const actionClass =
  "cqf-action inline-flex min-h-11 sm:min-h-7 items-center gap-1 px-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

export function DataTable({
  data,
  onView,
  onAssessment,
  onEdit,
  onDelete,
  onVoid,
  onRestore,
  deletingId,
  showActions = true,
  workflowViewMode = "relaxed",
}: DataTableProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [sortField, setSortField] = useState<SortField>("date");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(10);
  const viewportRef = useRef<HTMLDivElement>(null);

  const isDetailedView = workflowViewMode === "detailed";
  const hasActions =
    showActions && Boolean(onView || onAssessment || onEdit || onVoid || onRestore || onDelete);
  const emptyStateColSpan = 6 + (isDetailedView ? 2 : 0) + (hasActions ? 1 : 0);

  const query = searchTerm.trim().toLowerCase();
  const filteredData = useMemo(() => {
    if (!query) return data;
    return data.filter((item) =>
      [
        item.patientId,
        item.memberId,
        item.authNumber,
        item.groupNumber,
        item.facility,
        item.urSpecialist,
        item.payer,
        item.loc,
      ].some((value) => String(value ?? "").toLowerCase().includes(query)) ||
      normalizeLoc(item.loc).toLowerCase().includes(query)
    );
  }, [data, query]);

  const filteredAndSortedData = useMemo(() => {
    const locValues = new Map<AuthRequest["loc"], string>();
    const sortValue = (item: AuthRequest): string | number => {
      if (sortField === "date") return item.date.getTime();
      if (sortField === "loc") {
        const cached = locValues.get(item.loc);
        if (cached !== undefined) return cached;
        const value = displayLoc(item.loc);
        locValues.set(item.loc, value);
        return value;
      }
      return item[sortField];
    };
    return [...filteredData].sort((a, b) => {
      const aVal = sortValue(a);
      const bVal = sortValue(b);
      if (aVal < bVal) return sortOrder === "asc" ? -1 : 1;
      if (aVal > bVal) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });
  }, [filteredData, sortField, sortOrder]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredAndSortedData.length / pageSize)
  );
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const endIndex = Math.min(
    startIndex + pageSize,
    filteredAndSortedData.length
  );
  const paginatedData = filteredAndSortedData.slice(startIndex, endIndex);

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, totalPages));
    setConfirmingDeleteId(null);
  }, [totalPages]);

  useEffect(() => {
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }, [safeCurrentPage, pageSize, searchTerm, sortField, sortOrder]);

  function handleSort(field: SortField) {
    setConfirmingDeleteId(null);
    setCurrentPage(1);
    if (field === sortField) {
      setSortOrder((order) => (order === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortOrder("desc");
    }
  }

  function updateSearch(value: string) {
    setSearchTerm(value);
    setCurrentPage(1);
    setConfirmingDeleteId(null);
  }

  function goToPage(page: number) {
    setCurrentPage(Math.max(1, Math.min(page, totalPages)));
    setConfirmingDeleteId(null);
  }

  function renderSortHeader(field: SortField, label: string) {
    const isActive = sortField === field;
    const Icon = isActive
      ? sortOrder === "asc"
        ? ArrowUp
        : ArrowDown
      : ArrowUpDown;
    return (
      <th
        role="columnheader"
        scope="col"
        className={headerClass}
        aria-sort={
          isActive
            ? sortOrder === "asc"
              ? "ascending"
              : "descending"
            : undefined
        }
      >
        <button
          type="button"
          onClick={() => handleSort(field)}
          className="cqf-action cqf-tone-neutral flex min-h-7 items-center gap-1 text-left font-semibold"
        >
          {label}
          <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
        </button>
      </th>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-64">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--cqf-text-muted)]"
          />
          <input
            type="search"
            aria-label="Search authorization records"
            placeholder="Search patient, member ID, auth number, facility..."
            value={searchTerm}
            onChange={(event) => updateSearch(event.target.value)}
            className="h-[var(--cqf-control-height)] w-full rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] pl-9 pr-3 text-[13px] text-[color:var(--cqf-text)] placeholder:text-[color:var(--cqf-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--cqf-focus)]"
          />
        </div>
        {searchTerm && (
          <Button onClick={() => updateSearch("")}>Clear search</Button>
        )}
        <span className={secondaryText}>
          {filteredAndSortedData.length} matching records
        </span>
      </div>

      <div
        ref={viewportRef}
        role="region"
        aria-label="Authorization table scroll area"
        tabIndex={0}
        className="cqf-record-scroll max-h-[min(70dvh,680px)] min-w-0 overflow-auto rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]"
      >
        <table
          role="table"
          aria-label="Authorization records"
          className="cqf-record-table w-full border-separate border-spacing-0 text-[color:var(--cqf-text)]"
        >
          <thead role="rowgroup">
            <tr role="row">
              {renderSortHeader("date", "Date")}
              {renderSortHeader("patientId", "Patient / Payer")}
              {renderSortHeader("facility", "Facility")}
              {renderSortHeader("loc", "LOC")}
              {renderSortHeader("status", "Status")}
              {renderSortHeader("requestedDays", "Days (Req/Appr)")}
              {isDetailedView && (
                <th role="columnheader" scope="col" className={cn(headerClass, "cqf-record-static-header")}>
                  Schedule
                </th>
              )}
              {isDetailedView && (
                <th role="columnheader" scope="col" className={cn(headerClass, "cqf-record-static-header")}>
                  Turnaround
                </th>
              )}
              {hasActions && (
                <th role="columnheader" scope="col" className={cn(headerClass, "text-right", "cqf-record-static-header")}>
                  Actions
                </th>
              )}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {paginatedData.map((row) => (
              <tr
                key={row.id}
                role="row"
                onClick={!showActions && onView ? () => onView(row) : undefined}
                className={cn(
                  "bg-[var(--cqf-surface)] hover:bg-[var(--cqf-surface-hover)] focus-within:bg-[var(--cqf-surface-hover)]",
                  !showActions && onView && "cursor-pointer"
                )}
              >
                <td role="cell" data-label="Date" className={cn(cellClass, "whitespace-nowrap tabular-nums")}>
                  {format(row.date, "MMM d, yyyy")}
                </td>
                <td
                  role="cell"
                  data-label="Patient / Payer"
                  className={cn(
                    cellClass,
                    "min-w-32 max-w-64 break-words [overflow-wrap:anywhere]"
                  )}
                >
                  <div className="flex flex-wrap items-start gap-1">
                  {!showActions && onView ? (
                    <button
                      type="button"
                      className="cqf-action cqf-tone-accent text-left font-medium"
                      aria-label={`View authorization record for ${row.patientId}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onView(row);
                      }}
                    >
                      {row.patientId}
                    </button>
                  ) : (
                    <div className="font-medium">{row.patientId}</div>
                  )}
                  <AuthorizationQualityIndicator alerts={row.qualityAlerts} />
                  </div>
                  <div className={secondaryText}>{row.payer}</div>
                  {row.authNumber && (
                    <div className={secondaryText}>
                      Auth/Ref: {row.authNumber}
                    </div>
                  )}
                </td>
                <td
                  role="cell"
                  data-label="Facility"
                  className={cn(
                    cellClass,
                    "min-w-24 max-w-56 break-words [overflow-wrap:anywhere]"
                  )}
                >
                  {row.facility}
                </td>
                <td
                  role="cell"
                  data-label="LOC"
                  className={cn(
                    cellClass,
                    "min-w-12 max-w-28 break-words [overflow-wrap:anywhere]"
                  )}
                >
                  {displayLoc(row.loc)}
                </td>
                <td role="cell" data-label="Status" className={cn(cellClass, "min-w-28")}>
                  <div className="flex flex-col gap-0.5">
                    <StatusIndicator
                      label={row.status}
                      tone={getStatusTone(row.status)}
                    />
                    <span
                      className={cn(
                        "text-xs font-medium",
                        getWorkflowCueColor(row.status)
                      )}
                    >
                      {getWorkflowCue(row)}
                    </span>
                  </div>
                </td>
                <td role="cell" data-label="Days (Req/Appr)" className={cn(cellClass, "whitespace-nowrap tabular-nums")}>
                  <span
                    className={cn(
                      row.approvedDays < row.requestedDays &&
                        row.status === "Approved" &&
                        "text-[color:var(--cqf-warning)] font-medium"
                    )}
                  >
                    {row.requestedDays} /{" "}
                    {row.status === "Pending" ? "-" : row.approvedDays}
                  </span>
                </td>
                {isDetailedView && (
                  <td role="cell" data-label="Schedule" className={cn(cellClass, "min-w-36")}>
                    {isClosedStatus(row.status) ? (
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs font-medium">
                          Status: {row.status}
                        </span>
                        <span className={secondaryText}>
                          Authorization closed
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-0.5">
                        <div className="text-xs">
                          <span className={secondaryText}>Review Due: </span>
                          {formatDateOnly(row.reviewDueDate)}
                        </div>
                        <span
                          className={cn(
                            "text-xs font-medium",
                            getScheduleCueColor(row)
                          )}
                        >
                          {getScheduleCue(row)}
                        </span>
                        <span className={secondaryText}>
                          {getDaysConfirmationCue(row)}
                        </span>
                      </div>
                    )}
                  </td>
                )}
                {isDetailedView && (
                  <td
                    role="cell"
                    data-label="Turnaround"
                    className={cn(cellClass, "whitespace-nowrap tabular-nums")}
                  >
                    {calculateTurnaroundDays(row.submittedAt, row.decisionAt)}
                  </td>
                )}
                {hasActions && (
                  <td role="cell" data-label="Actions" className={cn(cellClass, "min-w-28")}>
                    <div className="flex flex-wrap items-center justify-end gap-x-1 gap-y-0.5">
                      {onAssessment && !row.isVoided && (
                        <button
                          type="button"
                          onClick={() => onAssessment(row)}
                          className={cn(actionClass, "cqf-tone-accent")}
                          aria-label={`Open clinical assessments for ${row.patientId}`}
                        >
                          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                          Assessment
                        </button>
                      )}
                      {onView && (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmingDeleteId(null);
                            onView(row);
                          }}
                          className={cn(actionClass, "cqf-tone-neutral")}
                          aria-label={`View authorization record for ${row.patientId}`}
                        >
                          <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                          View
                        </button>
                      )}
                      {onEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmingDeleteId(null);
                            onEdit(row);
                          }}
                          className={cn(actionClass, "cqf-tone-accent")}
                          aria-label={`Edit authorization record for ${row.patientId}`}
                        >
                          <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
                          Edit
                        </button>
                      )}
                      {onVoid && !row.isVoided && (
                        <button
                          type="button"
                          onClick={() => onVoid(row)}
                          className={cn(actionClass, "cqf-tone-warning")}
                          aria-label={`Void authorization record for ${row.patientId}`}
                        >
                          Void
                        </button>
                      )}
                      {onRestore && row.isVoided && (
                        <button
                          type="button"
                          onClick={() => onRestore(row)}
                          className={cn(actionClass, "cqf-tone-accent")}
                          aria-label={`Restore authorization record for ${row.patientId}`}
                        >
                          Restore
                        </button>
                      )}
                      {onDelete &&
                        (confirmingDeleteId === row.id ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className={secondaryText}>Delete?</span>
                            <button
                              type="button"
                              onClick={() => {
                                onDelete(row);
                                setConfirmingDeleteId(null);
                              }}
                              disabled={deletingId === row.id}
                              className={cn(actionClass, "cqf-tone-danger")}
                              aria-label={`Confirm delete authorization record for ${row.patientId}`}
                            >
                              {deletingId === row.id ? "Deleting..." : "Yes"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingDeleteId(null)}
                              disabled={deletingId === row.id}
                              className={cn(actionClass, "cqf-tone-neutral")}
                              aria-label={`Cancel delete authorization record for ${row.patientId}`}
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmingDeleteId(row.id)}
                            disabled={deletingId === row.id}
                            className={cn(actionClass, "cqf-tone-danger")}
                            aria-label={`Delete authorization record for ${row.patientId}`}
                          >
                            <Trash2
                              aria-hidden="true"
                              className="h-3.5 w-3.5"
                            />
                            {deletingId === row.id ? "Deleting..." : "Delete"}
                          </button>
                        ))}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {paginatedData.length === 0 && (
              <tr role="row">
                <td
                  role="cell"
                  colSpan={emptyStateColSpan}
                  className="px-3 py-8 text-center text-sm text-[color:var(--cqf-text-secondary)]"
                >
                  No matching records found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--cqf-text-secondary)]">
        <span role="status">
          Showing {filteredAndSortedData.length === 0 ? 0 : startIndex + 1}-
          {endIndex} of {filteredAndSortedData.length} authorizations
        </span>
        <div className="flex flex-wrap items-end gap-2">
          <SelectField
            label="Rows per page"
            value={pageSize}
            onChange={(event) => {
              const next = Number(event.target.value) as PageSize;
              if (PAGE_SIZES.includes(next)) {
                setPageSize(next);
                goToPage(1);
              }
            }}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </SelectField>
          <Button
            onClick={() => goToPage(safeCurrentPage - 1)}
            disabled={safeCurrentPage === 1}
          >
            Previous
          </Button>
          <span className="self-center whitespace-nowrap tabular-nums">
            Page {safeCurrentPage} of {totalPages}
          </span>
          <Button
            onClick={() => goToPage(safeCurrentPage + 1)}
            disabled={safeCurrentPage === totalPages}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
