import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AuthEvent } from "../../api/authEvents";
import { AuthTimelineSection } from "../AuthTimelineSection";
import { AuthorizationTimelineHistory } from "../authorizations/AuthorizationTimelineHistory";

function makeEvent(overrides: Partial<AuthEvent> = {}): AuthEvent {
  return {
    id: 1,
    authId: 1,
    eventType: "Continued Stay",
    eventDate: "2026-12-03",
    eventTime: "10:00",
    outcome: "Denied",
    notes: "Synthetic review note\nSecond line",
    requestedDays: 7,
    approvedDays: 0,
    authStartDate: "2026-12-03",
    authEndDate: "2026-12-09",
    reviewDueDate: "2026-12-09",
    createdAt: "2026-12-03T10:00:00",
    updatedAt: "2026-12-03T10:00:00",
    ...overrides,
  };
}

type Props = ComponentProps<typeof AuthTimelineSection>;

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    darkMode: false,
    events: [makeEvent()],
    isSavingEvent: false,
    editingEventId: null,
    confirmingDeleteEventId: null,
    eventForm: {
      eventDate: "2026-12-03",
      eventTime: "10:00",
      eventType: "Continued Stay",
      outcome: "Denied",
      notes: "  Synthetic note  ",
      requestedDays: "7",
      approvedDays: "0",
      authStartDate: "2026-12-03",
      authEndDate: "2026-12-09",
      reviewDueDate: "2026-12-09",
    },
    onEventFieldChange: vi.fn(),
    onAddEvent: vi.fn(),
    onAddEventAndReturn: vi.fn(),
    onStartEditEvent: vi.fn(),
    onCancelEditEvent: vi.fn(),
    onUpdateEvent: vi.fn(),
    onUpdateEventAndReturn: vi.fn(),
    onStartDeleteEvent: vi.fn(),
    onCancelDeleteEvent: vi.fn(),
    onConfirmDeleteEvent: vi.fn(),
    onStartContinuedStay: vi.fn(),
    onManageDenialFollowUp: vi.fn(),
    ...overrides,
  };
}

function getHistory() {
  return within(
    screen.getByRole("list", { name: "Authorization event history" })
  );
}

