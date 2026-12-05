import { useEffect, useState } from "react";
import type { AuthRequest } from "../../types/auth";
import { Button } from "../../components/ui/Button";
import { SectionPanel } from "../../components/ui/SectionPanel";
import { Notice } from "../../components/ui/Notice";
import { StatusIndicator } from "../../components/ui/StatusIndicator";
import { DecisionHistorySection } from "../../components/DecisionHistorySection";
import { cn } from "../../utils/cn";
import { SelectedAuthorizationBanner } from "./SelectedAuthorizationBanner";
import { FollowUpFieldGroup, FollowUpFields, type FollowUpField } from "./followUpControls";
import { useFollowUpForms, type SaveFollowUp } from "./useFollowUpForms";
import {
  APPEAL_OUTCOME_OPTIONS, DENIAL_LEVEL_OF_CARE_OPTIONS, DENIAL_REASON_OPTIONS,
  DENIAL_SOURCE_OPTIONS, FOLLOW_UP_TYPES, P2P_OUTCOME_OPTIONS, RETRO_OUTCOME_OPTIONS,
  formatDate, getFollowUpItems, isDecisionOutcome, isFollowUpOverdue, isResolved, type FollowUpType, type DenialFormState,
  type P2PFormState, type AppealFormState, type RetroFormState,
} from "./followUpModels";

const denialFields: FollowUpField<DenialFormState>[] = [
  { key: "denialReasonCategory", label: "Reason Category", options: DENIAL_REASON_OPTIONS },
  { key: "deniedDays", label: "Denied Days", type: "number", help: "Enter the payer's actual denied days. Do not infer days from the issuance date." },
  { key: "denialDate", label: "Denial Issued Date", type: "date" },
  { key: "denialThroughDate", label: "Denied Through Date", type: "date", help: "Optional denied service date, not a follow-up deadline." },
  { key: "denialLevelOfCare", label: "Denied LOC", options: DENIAL_LEVEL_OF_CARE_OPTIONS },
  { key: "denialSource", label: "Denial Source", options: DENIAL_SOURCE_OPTIONS },
  { key: "denialReasonNotes", label: "Reason Notes", type: "textarea", wide: true },
  { key: "denialPreventionNotes", label: "Prevention Notes", type: "textarea", wide: true },
];

const decisionGuidance = "A recorded decision date and a supported final outcome allow CareQFlow to create decision snapshots under its existing lineage rules. A follow-up outcome does not itself assign new approved days.";

const titles: Record<FollowUpType, string> = { Denial: "Denial details", P2P: "Peer-to-peer review", Appeal: "Appeal details", "Retro Auth": "Retro authorization" };
const descriptions: Record<FollowUpType, string> = {
  Denial: "Record the payer's denial, affected days and prevention information.",
  P2P: "Record the appointment, deadline, reviewer and actual decision. New appointment times use local time.",
  Appeal: "Track appeal submission, deadline and actual payer decision.",
  "Retro Auth": "Record the retrospective review and the service period actually reviewed by the payer.",
};

