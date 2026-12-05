import { useEffect, useRef, useState } from "react";

import {
  createAuthEvent,
  deleteAuthEvent,
  fetchAuthEvents,
  type AuthEvent,
  type CreateAuthEventPayload,
  type UpdateAuthEventPayload,
  updateAuthEvent,
} from "../api/authEvents";
import type { TimelineEventFormState } from "../components/AuthTimelineSection";
import { sortAuthEventsNewestFirst } from "../utils/authEvents";
import {
  addDaysToDate,
  calculateContinuedStayDefaults,
} from "../utils/authSchedule";

const DEFAULT_TIMELINE_EVENT_FORM: TimelineEventFormState = {
  eventDate: "",
  eventTime: "",
  eventType: "Review",
  outcome: "",
  notes: "",
  requestedDays: "",
  approvedDays: "",
  authStartDate: "",
  authEndDate: "",
  reviewDueDate: "",
};

function resetTimelineEventFormState(): TimelineEventFormState {
  return DEFAULT_TIMELINE_EVENT_FORM;
}

type TimelineAfterSave = (isCurrent: () => boolean) => Promise<void>;

export function useAuthorizationEvents() {
  const loadRequestId = useRef(0);
  const activeAuthId = useRef<string | null>(null);
  const mutationInFlight = useRef(false);
  const [authEvents, setAuthEvents] = useState<AuthEvent[]>([]);
  const [isLoadingAuthEvents, setIsLoadingAuthEvents] = useState(false);
  const [isSavingAuthEvent, setIsSavingAuthEvent] = useState(false);
  const [authEventsError, setAuthEventsError] = useState<string | null>(null);
  const [editingAuthEventId, setEditingAuthEventId] = useState<number | null>(
    null
  );
  const [confirmingDeleteAuthEventId, setConfirmingDeleteAuthEventId] =
    useState<number | null>(null);
  const [timelineEventForm, setTimelineEventForm] =
    useState<TimelineEventFormState>(DEFAULT_TIMELINE_EVENT_FORM);

  const [timelineProgrammingDays, setTimelineProgrammingDays] =
    useState("7 days/week");

  const resetTimelineEventForm = () => {
    setTimelineEventForm(resetTimelineEventFormState());
    setEditingAuthEventId(null);
  };

  const clearAuthEvents = () => {
    loadRequestId.current += 1;
    activeAuthId.current = null;
    mutationInFlight.current = false;
    setIsSavingAuthEvent(false);
    setTimelineProgrammingDays("7 days/week");
    setIsLoadingAuthEvents(false);
    setAuthEvents([]);
    setAuthEventsError(null);
    setEditingAuthEventId(null);
    setConfirmingDeleteAuthEventId(null);
    setTimelineEventForm(resetTimelineEventFormState());
  };

  const loadAuthEvents = async (authId: string) => {
    const requestId = ++loadRequestId.current;
    activeAuthId.current = authId;
    mutationInFlight.current = false;
    setIsSavingAuthEvent(false);
    resetTimelineEventForm();
    setConfirmingDeleteAuthEventId(null);
    setTimelineProgrammingDays("7 days/week");
    setAuthEvents([]);
    setIsLoadingAuthEvents(true);
    setAuthEventsError(null);

    try {
      const events = await fetchAuthEvents(authId);
      if (requestId === loadRequestId.current) {
        if (events.some((event) => String(event.authId) !== authId)) {
          throw new Error(
            "Timeline response contains events from another authorization."
          );
        }
        setAuthEvents(sortAuthEventsNewestFirst(events));
      }
    } catch (error) {
      if (requestId === loadRequestId.current) {
        const message =
          error instanceof Error
            ? error.message
            : "Unable to load authorization events.";
        setAuthEventsError(message);
      }
    } finally {
      if (requestId === loadRequestId.current) {
        setIsLoadingAuthEvents(false);
      }
    }
  };

  useEffect(() => {
    return () => {
      loadRequestId.current += 1;
      activeAuthId.current = null;
      mutationInFlight.current = false;
    };
  }, []);

  const handleTimelineEventFieldChange = (
    field: keyof TimelineEventFormState,
    value: string
  ) => {
    if (mutationInFlight.current) return;
    setTimelineEventForm((currentForm) => {
      const nextForm = {
        ...currentForm,
        [field]: value,
      };

      if (
        field === "outcome" &&
        ["Completed", "Discharged", "No PA Required"].includes(value)
      ) {
        return {
          ...nextForm,
          requestedDays: "",
          approvedDays: "",
          authStartDate: "",
          authEndDate: "",
          reviewDueDate: "",
        };
      }

      const shouldRecalculate =
        nextForm.eventType === "Continued Stay" &&
        ["authStartDate", "requestedDays", "approvedDays"].includes(field);

      if (!shouldRecalculate) {
        return nextForm;
      }

      const coveredDays =
        nextForm.approvedDays.trim() || nextForm.requestedDays.trim();

      if (!nextForm.authStartDate || !coveredDays) {
        return nextForm;
      }

      const calculatedEndDate = calculateContinuedStayDefaults({
        previousEndDate: addDaysToDate(nextForm.authStartDate, -1),
        requestedDays: nextForm.requestedDays,
        approvedDays: nextForm.approvedDays,
        programmingDays: timelineProgrammingDays,
      }).authEndDate;

      if (!calculatedEndDate) {
        return nextForm;
      }

      return {
        ...nextForm,
        authEndDate: calculatedEndDate,
        reviewDueDate: calculatedEndDate,
      };
    });
  };

  useEffect(() => {
    if (timelineEventForm.eventType !== "Continued Stay") {
      return;
    }

    const coveredDays =
      timelineEventForm.approvedDays.trim() ||
      timelineEventForm.requestedDays.trim();

    if (!timelineEventForm.authStartDate || !coveredDays) {
      return;
    }

    const calculatedEndDate = calculateContinuedStayDefaults({
      previousEndDate: addDaysToDate(timelineEventForm.authStartDate, -1),
      requestedDays: timelineEventForm.requestedDays,
      approvedDays: timelineEventForm.approvedDays,
      programmingDays: timelineProgrammingDays,
    }).authEndDate;

    if (!calculatedEndDate) {
      return;
    }

    setTimelineEventForm((currentForm) => ({
      ...currentForm,
      authEndDate: calculatedEndDate,
      reviewDueDate: calculatedEndDate,
    }));
  }, [
    timelineEventForm.eventType,
    timelineEventForm.authStartDate,
    timelineEventForm.requestedDays,
    timelineEventForm.approvedDays,
    timelineProgrammingDays,
  ]);

  const runTimelineMutation = async (
    authId: string,
    perform: (isCurrent: () => boolean) => Promise<void>,
    fallbackError: string,
    afterSave?: TimelineAfterSave
  ) => {
    if (
      activeAuthId.current !== authId ||
      mutationInFlight.current ||
      isLoadingAuthEvents
    )
      return;

    const requestId = loadRequestId.current;
    const isCurrent = () =>
      requestId === loadRequestId.current && activeAuthId.current === authId;

    mutationInFlight.current = true;
    setIsSavingAuthEvent(true);
    setAuthEventsError(null);

    try {
      await perform(isCurrent);
      if (!isCurrent()) return;
      try {
        await afterSave?.(isCurrent);
      } catch {
        if (isCurrent()) {
          setAuthEventsError(
            "Timeline change saved, but authorization details could not be refreshed. Reopen the record to refresh its details."
          );
        }
      }
    } catch (error) {
      if (isCurrent()) {
        setAuthEventsError(
          error instanceof Error ? error.message : fallbackError
        );
      }
    } finally {
      if (isCurrent()) {
        mutationInFlight.current = false;
        setIsSavingAuthEvent(false);
      }
    }
  };

  const handleAddTimelineEvent = async (
    authId: string,
    afterSave?: TimelineAfterSave
  ) => {
    await runTimelineMutation(
      authId,
      async (isCurrent) => {
        const payload: CreateAuthEventPayload = {
          event_date: timelineEventForm.eventDate,
          event_time: timelineEventForm.eventTime,
          event_type: timelineEventForm.eventType,
          outcome: timelineEventForm.outcome,
          notes: timelineEventForm.notes,
          requested_days: Number(timelineEventForm.requestedDays) || 0,
          approved_days: Number(timelineEventForm.approvedDays) || 0,
          auth_start_date: timelineEventForm.authStartDate,
          auth_end_date: timelineEventForm.authEndDate,
          review_due_date: timelineEventForm.reviewDueDate,
        };

        const createdEvent = await createAuthEvent(authId, payload);
        if (!isCurrent()) return;
        if (String(createdEvent.authId) !== authId) {
          throw new Error(
            "Timeline response does not match the authorization. Reopen the record before retrying."
          );
        }
        setAuthEvents((currentEvents) =>
          sortAuthEventsNewestFirst([
            createdEvent,
            ...currentEvents.filter((event) => event.id !== createdEvent.id),
          ])
        );
        resetTimelineEventForm();
      },
      "Unable to add timeline event.",
      afterSave
    );
  };

  const handleStartEditTimelineEvent = (event: AuthEvent) => {
    if (
      mutationInFlight.current ||
      String(event.authId) !== activeAuthId.current
    )
      return;
    setConfirmingDeleteAuthEventId(null);
    setEditingAuthEventId(event.id);
    setTimelineEventForm({
      eventDate: event.eventDate,
      eventTime: event.eventTime ?? "",
      eventType: event.eventType,
      outcome: event.outcome ?? "",
      notes: event.notes ?? "",
      requestedDays: String(event.requestedDays || ""),
      approvedDays: String(event.approvedDays || ""),
      authStartDate: event.authStartDate ?? "",
      authEndDate: event.authEndDate ?? "",
      reviewDueDate: event.reviewDueDate ?? "",
    });
  };

  const handleCancelEditTimelineEvent = () => {
    if (mutationInFlight.current) return;
    resetTimelineEventForm();
  };

  const handleUpdateTimelineEvent = async (
    authId: string,
    eventId: number,
    payload: UpdateAuthEventPayload,
    afterSave?: TimelineAfterSave
  ) => {
    await runTimelineMutation(
      authId,
      async (isCurrent) => {
        const updatedEvent = await updateAuthEvent(authId, eventId, payload);
        if (!isCurrent()) return;
        if (
          String(updatedEvent.authId) !== authId ||
          updatedEvent.id !== eventId
        ) {
          throw new Error(
            "Timeline response does not match the event. Reopen the record before retrying."
          );
        }
        setAuthEvents((currentEvents) =>
          sortAuthEventsNewestFirst(
            currentEvents.map((event) =>
              event.id === updatedEvent.id ? updatedEvent : event
            )
          )
        );
        resetTimelineEventForm();
      },
      "Unable to update timeline event.",
      afterSave
    );
  };

  const handleStartDeleteTimelineEvent = (eventId: number) => {
    if (mutationInFlight.current) return;
    setConfirmingDeleteAuthEventId(eventId);
  };

  const handleCancelDeleteTimelineEvent = () => {
    if (mutationInFlight.current) return;
    setConfirmingDeleteAuthEventId(null);
  };

  const handleConfirmDeleteTimelineEvent = async (
    authId: string,
    eventId: number,
    afterSave?: TimelineAfterSave
  ) => {
    await runTimelineMutation(
      authId,
      async (isCurrent) => {
        await deleteAuthEvent(authId, eventId);
        if (!isCurrent()) return;
        setAuthEvents((currentEvents) =>
          currentEvents.filter((event) => event.id !== eventId)
        );
        if (editingAuthEventId === eventId) resetTimelineEventForm();
        setConfirmingDeleteAuthEventId(null);
      },
      "Unable to delete timeline event.",
      afterSave
    );
  };
  const handleStartContinuedStay = (params: {
    programmingDays: string;
    authEndDate: string;
    requestedDays: string;
    approvedDays: string;
  }) => {
    if (mutationInFlight.current) return;
    setConfirmingDeleteAuthEventId(null);
    setEditingAuthEventId(null);
    setTimelineProgrammingDays(params.programmingDays || "7 days/week");

    const latestReview = authEvents.find(
      (event) =>
        event.authStartDate ||
        event.authEndDate ||
        event.reviewDueDate ||
        event.requestedDays > 0 ||
        event.approvedDays > 0
    );

    const previousEndDate = latestReview?.authEndDate || params.authEndDate;
    const requestedDays =
      latestReview && latestReview.requestedDays > 0
        ? String(latestReview.requestedDays)
        : params.requestedDays;
    const approvedDays =
      latestReview && latestReview.approvedDays > 0
        ? String(latestReview.approvedDays)
        : params.approvedDays || requestedDays;

    const defaults = calculateContinuedStayDefaults({
      previousEndDate,
      requestedDays,
      approvedDays,
      programmingDays: params.programmingDays || "7 days/week",
    });

    setTimelineEventForm({
      eventDate: defaults.authDate,
      eventTime: "",
      eventType: "Continued Stay",
      outcome: "Pending",
      notes: "Continued stay review started.",
      requestedDays: defaults.requestedDays,
      approvedDays: defaults.approvedDays,
      authStartDate: defaults.authStartDate,
      authEndDate: defaults.authEndDate,
      reviewDueDate: defaults.reviewDueDate,
    });
  };

  return {
    authEvents,
    setAuthEvents,
    isLoadingAuthEvents,
    isSavingAuthEvent,
    authEventsError,
    setAuthEventsError,
    editingAuthEventId,
    confirmingDeleteAuthEventId,
    timelineEventForm,
    resetTimelineEventForm,
    clearAuthEvents,
    loadAuthEvents,
    handleTimelineEventFieldChange,
    handleAddTimelineEvent,
    handleStartEditTimelineEvent,
    handleCancelEditTimelineEvent,
    handleUpdateTimelineEvent,
    handleStartDeleteTimelineEvent,
    handleCancelDeleteTimelineEvent,
    handleConfirmDeleteTimelineEvent,
    handleStartContinuedStay,
  };
}
