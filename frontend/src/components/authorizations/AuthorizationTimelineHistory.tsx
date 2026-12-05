import type { ReactNode } from "react";
import type { AuthEvent } from "../../api/authEvents";
import {
  formatEventDate,
  formatEventTimestamp,
  sortAuthEventsNewestFirst,
} from "../../utils/authEvents";
import { cn } from "../../utils/cn";
import { normalizeLoc, type NormalizedLoc } from "../../utils/levelOfCare";

import { Button } from "../ui/Button";
import { StatusIndicator, type StatusTone } from "../ui/StatusIndicator";

const locColors: Record<NormalizedLoc, string> = {
  DTX: "border-l-[color:var(--cqf-chart-dtx)]",
  RTC: "border-l-[color:var(--cqf-chart-rtc)]",
  PHP: "border-l-[color:var(--cqf-chart-php)]",
  IOP: "border-l-[color:var(--cqf-chart-iop)]",
  OP: "border-l-[color:var(--cqf-chart-op)]",
  UNKNOWN: "border-l-[color:var(--cqf-border-strong)]",
};

interface AuthorizationTimelineHistoryProps {
  events: AuthEvent[];
  authorizationLoc?: string;
  showNotes?: boolean;
  editingEventId?: number | null;
  emptyMessage?: string;
  renderActions?: (event: AuthEvent) => ReactNode;
  onManageDenialFollowUp?: () => void;
}

function getOutcomeTone(outcome: string): StatusTone {
  switch (outcome) {
    case "Approved":
    case "Appeal Approved":
      return "success";
    case "Denied":
    case "Denied with Peer Review Option":
    case "Appeal Denied":
      return "danger";
    case "Pending":
    case "More Information Needed":
    case "Appeal Pending":
      return "warning";
    case "Upheld":
    case "Overturned":
    case "Scheduled":
    case "Submitted":
      return "info";
    default:
      return "neutral";
  }
}

function hasCoverageDetails(event: AuthEvent) {
  return (
    !["Completed", "Discharged", "No PA Required"].includes(event.outcome) &&
    Boolean(
      event.authStartDate ||
        event.authEndDate ||
        event.reviewDueDate ||
        event.requestedDays > 0 ||
        event.approvedDays > 0
    )
  );
}

export function AuthorizationTimelineHistory({
  events,
  authorizationLoc,
  showNotes = true,
  editingEventId = null,
  emptyMessage = "No timeline events recorded yet.",
  renderActions,
  onManageDenialFollowUp,
}: AuthorizationTimelineHistoryProps) {
  const sortedEvents = sortAuthEventsNewestFirst(events);
  const currentLoc = normalizeLoc(authorizationLoc);

  if (sortedEvents.length === 0) {
    return (
      <p className="text-sm text-[color:var(--cqf-text-secondary)]">
        {emptyMessage}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-[color:var(--cqf-text-secondary)]">
        Colored bars use recorded decision LOC when available. Otherwise, the
        current authorization LOC is shown as a reference, not historical
        evidence. Neutral bars indicate an unknown LOC.
      </p>
      <ol aria-label="Authorization event history" className="space-y-2">
      {sortedEvents.map((event) => (
        <li
          key={event.id}
          className={cn(
            "relative border-l-[3px] pl-3",
            locColors[normalizeLoc(event.recordedDecisionLoc ?? authorizationLoc)]
          )}
        >
          <article
            className={cn(
              "min-w-0 rounded-[var(--cqf-radius-sm)] border p-3",
              editingEventId === event.id
                ? "cqf-selected-option"
                : "border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)]"
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h4 className="break-words text-sm font-semibold">
                    {event.eventType}
                  </h4>
                  {event.outcome && (
                    <div className="max-w-full overflow-x-auto">
                      <StatusIndicator
                        label={event.outcome}
                        tone={getOutcomeTone(event.outcome)}
                      />
                    </div>
                  )}
                </div>
                {normalizeLoc(event.recordedDecisionLoc) !== "UNKNOWN" && (
                  <p className="text-xs font-semibold text-[color:var(--cqf-text-secondary)]">
                    Recorded decision LOC: {normalizeLoc(event.recordedDecisionLoc)}
                  </p>
                )}
                {event.recordedDecisionLoc == null && currentLoc !== "UNKNOWN" && (
                  <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                    Current authorization LOC: {currentLoc} (reference)
                  </p>
                )}
                <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                  {formatEventTimestamp(event.eventDate, event.eventTime)}
                </p>
              </div>
              {renderActions && (
                <div className="flex flex-wrap items-center gap-2">
                  {renderActions(event)}
                </div>
              )}
            </div>

            {hasCoverageDetails(event) && (
              <dl className="mt-3 grid grid-cols-2 gap-2 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] p-2 sm:grid-cols-3 xl:grid-cols-5">
                {[
                  ["Start date", formatEventDate(event.authStartDate)],
                  ["End date (LCD)", formatEventDate(event.authEndDate)],
                  ["Next review", formatEventDate(event.reviewDueDate)],
                  ["Requested days", event.requestedDays],
                  ["Approved days", event.approvedDays],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-[color:var(--cqf-text-secondary)]">
                      {label}
                    </dt>
                    <dd className="mt-1 break-words text-[13px] font-medium tabular-nums">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {showNotes && event.notes && (
              <div className="mt-3 border-t border-[var(--cqf-border)] pt-2">
                <p className="text-xs font-medium text-[color:var(--cqf-text-secondary)]">
                  Notes
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words text-[13px]">
                  {event.notes}
                </p>
              </div>
            )}

            {onManageDenialFollowUp && event.outcome === "Denied" && (
              <div className="mt-3">
                <Button onClick={onManageDenialFollowUp}>
                  Track Denial / P2P / Retro
                </Button>
              </div>
            )}
          </article>
        </li>
      ))}
      </ol>
    </div>
  );
}
