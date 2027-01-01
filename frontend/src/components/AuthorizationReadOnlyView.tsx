import { useState } from "react";
import type { AuthEvent } from "../api/authEvents";
import type { AuthRequest } from "../types/auth";
import { AuthorizationRecordTabs, type RecordTab } from "./authorizations/AuthorizationRecordTabs";
import { AuthorizationOverview } from "./authorizations/AuthorizationOverview";
import { ClinicalAssessmentsSection } from "./authorizations/ClinicalAssessmentsSection";
import { formatDateOnly, formatValue } from "./authorizations/recordFormatting";
import { Button } from "./ui/Button";
import { StatusIndicator, type StatusTone } from "./ui/StatusIndicator";
import { AuthorizationDocumentsSection } from "./AuthorizationDocumentsSection";
import { DecisionHistorySection } from "./DecisionHistorySection";
import { AuthorizationTimelineHistory } from "./authorizations/AuthorizationTimelineHistory";
import { Notice } from "./ui/Notice";
import { getFollowUpItems } from "../pages/denialsPipeline/followUpModels";

interface AuthorizationReadOnlyViewProps {
  auth: AuthRequest;
  initialTab?: RecordTab;
  onAssessmentRecordsChanged?: () => void;
  darkMode: boolean;
  workflowViewMode?: "relaxed" | "detailed";
  pdfViewingAllowed?: boolean;
  events: AuthEvent[];
  isLoadingEvents: boolean;
  eventsError: string | null;
  canEdit: boolean;
  onEdit: (auth: AuthRequest) => void;
  onManageDenialFollowUp: (auth: AuthRequest) => void;
}

function isDeniedTimelineEvent(event: AuthEvent) {
  return event.outcome === "Denied";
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

export function AuthorizationReadOnlyView({
  auth,
  initialTab = "overview",
  onAssessmentRecordsChanged,
  darkMode,
  workflowViewMode = "relaxed",
  pdfViewingAllowed = true,
  events,
  isLoadingEvents,
  eventsError,
  canEdit: canEditRecord,
  onEdit,
  onManageDenialFollowUp,
}: AuthorizationReadOnlyViewProps) {
  const [evidenceRevision, setEvidenceRevision] = useState(0);
  const canEdit = canEditRecord && !auth.isVoided;
  const recordEvents = events.filter(
    (event) => String(event.authId) === auth.id
  );
  const labelClass =
    "text-xs font-medium text-[color:var(--cqf-text-secondary)]";
  const valueClass = "mt-1 break-words text-[13px] font-medium";
  const showDenialFollowUpAction =
    canEdit &&
    (getFollowUpItems([auth]).length > 0 ||
      recordEvents.some(isDeniedTimelineEvent));

  const summaryFields = [
    ["Payer Auth / Reference Number", formatValue(auth.authNumber)],
    ["Auth Type", formatValue(auth.authType)],
    ["Facility", formatValue(auth.facility)],
    ["Insurance", formatValue(auth.payer)],
    ["Level of Care", formatValue(auth.loc)],
    [
      "Requested / Approved Days",
      `${auth.requestedDays} / ${
        auth.status === "Pending" ? "-" : auth.approvedDays
      }`,
    ],
    ["Review Due Date", formatDateOnly(auth.reviewDueDate)],
    ["Last Covered Day (LCD)", formatDateOnly(auth.authEndDate)],
  ];

  return (
    <AuthorizationRecordTabs
      key={auth.id}
      initialTab={initialTab}
      header={
        <div className="space-y-3 px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className={labelClass}>Client</p>
              <h2 className="break-words text-lg font-semibold leading-tight">
                {formatValue(auth.patientId)}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <StatusIndicator
                  label={auth.status}
                  tone={getStatusTone(auth.status)}
                />
                {auth.isVoided && (
                  <StatusIndicator label="Voided" tone="neutral" />
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <Button variant="primary" onClick={() => onEdit(auth)}>
                  Edit Auth
                </Button>
              )}
              {showDenialFollowUpAction && (
                <Button onClick={() => onManageDenialFollowUp(auth)}>
                  Manage Denial / P2P / Retro
                </Button>
              )}
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--cqf-border)] pt-3 md:grid-cols-4">
            {summaryFields.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className={labelClass}>{label}</dt>
                <dd className={valueClass}>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      }
      panels={{
        overview: <AuthorizationOverview auth={auth} />,
        timeline: (
          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold">Timeline Events</h3>
              <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
                Most recent events first. Dates and days reflect each recorded
                event, not the current authorization total.
              </p>
            </div>
            {eventsError && <Notice tone="danger">{eventsError}</Notice>}
            {isLoadingEvents ? (
              <Notice>Loading timeline...</Notice>
            ) : !eventsError ? (
              <AuthorizationTimelineHistory
                events={recordEvents}
                authorizationLoc={auth.loc}
                onManageDenialFollowUp={
                  canEdit ? () => onManageDenialFollowUp(auth) : undefined
                }
              />
            ) : null}
          </section>
        ),
        assessments: (active) => (
          <ClinicalAssessmentsSection
            authId={auth.id}
            admissionDate={auth.admissionDate}
            dateOfBirth={auth.dateOfBirth}
            canManage={canEdit}
            events={recordEvents}
            active={active}
            onRecordsChanged={() => {
              setEvidenceRevision((value) => value + 1);
              onAssessmentRecordsChanged?.();
            }}
            pdfViewingAllowed={pdfViewingAllowed}
          />
        ),
        documents: (
          <AuthorizationDocumentsSection
            authId={auth.id}
            darkMode={darkMode}
            canManage={canEdit}
          />
        ),
        decisions: (
          <DecisionHistorySection
            key={evidenceRevision}
            authId={auth.id}
            darkMode={darkMode}
            workflowViewMode={workflowViewMode}
          />
        ),
      }}
    />
  );
}
