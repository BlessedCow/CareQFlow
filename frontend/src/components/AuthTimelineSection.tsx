import { useState } from "react";
import type { AuthEvent, UpdateAuthEventPayload } from "../api/authEvents";
import { AuthorizationTimelineHistory } from "./authorizations/AuthorizationTimelineHistory";
import { Button } from "./ui/Button";
import { Notice } from "./ui/Notice";
import { SelectField } from "./ui/SelectField";

export interface TimelineEventFormState {
  eventDate: string;
  eventTime: string;
  eventType: string;
  outcome: string;
  notes: string;
  requestedDays: string;
  approvedDays: string;
  authStartDate: string;
  authEndDate: string;
  reviewDueDate: string;
}

interface AuthTimelineSectionProps {
  darkMode: boolean;
  events: AuthEvent[];
  authorizationLoc?: string;
  eventForm: TimelineEventFormState;
  isSavingEvent: boolean;
  editingEventId: number | null;
  confirmingDeleteEventId: number | null;
  onEventFieldChange: (
    field: keyof TimelineEventFormState,
    value: string
  ) => void;
  onAddEvent: () => void;
  onAddEventAndReturn: () => void;
  onStartEditEvent: (event: AuthEvent) => void;
  onCancelEditEvent: () => void;
  onUpdateEvent: (eventId: number, payload: UpdateAuthEventPayload) => void;
  onUpdateEventAndReturn: (
    eventId: number,
    payload: UpdateAuthEventPayload
  ) => void;
  onStartDeleteEvent: (eventId: number) => void;
  onCancelDeleteEvent: () => void;
  onConfirmDeleteEvent: (eventId: number) => void;
  onStartContinuedStay: () => void;
  onManageDenialFollowUp?: () => void;
}

const EVENT_TYPES = [
  "Initial Authorization",
  "Continued Stay",
  "Request Submitted",
  "Authorization Complete",
  "Discharge",
  "Payer Response",
  "Peer Review",
  "Appeal",
  "Additional Clinical Sent",
  "More Information Requested",
  "Review Scheduled",
  "Facility Updated",
  "Other",
];

const OUTCOMES = [
  "",
  "Pending",
  "Approved",
  "Denied",
  "Denied with Peer Review Option",
  "More Information Needed",
  "No PA Required",
  "Scheduled",
  "Completed",
  "Discharged",
  "Submitted",
  "Appeal Pending",
  "Appeal Approved",
  "Appeal Denied",
  "Upheld",
  "Overturned",
  "Other",
];

