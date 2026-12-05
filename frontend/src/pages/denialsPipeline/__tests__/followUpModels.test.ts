import { describe, expect, it } from "vitest";
import type { AuthRequest } from "../../../types/auth";
import {
  buildClearFollowUpPayload, buildFollowUpPayload, getFollowUpDrafts, getFollowUpItems,
  isFollowUpOverdue, isResolved, validateFollowUp,
} from "../followUpModels";

function record(overrides: Partial<AuthRequest> = {}): AuthRequest {
  return { id: "1", patientId: "Synthetic patient", memberId: "", authNumber: "", groupNumber: "", dateOfBirth: "", date: new Date(2026, 0, 1), dateStr: "2026-01-01", facility: "Test Facility", payer: "Test Payer", loc: "RTC", status: "Denied", requestedDays: 10, approvedDays: 3, urSpecialist: "Test User", ...overrides };
}

describe("follow-up models", () => {
  it("retains denied days, source and through date during a denial edit", () => {
    const auth = record({ deniedDays: 7, denialSource: "Concurrent Auth", denialDate: "2026-02-10", denialThroughDate: "2026-02-08" });
    const drafts = getFollowUpDrafts(auth);
    drafts.Denial.denialReasonNotes = "Synthetic note";
    expect(validateFollowUp("Denial", drafts)).toBeNull();
    expect(buildFollowUpPayload("Denial", drafts, auth)).toMatchObject({ denied_days: 7, denial_source: "Concurrent Auth", denial_through_date: "2026-02-08", denial_reason_notes: "Synthetic note" });
  });

  it.each(["-1", "1.5", "NaN", "9007199254740992"])("rejects invalid denied days: %s", (deniedDays) => {
    const drafts = getFollowUpDrafts(record());
    drafts.Denial.deniedDays = deniedDays;
    expect(validateFollowUp("Denial", drafts)).toMatch(/whole number/);
  });

  it("does not request a status reset when editing or clearing a historical denial", () => {
    const auth = record({ status: "Approved", denialReasonCategory: "Legacy reason", deniedDays: 2 });
    expect(buildFollowUpPayload("Denial", getFollowUpDrafts(auth), auth)).not.toHaveProperty("status");
    expect(buildClearFollowUpPayload("Denial", auth)).not.toHaveProperty("status");
    expect(buildClearFollowUpPayload("Denial", auth)).toMatchObject({ denied_days: 0, denial_reason_category: "" });
  });

  it("does not label completed outcomes or denied service dates overdue", () => {
    const auth = record({ denialDate: "2026-01-01", denialThroughDate: "2026-01-03", p2pRequested: true, p2pDeadline: "2026-01-04", p2pOutcome: "Overturned", appealDeadline: "2026-01-05", appealOutcome: "Pending" });
    const items = getFollowUpItems([auth]);
    const today = new Date(2026, 0, 10);
    expect(items.find((item) => item.type === "Denial")?.dueDate).toBe("2026-01-01");
    expect(items.filter((item) => isFollowUpOverdue(item, today)).map((item) => item.type)).toEqual(["Appeal"]);
    expect(items.filter(isResolved).map((item) => item.type)).toEqual(["P2P"]);
  });

  it("retains tracking records without a checkbox flag and excludes voided records", () => {
    const auth = record({ status: "Approved", p2pRequested: false, p2pNotes: "Existing note", appealOutcome: "Pending", retroReviewedFrom: "2026-01-01" });
    expect(getFollowUpItems([auth, { ...auth, id: "2", isVoided: true }]).map((item) => item.type)).toEqual(["P2P", "Appeal", "Retro Auth"]);
  });

  it("uses the earlier of the appointment date and deadline", () => {
    const [item] = getFollowUpItems([record({ status: "Approved", p2pRequested: true, p2pScheduledAt: "2026-01-10T10:00", p2pDeadline: "2026-01-08" })]);
    expect(item.dueDate).toBe("2026-01-08");
  });

  it("requires actual decision dates for terminal P2P and appeal outcomes", () => {
    const auth = record({ p2pOutcome: "Overturned", appealOutcome: "Upheld", p2pScheduledAt: "2026-01-08T14:00:00+00:00" });
    const drafts = getFollowUpDrafts(auth);
    expect(validateFollowUp("P2P", drafts)).toMatch(/decision date/);
    expect(validateFollowUp("Appeal", drafts)).toMatch(/decision date/);
    drafts.P2P.p2pDecidedAt = "2026-01-08";
    drafts.Appeal.appealDecidedAt = "2026-02-01";
    expect(validateFollowUp("P2P", drafts)).toBeNull();
    expect(validateFollowUp("Appeal", drafts)).toBeNull();
    expect(buildFollowUpPayload("P2P", drafts, auth)).toMatchObject({ p2p_scheduled_at: "2026-01-08T14:00:00+00:00", p2p_decided_at: "2026-01-08" });
    expect(buildFollowUpPayload("Appeal", drafts, auth)).toMatchObject({ appeal_decided_at: "2026-02-01" });
    expect(buildClearFollowUpPayload("P2P", auth)).toMatchObject({ p2p_decided_at: "" });
    expect(buildClearFollowUpPayload("Appeal", auth)).toMatchObject({ appeal_decided_at: "" });
  });

  it("validates retro service context independently of the current authorization LOC", () => {
    const auth = record({ retroOutcome: "Partially Approved", retroDecidedAt: "2026-03-10" });
    const drafts = getFollowUpDrafts(auth);
    expect(validateFollowUp("Retro Auth", drafts)).toMatch(/reviewed service dates/);
    Object.assign(drafts["Retro Auth"], { retroReviewedFrom: "2026-02-05", retroReviewedTo: "2026-02-01", retroReviewedLoc: "PHP", retroReason: "Delayed eligibility verification" });
    expect(validateFollowUp("Retro Auth", drafts)).toMatch(/cannot precede/);
    drafts["Retro Auth"].retroReviewedTo = "2026-02-10";
    expect(validateFollowUp("Retro Auth", drafts)).toBeNull();
    expect(buildFollowUpPayload("Retro Auth", drafts, auth)).toMatchObject({ retro_reviewed_from: "2026-02-05", retro_reviewed_to: "2026-02-10", retro_reviewed_loc: "PHP", retro_reason: "Delayed eligibility verification", retro_decided_at: "2026-03-10" });
    expect(buildFollowUpPayload("Retro Auth", drafts, auth)).not.toHaveProperty("loc");
    expect(buildClearFollowUpPayload("Retro Auth", auth)).toMatchObject({ retro_decided_at: "", retro_reviewed_from: "", retro_reviewed_to: "", retro_reviewed_loc: "", retro_reason: "" });
  });

  it("does not require decision data for pending follow-ups", () => {
    const drafts = getFollowUpDrafts(record({ p2pOutcome: "Pending", appealOutcome: "Submitted", retroOutcome: "Pending" }));
    for (const type of ["P2P", "Appeal", "Retro Auth"] as const) expect(validateFollowUp(type, drafts)).toBeNull();
  });
});
