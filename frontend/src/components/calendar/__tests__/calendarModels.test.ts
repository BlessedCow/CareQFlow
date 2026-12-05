import { describe, expect, it } from "vitest";
import { makeAuthorization } from "./fixtures";
import { buildCalendarEvents, filterCalendarEvents, getMonthDays } from "../calendarModels";


describe("calendar event construction", () => {
  it("includes review and coverage end dates for older authorizations", () => {
    const events = buildCalendarEvents([makeAuthorization({ reviewDueDate: "2026-12-01", authEndDate: "2026-12-02" })]);
    expect(filterCalendarEvents(events, { start: "2026-12-01", end: "2026-12-02" }, "all").map((event) => event.label)).toEqual(["Review Due", "LCD"]);
  });

  it("does not describe an unapproved projected end date as covered", () => {
    expect(buildCalendarEvents([makeAuthorization({ approvedDays: 0, status: "Pending", authEndDate: "2026-12-02" })]).map((event) => event.label)).toContain("Planned End");
  });

  it("suppresses review and coverage dates for closed records but preserves unresolved follow-ups", () => {
    const events = buildCalendarEvents([makeAuthorization({ status: "Discharged", decisionAt: "2026-12-02T10:00:00Z", reviewDueDate: "2026-12-03", authEndDate: "2026-12-04", appealDeadline: "2026-12-05", appealOutcome: "Pending" })]);
    expect(events.map((event) => event.label)).toEqual(["Auth Start", "Decision · Discharged", "Appeal Deadline"]);
  });

  it("omits final and withdrawn follow-up deadlines", () => {
    const events = buildCalendarEvents([makeAuthorization({ p2pScheduledAt: "2026-12-03T14:00:00-08:00", p2pDeadline: "2026-12-04", p2pOutcome: "Overturned", appealDeadline: "2026-12-05", appealOutcome: "Withdrawn", retroDeadline: "2026-12-06", retroOutcome: "Partially Approved" })]);
    expect(events.map((event) => event.label)).toEqual(["Auth Start"]);
  });

  it("keeps appointments and deadlines distinct and preserves recorded appointment time", () => {
    const events = buildCalendarEvents([makeAuthorization({ p2pScheduledAt: "2026-12-03T23:45:00-08:00", p2pDeadline: "2026-12-03" })]);
    const followups = filterCalendarEvents(events, "all", "followup");
    expect(followups.map((event) => event.label)).toEqual(["P2P Appointment", "P2P Deadline"]);
    expect(followups[0]).toMatchObject({ dateKey: "2026-12-03", detail: "23:45:00-08:00" });
  });

  it("rejects impossible dates and voided records", () => {
    expect(buildCalendarEvents([makeAuthorization({ dateStr: "2026-02-30", reviewDueDate: "invalid", authEndDate: "2026-13-01" }), makeAuthorization({ id: "voided", isVoided: true })])).toEqual([]);
  });

  it("builds complete calendar weeks across month boundaries and leap days", () => {
    const days = getMonthDays("2024-02-01");
    expect(days[0]).toBe("2024-01-28");
    expect(days[days.length - 1]).toBe("2024-03-02");
    expect(days).toContain("2024-02-29");
    expect(days.length % 7).toBe(0);
  });
});