describe("Authorization timeline history", () => {
  it("orders events newest first without changing the input and shows event-level dates and zero approved days", () => {
    const old = makeEvent({
      id: 1,
      eventType: "Initial Authorization",
      eventDate: "2026-12-01",
      outcome: "Pending",
    });
    const recent = makeEvent({ id: 2 });
    const events = [old, recent];
    render(<AuthorizationTimelineHistory events={events} />);
    const rows = getHistory().getAllByRole("listitem");
    expect(
      within(rows[0]).getByRole("heading", { name: "Continued Stay" })
    ).toBeVisible();
    expect(within(rows[0]).getByText("Denied")).toHaveAttribute(
      "data-tone",
      "danger"
    );
    expect(
      within(rows[0]).getByText("Approved days").nextElementSibling
    ).toHaveTextContent(/^0$/);
    expect(
      within(rows[0]).getByText("End date (LCD)").nextElementSibling
    ).toHaveTextContent("12/09/2026");
    expect(
      within(rows[1]).getByRole("heading", { name: "Initial Authorization" })
    ).toBeVisible();
    expect(within(rows[1]).getByText("Pending")).toHaveAttribute(
      "data-tone",
      "warning"
    );
    expect(events).toEqual([old, recent]);
  });

  it("emphasizes event borders and labels only recorded decision LOC", () => {
    render(<AuthorizationTimelineHistory events={[
      makeEvent({ id: 1, recordedDecisionLoc: "PHP" }),
      makeEvent({ id: 2, recordedDecisionLoc: null }),
    ]} />);
    const recorded = getHistory().getByText("Recorded decision LOC: PHP").closest("li")!;
    expect(recorded.querySelector("article")).toHaveClass("border-[var(--cqf-border-strong)]");
    expect(recorded).toHaveClass("border-l-[color:var(--cqf-chart-php)]");
    expect(getHistory().getAllByText(/Recorded decision LOC:/)).toHaveLength(1);
  });

  it("uses the current authorization LOC only when recorded decision LOC is unavailable", () => {
    const events = [
      makeEvent({ id: 1, recordedDecisionLoc: "RTC" }),
      makeEvent({ id: 2, recordedDecisionLoc: null }),
    ];
    const { rerender } = render(
      <AuthorizationTimelineHistory events={events} authorizationLoc="PHP" />
    );
    expect(
      getHistory().getByText("Recorded decision LOC: RTC").closest("li")
    ).toHaveClass("border-l-[color:var(--cqf-chart-rtc)]");
    expect(
      getHistory().getByText("Current authorization LOC: PHP (reference)").closest("li")
    ).toHaveClass("border-l-[color:var(--cqf-chart-php)]");

    rerender(<AuthorizationTimelineHistory events={events} authorizationLoc="IOP" />);
    expect(
      getHistory().getByText("Recorded decision LOC: RTC").closest("li")
    ).toHaveClass("border-l-[color:var(--cqf-chart-rtc)]");
    expect(
      getHistory().getByText("Current authorization LOC: IOP (reference)").closest("li")
    ).toHaveClass("border-l-[color:var(--cqf-chart-iop)]");
  });

  it("preserves terminal coverage exclusions and renders notes without modification", () => {
    const event = makeEvent({ outcome: "Discharged" });
    render(<AuthorizationTimelineHistory events={[event]} />);
    expect(getHistory().getByText("Discharged")).toBeVisible();
    expect(getHistory().queryByText("Approved days")).not.toBeInTheDocument();
    expect(getHistory().getByText(/Synthetic review note/).textContent).toBe(
      event.notes
    );
    expect(getHistory().queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders the empty state and only offers denial follow-up when a callback is supplied", () => {
    const onManage = vi.fn();
    const { rerender } = render(<AuthorizationTimelineHistory events={[]} />);
    expect(screen.getByText("No timeline events recorded yet.")).toBeVisible();
    rerender(<AuthorizationTimelineHistory events={[makeEvent()]} />);
    expect(
      getHistory().queryByRole("button", { name: "Track Denial / P2P / Retro" })
    ).not.toBeInTheDocument();
    rerender(
      <AuthorizationTimelineHistory
        events={[makeEvent()]}
        onManageDenialFollowUp={onManage}
      />
    );
    fireEvent.click(
      getHistory().getByRole("button", { name: "Track Denial / P2P / Retro" })
    );
    expect(onManage).toHaveBeenCalledTimes(1);
  });
});

describe("AuthTimelineSection", () => {
  it("preserves field callbacks, continued stay and walkthrough targets", () => {
    const props = makeProps();
    render(<AuthTimelineSection {...props} />);
    fireEvent.change(screen.getByLabelText("Event Date"), {
      target: { value: "2026-12-04" },
    });
    expect(props.onEventFieldChange).toHaveBeenCalledWith(
      "eventDate",
      "2026-12-04"
    );
    const eventType = screen.getByLabelText("Event Type");
    expect(eventType).toHaveAttribute(
      "data-walkthrough",
      "timeline-event-type"
    );
    fireEvent.change(eventType, { target: { value: "Peer Review" } });
    expect(props.onEventFieldChange).toHaveBeenCalledWith(
      "eventType",
      "Peer Review"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Start Continued Stay" })
    );
    expect(props.onStartContinuedStay).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "+ Add Timeline Event" })
    ).toHaveAttribute("data-walkthrough", "save-timeline-event");
  });

  it("dispatches add and add-and-return through their original callbacks", () => {
    const props = makeProps();
    render(<AuthTimelineSection {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: "+ Add Timeline Event" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save Event & Return" })
    );
    expect(props.onAddEvent).toHaveBeenCalledTimes(1);
    expect(props.onAddEventAndReturn).toHaveBeenCalledTimes(1);
    expect(props.onUpdateEvent).not.toHaveBeenCalled();
  });

  it("dispatches edits and edit-and-return with the existing payload structure", () => {
    const props = makeProps({ editingEventId: 1 });
    render(<AuthTimelineSection {...props} />);
    const payload = {
      event_type: "Continued Stay",
      event_date: "2026-12-03",
      event_time: "10:00",
      outcome: "Denied",
      notes: "Synthetic note",
      requested_days: 7,
      approved_days: 0,
      auth_start_date: "2026-12-03",
      auth_end_date: "2026-12-09",
      review_due_date: "2026-12-09",
    };
    fireEvent.click(
      screen.getByRole("button", { name: "Save Timeline Event" })
    );
    expect(props.onUpdateEvent).toHaveBeenCalledWith(1, payload);
    fireEvent.click(
      screen.getByRole("button", { name: "Save Event & Return" })
    );
    expect(props.onUpdateEventAndReturn).toHaveBeenCalledWith(1, payload);
    fireEvent.click(screen.getByRole("button", { name: "Cancel Edit" }));
    expect(props.onCancelEditEvent).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Start Continued Stay" })
    ).not.toBeInTheDocument();
  });

  it("preserves edit and delete callbacks, including explicit deletion confirmation", () => {
    const props = makeProps();
    const { rerender } = render(<AuthTimelineSection {...props} />);
    fireEvent.click(getHistory().getByRole("button", { name: "Edit" }));
    expect(props.onStartEditEvent).toHaveBeenCalledWith(props.events[0]);
    fireEvent.click(getHistory().getByRole("button", { name: "Delete" }));
    expect(props.onStartDeleteEvent).toHaveBeenCalledWith(1);
    expect(props.onConfirmDeleteEvent).not.toHaveBeenCalled();
    rerender(<AuthTimelineSection {...props} confirmingDeleteEventId={1} />);
    fireEvent.click(getHistory().getByRole("button", { name: "No" }));
    expect(props.onCancelDeleteEvent).toHaveBeenCalledTimes(1);
    expect(props.onConfirmDeleteEvent).not.toHaveBeenCalled();
    fireEvent.click(getHistory().getByRole("button", { name: "Yes" }));
    expect(props.onConfirmDeleteEvent).toHaveBeenCalledWith(1);
  });

  it("retains notes visibility and disables coverage fields for terminal outcomes and saves without a date", () => {
    const initial = makeProps();
    const props = makeProps({
      eventForm: { ...initial.eventForm, outcome: "Completed", eventDate: "" },
    });
    render(<AuthTimelineSection {...props} />);
    for (const label of [
      "Start Date",
      "End Date",
      "Next Review",
      "Requested",
      "Approved",
    ]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(
      screen.getByRole("button", { name: "+ Add Timeline Event" })
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Save Event & Return" })
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Hide Notes" }));
    expect(
      getHistory().queryByText(/Synthetic review note/)
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show Notes" }));
    expect(getHistory().getByText(/Synthetic review note/)).toBeVisible();
  });
});


it("disables competing timeline mutations and draft edits while saving", () => {
  const props = makeProps({ isSavingEvent: true, confirmingDeleteEventId: 1 });
  render(<AuthTimelineSection {...props} />);
  expect(screen.getByLabelText("Event Date")).toBeDisabled();
  expect(screen.getByLabelText("Timeline Notes")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Start Continued Stay" })).toBeDisabled();
  expect(getHistory().getByRole("button", { name: "Edit" })).toBeDisabled();
  expect(getHistory().getByRole("button", { name: "Yes" })).toBeDisabled();
  expect(getHistory().getByRole("button", { name: "No" })).toBeDisabled();
  for (const button of screen.getAllByRole("button", { name: "Saving Event..." })) {
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(props.onAddEvent).not.toHaveBeenCalled();
  expect(props.onAddEventAndReturn).not.toHaveBeenCalled();
});
