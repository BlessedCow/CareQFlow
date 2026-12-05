import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarPage } from "../../CalendarPage";
import { makeAuthorization } from "./fixtures";
import * as calendarModels from "../calendarModels";

describe("CalendarPage", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 1, 12)); });
  afterEach(() => { vi.useRealTimers(); });

  it("shows a future review for an older authorization and opens the selected record", () => {
    const record = makeAuthorization({ reviewDueDate: "2026-12-03" });
    const onSelectAuth = vi.fn();
    render(<CalendarPage data={[record]} darkMode={false} onSelectAuth={onSelectAuth} />);
    const month = screen.getByRole("region", { name: "Authorization Calendar" });
    fireEvent.click(within(month).getByRole("button", { name: /Review Due: Synthetic Patient/ }));
    expect(onSelectAuth).toHaveBeenCalledWith(record);
  });

  it("shows all events on a busy day without nesting interactive controls", () => {
    const records = Array.from({ length: 5 }, (_, i) => makeAuthorization({ id: `sample-${i}`, patientId: `Patient ${i}`, reviewDueDate: "2026-12-03" }));
    render(<CalendarPage data={records} darkMode={false} onSelectAuth={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Show all 5 events for/ }));
    const day = screen.getByRole("region", { name: /Calendar items for Thursday, December 3, 2026/ });
    expect(within(day).getAllByRole("button", { name: /Review Due:/ })).toHaveLength(5);
    expect(document.querySelector("button button")).toBeNull();
  });

  it("supports agenda view and filters the visible events", () => {
    render(<CalendarPage data={[makeAuthorization({ reviewDueDate: "2026-12-03", authEndDate: "2026-12-04" })]} darkMode onSelectAuth={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Agenda" }));
    const month = screen.getByRole("region", { name: "Authorization Calendar" });
    expect(within(month).getByRole("button", { name: /LCD:/ })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Event type" }), { target: { value: "review" } });
    expect(within(month).queryByRole("button", { name: /LCD:/ })).not.toBeInTheDocument();
    expect(within(month).getByRole("button", { name: /Review Due:/ })).toBeInTheDocument();
  });

  it("reuses authorization events for display filters and rebuilds them when records change", () => {
    const build = vi.spyOn(calendarModels, "buildCalendarEvents");
    try {
      const record = makeAuthorization({ reviewDueDate: "2026-12-03" });
      const props = { data: [record], darkMode: false, onSelectAuth: vi.fn() };
      const view = render(<CalendarPage {...props} />);
      const initialCalls = build.mock.calls.length;
      expect(initialCalls).toBeGreaterThan(0);
      fireEvent.change(screen.getByRole("combobox", { name: "Event type" }), { target: { value: "review" } });
      fireEvent.click(screen.getByRole("button", { name: "Agenda" }));
      view.rerender(<CalendarPage {...props} reminders={[{ id: 8, title: "Sample reminder", dateKey: "2026-12-03" }]} />);
      expect(build).toHaveBeenCalledTimes(initialCalls);
      view.rerender(<CalendarPage {...props} data={[{ ...record, reviewDueDate: "2026-12-04" }]} />);
      expect(build.mock.calls.length).toBeGreaterThan(initialCalls);
      const month = screen.getByRole("region", { name: "Authorization Calendar" });
      expect(within(month).getByRole("button", { name: /Review Due: Synthetic Patient, Friday, December 4/ })).toBeInTheDocument();
      expect(within(month).queryByRole("button", { name: /Review Due: Synthetic Patient, Thursday, December 3/ })).not.toBeInTheDocument();
    } finally {
      build.mockRestore();
    }
  });

  it("opens the selected custom range month and includes both endpoints", () => {
    render(<CalendarPage data={[makeAuthorization({ reviewDueDate: "2027-02-01", authEndDate: "2027-02-02" })]} darkMode={false} onSelectAuth={vi.fn()} eventDateRange={{ start: "2027-02-01", end: "2027-02-02" }} />);
    const month = screen.getByRole("region", { name: "Authorization Calendar" });
    expect(within(month).getByRole("heading", { name: "February 2027" })).toBeInTheDocument();
    expect(within(month).getByRole("button", { name: /Review Due:/ })).toBeInTheDocument();
    expect(within(month).getByRole("button", { name: /LCD:/ })).toBeInTheDocument();
  });
  it("shows personal reminders alongside authorization events and opens the correct note", () => {
    const onSelectAuth = vi.fn();
    const onSelectNote = vi.fn();
    render(<CalendarPage data={[makeAuthorization({ reviewDueDate: "2026-12-03" })]} darkMode={false} onSelectAuth={onSelectAuth}
      reminders={[{ id: 7, title: "Follow up with payer", dateKey: "2026-12-03" }]} onSelectNote={onSelectNote} />);
    const month = screen.getByRole("region", { name: "Authorization Calendar" });
    fireEvent.click(within(month).getByRole("button", { name: /Note reminder: Follow up with payer/ }));
    expect(onSelectNote).toHaveBeenCalledWith(7);
    expect(onSelectAuth).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("combobox", { name: "Event type" }), { target: { value: "note" } });
    expect(within(month).queryByRole("button", { name: /Review Due:/ })).not.toBeInTheDocument();
    expect(within(month).getByRole("button", { name: /Note reminder:/ })).toBeInTheDocument();
  });

  it("filters reminders by event dates and removes them when the reminder data is withdrawn", () => {
    const props = { data: [], darkMode: true, onSelectAuth: vi.fn(), onSelectNote: vi.fn(), eventDateRange: { start: "2026-12-03", end: "2026-12-05" } };
    const view = render(<CalendarPage {...props} reminders={[{ id: 1, title: "In range", dateKey: "2026-12-03" }, { id: 2, title: "Out of range", dateKey: "2026-12-06" }]} />);
    const month = screen.getByRole("region", { name: "Authorization Calendar" });
    expect(within(month).getByRole("button", { name: /Note reminder: In range/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Note reminder: Out of range/ })).not.toBeInTheDocument();
    view.rerender(<CalendarPage {...props} reminders={[]} />);
    expect(screen.queryByRole("button", { name: /Note reminder:/ })).not.toBeInTheDocument();
  });

});