export function FollowUpFormSections({ selectedAuth, initialType, darkMode, canManageAuthorizations, saveFollowUp, onClearSelectedAuth, onDraftStateChange }: {
  selectedAuth: AuthRequest;
  initialType: FollowUpType;
  darkMode: boolean;
  canManageAuthorizations: boolean;
  saveFollowUp: SaveFollowUp;
  onClearSelectedAuth: () => void;
  onDraftStateChange?: (dirty: boolean) => void;
}) {
  const [active, setActive] = useState<FollowUpType | "Decision History">(initialType);
  const [storedAppointmentHasOffset] = useState(() => /(?:Z|[+-]\d{2}:\d{2})$/.test(selectedAuth.p2pScheduledAt ?? ""));
  const editor = useFollowUpForms({ selectedAuth, canManageAuthorizations, saveFollowUp });
  const { drafts, saving, feedback, dirty, hasChanges, writable, change, discard, mutate } = editor;
  const busy = saving !== null;
  useEffect(() => {
    onDraftStateChange?.(hasChanges);
    return () => onDraftStateChange?.(false);
  }, [hasChanges, onDraftStateChange]);
  const p2pDecision = isDecisionOutcome("P2P", drafts.P2P.p2pOutcome);
  const appealDecision = isDecisionOutcome("Appeal", drafts.Appeal.appealOutcome);
  const retroDecision = isDecisionOutcome("Retro Auth", drafts["Retro Auth"].retroOutcome);
  const recorded = getFollowUpItems([selectedAuth]);
  const savedWorkflow = recorded.find((item) => item.type === active);
  const savedOverdue = savedWorkflow ? isFollowUpOverdue(savedWorkflow) : false;
  const savedResolved = savedWorkflow ? isResolved(savedWorkflow) : false;
  const goBack = () => {
    if (busy || (hasChanges && !window.confirm("Discard unsaved follow-up changes and return to the dashboard?"))) return;
    onClearSelectedAuth();
  };

  const p2pSchedulingFields: FollowUpField<P2PFormState>[] = [
    { key: "p2pRequested", label: "P2P requested", type: "checkbox" },
    { key: "p2pScheduledAt", label: "P2P Scheduled At", type: storedAppointmentHasOffset ? "text" : "datetime-local", help: storedAppointmentHasOffset ? "Enter an ISO date and time with its timezone offset (for example, 2026-01-09T14:30:00-08:00)." : "Enter the appointment in local time." },
    { key: "p2pDeadline", label: "P2P Deadline", type: "date", help: "The payer's deadline, which may differ from the scheduled appointment." },
  ];
  const p2pDecisionFields: FollowUpField<P2PFormState>[] = [
    { key: "p2pReviewer", label: "P2P Reviewer" },
    { key: "p2pOutcome", label: "P2P Outcome", options: P2P_OUTCOME_OPTIONS },
    { key: "p2pDecidedAt", label: "P2P Decision Date", type: "date", required: p2pDecision },
    { key: "p2pNotes", label: "P2P Notes", type: "textarea", wide: true },
  ];
  const appealSubmissionFields: FollowUpField<AppealFormState>[] = [
    { key: "appealSubmitted", label: "Appeal submitted", type: "checkbox" },
    { key: "appealDeadline", label: "Appeal Deadline", type: "date", help: "Record the applicable payer deadline." },
  ];
  const appealDecisionFields: FollowUpField<AppealFormState>[] = [
    { key: "appealOutcome", label: "Appeal Outcome", options: APPEAL_OUTCOME_OPTIONS },
    { key: "appealDecidedAt", label: "Appeal Decision Date", type: "date", required: appealDecision },
    { key: "appealNotes", label: "Appeal Notes", type: "textarea", wide: true },
  ];
  const retroRequestFields: FollowUpField<RetroFormState>[] = [
    { key: "retroRequested", label: "Retro auth requested", type: "checkbox" },
    { key: "retroDeadline", label: "Retro Follow-up Date", type: "date" },
  ];
  const retroServiceFields: FollowUpField<RetroFormState>[] = [
    { key: "retroReviewedFrom", label: "Reviewed From", type: "date", required: retroDecision },
    { key: "retroReviewedTo", label: "Reviewed Through", type: "date", required: retroDecision },
    { key: "retroReviewedLoc", label: "Reviewed LOC", options: [...DENIAL_LEVEL_OF_CARE_OPTIONS.filter((value) => value !== "Other"), "OP", "Other"], required: retroDecision },
    { key: "retroReason", label: "Retro Reason", required: retroDecision, wide: true },
  ];
  const retroDecisionFields: FollowUpField<RetroFormState>[] = [
    { key: "retroOutcome", label: "Retro Auth Outcome", options: RETRO_OUTCOME_OPTIONS },
    { key: "retroDecidedAt", label: "Retro Decision Date", type: "date", required: retroDecision },
    { key: "retroNotes", label: "Retro Auth Notes", type: "textarea", wide: true },
  ];
  return (
    <div className="space-y-3">
      <SelectedAuthorizationBanner selectedAuth={selectedAuth} onBack={goBack} busy={busy} />
      {!writable && <Notice>Follow-up details can be viewed, but updates are unavailable with the current access or session state.</Notice>}
      <div role="group" aria-label="Follow-up sections" className="flex flex-wrap gap-1 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-2">
        {([...FOLLOW_UP_TYPES, "Decision History"] as const).map((type) => (
          <Button key={type} disabled={busy} aria-pressed={active === type} className={cn(active === type && "cqf-selected-option")} onClick={() => setActive(type)}>{type}{type !== "Decision History" && dirty(type) ? " (unsaved)" : ""}</Button>
        ))}
      </div>
      {active === "Decision History" ? (
        <SectionPanel title="Recorded decisions"><DecisionHistorySection authId={selectedAuth.id} darkMode={darkMode} /></SectionPanel>
      ) : (
        <SectionPanel title={titles[active]} description={descriptions[active]}>
          <div className="space-y-3">
            {active === "Denial" && <Notice tone="info">Denial details describe the payer decision, not an appeal deadline. Saving a new denial records a denied status. Changes to historical denial details do not request a new status.</Notice>}
            {active !== "Denial" && (
              <div role="group" aria-label="Saved workflow status" className="rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Saved workflow status</h3>
                  <StatusIndicator
                    tone={savedOverdue ? "danger" : savedResolved || !savedWorkflow ? "neutral" : "warning"}
                    label={savedOverdue ? "Overdue" : savedResolved ? "Resolved / historical" : savedWorkflow ? "Active / unresolved" : "Not recorded"}
                  />
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-3 text-[13px]">
                  <div className="min-w-0"><dt className="text-xs text-[color:var(--cqf-text-secondary)]">Saved outcome</dt><dd className="mt-1 break-words font-medium">{savedWorkflow?.outcome || "Not recorded"}</dd></div>
                  <div className="min-w-0"><dt className="text-xs text-[color:var(--cqf-text-secondary)]">{active === "P2P" ? "Earliest recorded appointment / deadline" : "Recorded follow-up date"}</dt><dd className="mt-1 font-medium">{formatDate(savedWorkflow?.dueDate ?? "")}</dd></div>
                </dl>
                {dirty(active) && <p className="mt-2 text-xs text-[color:var(--cqf-text-secondary)]">Unsaved edits are not reflected in this summary.</p>}
              </div>
            )}
            {feedback?.type === active && <Notice tone={feedback.error ? "danger" : "success"}>{feedback.message}</Notice>}
            <form aria-label={`${active} tracking form`} noValidate onSubmit={(event) => { event.preventDefault(); void mutate(active); }}>
              <fieldset disabled={!writable || busy} className="min-w-0 space-y-3">
                {active === "Denial" && <FollowUpFields fields={denialFields} draft={drafts.Denial} onChange={(field, value) => change("Denial", field, value)} />}
                {active === "P2P" && (
                  <>
                    <FollowUpFieldGroup title="Request and scheduling" fields={p2pSchedulingFields} draft={drafts.P2P} onChange={(field, value) => change("P2P", field, value)} />
                    <FollowUpFieldGroup title="Reviewer and decision" description={decisionGuidance} fields={p2pDecisionFields} draft={drafts.P2P} onChange={(field, value) => change("P2P", field, value)} />
                  </>
                )}
                {active === "Appeal" && (
                  <>
                    <FollowUpFieldGroup title="Submission and deadline" fields={appealSubmissionFields} draft={drafts.Appeal} onChange={(field, value) => change("Appeal", field, value)} />
                    <FollowUpFieldGroup title="Appeal decision" description={decisionGuidance} fields={appealDecisionFields} draft={drafts.Appeal} onChange={(field, value) => change("Appeal", field, value)} />
                  </>
                )}
                {active === "Retro Auth" && (
                  <>
                    <FollowUpFieldGroup title="Request and follow-up" fields={retroRequestFields} draft={drafts["Retro Auth"]} onChange={(field, value) => change("Retro Auth", field, value)} />
                    <FollowUpFieldGroup title="Reviewed service context" description="Record the actual dates, level of care and reason for the retrospective review. These may differ from the original authorization." fields={retroServiceFields} draft={drafts["Retro Auth"]} onChange={(field, value) => change("Retro Auth", field, value)} />
                    <FollowUpFieldGroup title="Retro decision" description={decisionGuidance} fields={retroDecisionFields} draft={drafts["Retro Auth"]} onChange={(field, value) => change("Retro Auth", field, value)} />
                  </>
                )}
              </fieldset>
              {writable && (
                <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--cqf-border)] pt-3">
                  <span className="mr-auto text-xs text-[color:var(--cqf-text-secondary)]">{dirty(active) ? "Unsaved changes" : "No unsaved changes"}</span>
                  <Button variant="danger" disabled={busy || !recorded.some((item) => item.type === active)} onClick={() => void mutate(active, true)}>Clear {active} Details</Button>
                  <Button disabled={busy || !dirty(active)} onClick={() => discard(active)}>Discard edits</Button>
                  <Button type="submit" variant="primary" disabled={busy || !dirty(active)}>{saving === active ? "Saving..." : `Save ${active} Details`}</Button>
                </div>
              )}
            </form>
          </div>
        </SectionPanel>
      )}
    </div>
  );
}