export function AuthTimelineSection({
  events,
  authorizationLoc,
  eventForm,
  isSavingEvent,
  editingEventId,
  confirmingDeleteEventId,
  onEventFieldChange,
  onAddEvent,
  onAddEventAndReturn,
  onStartEditEvent,
  onCancelEditEvent,
  onUpdateEvent,
  onUpdateEventAndReturn,
  onStartDeleteEvent,
  onCancelDeleteEvent,
  onConfirmDeleteEvent,
  onStartContinuedStay,
  onManageDenialFollowUp,
}: AuthTimelineSectionProps) {
  const [showTimelineNotes, setShowTimelineNotes] = useState(true);
  const hasTimelineNotes = events.some((event) => event.notes?.trim());
  const normalizedOutcome = eventForm.outcome.trim().toLowerCase();

  const isTerminalOutcome = [
    "completed",
    "discharged",
    "no pa required",
  ].includes(normalizedOutcome);
  const handleSubmitEvent = (returnToList = false) => {
    if (isSavingEvent || !eventForm.eventDate.trim()) {
      return;
    }

    const payload = {
      event_type: eventForm.eventType,
      event_date: eventForm.eventDate,
      event_time: eventForm.eventTime,
      outcome: eventForm.outcome,
      notes: eventForm.notes.trim(),
      requested_days: Number(eventForm.requestedDays) || 0,
      approved_days: Number(eventForm.approvedDays) || 0,
      auth_start_date: eventForm.authStartDate,
      auth_end_date: eventForm.authEndDate,
      review_due_date: eventForm.reviewDueDate,
    };

    if (editingEventId) {
      if (returnToList) {
        onUpdateEventAndReturn(editingEventId, payload);
        return;
      }

      onUpdateEvent(editingEventId, payload);
      return;
    }

    if (returnToList) {
      onAddEventAndReturn();
      return;
    }

    onAddEvent();
  };

  const labelClass =
    "mb-1 block text-xs font-medium text-[color:var(--cqf-text-secondary)]";
  const inputClass =
    "block min-h-[var(--cqf-control-height)] w-full min-w-0 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1 text-[13px] text-[color:var(--cqf-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)] disabled:cursor-not-allowed disabled:opacity-60 [color-scheme:light] [[data-cqf-theme=dark]_&]:[color-scheme:dark]";
  const saveDisabled = isSavingEvent || !eventForm.eventDate.trim();

  return (
    <section
      data-walkthrough="auth-timeline"
      className="space-y-4 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Auth Timeline</h3>
          <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
            Track request dates, payer outcomes, peer reviews, appeals, and
            follow-up notes.
          </p>
        </div>
        {!editingEventId && events.length > 0 && (
          <Button
            data-walkthrough="start-continued-stay"
            disabled={isSavingEvent}
            onClick={onStartContinuedStay}
          >
            Start Continued Stay
          </Button>
        )}
      </div>

      <Notice>
        {editingEventId
          ? "Editing timeline event. Save changes or cancel edit before adding another event."
          : "Add a timeline event using the real request or outcome date, not necessarily today’s date."}
      </Notice>

      <fieldset disabled={isSavingEvent} className="min-w-0 space-y-3">
        <legend className="mb-2 text-sm font-semibold">
          {editingEventId ? "Edit timeline event" : "New timeline event"}
        </legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="min-w-0">
            <span className={labelClass}>Event Date</span>
            <input
              type="date"
              className={inputClass}
              value={eventForm.eventDate}
              onChange={(event) =>
                onEventFieldChange("eventDate", event.target.value)
              }
            />
          </label>
          <label className="min-w-0">
            <span className={labelClass}>Time Optional</span>
            <input
              type="time"
              className={inputClass}
              value={eventForm.eventTime}
              onChange={(event) =>
                onEventFieldChange("eventTime", event.target.value)
              }
            />
          </label>
          <SelectField
            label="Event Type"
            data-walkthrough="timeline-event-type"
            value={eventForm.eventType}
            onChange={(event) =>
              onEventFieldChange("eventType", event.target.value)
            }
          >
            {EVENT_TYPES.map((eventType) => (
              <option key={eventType} value={eventType}>
                {eventType}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Outcome / Result"
            value={eventForm.outcome}
            onChange={(event) =>
              onEventFieldChange("outcome", event.target.value)
            }
          >
            {OUTCOMES.map((outcome) => (
              <option key={outcome || "none"} value={outcome}>
                {outcome || "None"}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {(
            [
              ["Start Date", "authStartDate", "date"],
              ["End Date", "authEndDate", "date"],
              ["Next Review", "reviewDueDate", "date"],
              ["Requested", "requestedDays", "number"],
              ["Approved", "approvedDays", "number"],
            ] as const
          ).map(([label, field, type]) => (
            <label key={field} className="min-w-0">
              <span className={labelClass}>{label}</span>
              <input
                type={type}
                min={type === "number" ? "0" : undefined}
                className={inputClass}
                value={eventForm[field]}
                disabled={isTerminalOutcome}
                onChange={(event) =>
                  onEventFieldChange(field, event.target.value)
                }
              />
            </label>
          ))}
        </div>
        <label className="block">
          <span className={labelClass}>Timeline Notes</span>
          <textarea
            className={inputClass}
            rows={3}
            value={eventForm.notes}
            onChange={(event) =>
              onEventFieldChange("notes", event.target.value)
            }
          />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="primary"
            data-walkthrough="save-timeline-event"
            disabled={saveDisabled}
            onClick={() => handleSubmitEvent()}
          >
            {isSavingEvent
              ? "Saving Event..."
              : editingEventId
              ? "Save Timeline Event"
              : "+ Add Timeline Event"}
          </Button>
          <Button
            disabled={saveDisabled}
            onClick={() => handleSubmitEvent(true)}
          >
            {isSavingEvent ? "Saving Event..." : "Save Event & Return"}
          </Button>
          {editingEventId && (
            <Button onClick={onCancelEditEvent}>Cancel Edit</Button>
          )}
        </div>
      </fieldset>

      <div className="space-y-3 border-t border-[var(--cqf-border)] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Timeline Events</h3>
            <p className="text-xs text-[color:var(--cqf-text-secondary)]">
              Most recent events first.
            </p>
          </div>
          {hasTimelineNotes && (
            <Button onClick={() => setShowTimelineNotes((current) => !current)}>
              {showTimelineNotes ? "Hide Notes" : "Show Notes"}
            </Button>
          )}
        </div>
        <AuthorizationTimelineHistory
          events={events}
          authorizationLoc={authorizationLoc}
          showNotes={showTimelineNotes}
          editingEventId={editingEventId}
          emptyMessage="No timeline events added yet."
          onManageDenialFollowUp={isSavingEvent ? undefined : onManageDenialFollowUp}
          renderActions={(event) => (
            <>
              <Button disabled={isSavingEvent} onClick={() => onStartEditEvent(event)}>
                {editingEventId === event.id ? "Editing" : "Edit"}
              </Button>
              {confirmingDeleteEventId === event.id ? (
                <>
                  <span className="text-xs text-[color:var(--cqf-text-secondary)]">
                    Delete?
                  </span>
                  <Button
                    variant="danger"
                    disabled={isSavingEvent}
                    onClick={() => onConfirmDeleteEvent(event.id)}
                  >
                    Yes
                  </Button>
                  <Button disabled={isSavingEvent} onClick={onCancelDeleteEvent}>No</Button>
                </>
              ) : (
                <Button
                  variant="danger"
                  disabled={isSavingEvent}
                  onClick={() => onStartDeleteEvent(event.id)}
                >
                  Delete
                </Button>
              )}
            </>
          )}
        />
      </div>
    </section>
  );
}
