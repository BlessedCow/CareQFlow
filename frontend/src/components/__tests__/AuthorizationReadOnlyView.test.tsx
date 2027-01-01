import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchClinicalAssessments,
  type ClinicalAssessmentRecord,
} from "../../api/clinicalAssessments";
import { fetchAssessmentDocuments } from "../../api/assessmentDocuments";
import type { AuthEvent } from "../../api/authEvents";
import type { AuthRequest } from "../../types/auth";
import type { ComponentProps } from "react";
import { AuthorizationReadOnlyView } from "../AuthorizationReadOnlyView";

vi.mock("../../api/clinicalAssessments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/clinicalAssessments")>()),
  fetchClinicalAssessments: vi.fn(),
  createClinicalAssessment: vi.fn(),
  updateClinicalAssessment: vi.fn(),
  deleteClinicalAssessment: vi.fn(),
}));

vi.mock("../../api/clinicalAssessmentCatalog", () => ({
  fetchClinicalAssessmentCatalog: vi.fn(async () => []),
}));

vi.mock("../../api/assessmentDocuments", () => ({
  fetchAssessmentDocuments: vi.fn().mockResolvedValue([]),
  uploadAssessmentDocument: vi.fn(),
  deleteAssessmentDocument: vi.fn(),
  downloadAssessmentDocument: vi.fn(),
}));

vi.mock("../AuthorizationDocumentsSection", () => ({
  AuthorizationDocumentsSection: ({
    authId,
    canManage,
  }: {
    authId: string;
    canManage: boolean;
  }) => (
    <div>
      <p>Documents for {authId}</p>
      {canManage && <input aria-label="Document selection" />}
    </div>
  ),
}));

vi.mock("../DecisionHistorySection", () => ({
  DecisionHistorySection: ({ authId }: { authId: string }) => (
    <p>Decisions for {authId}</p>
  ),
}));

function makeRecord(overrides: Partial<AuthRequest> = {}): AuthRequest {
  return {
    id: "1",
    patientId: "Sample Client A",
    memberId: "MEM-001",
    authNumber: "REF-001",
    groupNumber: "GROUP-001",
    dateOfBirth: "1990-01-01",
    date: new Date(2026, 11, 1),
    dateStr: "2026-12-01",
    facility: "Sample Facility",
    payer: "Sample Payer",
    loc: "RTC",
    status: "Approved",
    requestedDays: 14,
    approvedDays: 12,
    urSpecialist: "Unassigned",
    authType: "Initial",
    reviewDueDate: "2026-12-12",
    authEndDate: "2026-12-12",
    ...overrides,
  };
}

function makeEvent(overrides: Partial<AuthEvent> = {}): AuthEvent {
  return {
    id: 1,
    authId: 1,
    eventType: "Initial Authorization",
    eventDate: "2026-12-01",
    eventTime: "09:00",
    outcome: "Approved",
    notes: "Sample timeline note",
    requestedDays: 14,
    approvedDays: 12,
    authStartDate: "2026-12-01",
    authEndDate: "2026-12-12",
    reviewDueDate: "2026-12-12",
    createdAt: "2026-12-01T09:00:00",
    updatedAt: "2026-12-01T09:00:00",
    ...overrides,
  };
}

type ViewProps = ComponentProps<typeof AuthorizationReadOnlyView>;

function makeProps(overrides: Partial<ViewProps> = {}): ViewProps {
  return {
    auth: makeRecord(),
    darkMode: false,
    events: [],
    isLoadingEvents: false,
    eventsError: null,
    canEdit: true,
    onEdit: vi.fn(),
    onManageDenialFollowUp: vi.fn(),
    ...overrides,
  };
}

function selectTab(name: string) {
  fireEvent.click(screen.getByRole("tab", { name }));
  return screen.getByRole("tabpanel", { name });
}

describe("AuthorizationReadOnlyView record workspace", () => {
  it("shows the record context and Overview on entry", () => {
    render(<AuthorizationReadOnlyView {...makeProps()} />);

    expect(
      screen.getByRole("heading", { name: "Sample Client A" })
    ).toBeVisible();
    expect(screen.getByText("REF-001")).toBeVisible();
    expect(screen.getByText("Sample Facility")).toBeVisible();
    expect(screen.getByText("Sample Payer")).toBeVisible();
    expect(screen.getByText("14 / 12")).toBeVisible();
    expect(screen.getByText("Approved")).toHaveAttribute(
      "data-tone",
      "success"
    );
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(
      within(screen.getByRole("tabpanel", { name: "Overview" })).getByText(
        "MEM-001"
      )
    ).toBeVisible();
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });

  it("shows only the selected section while retaining patient context", () => {
    render(
      <AuthorizationReadOnlyView {...makeProps({ events: [makeEvent()] })} />
    );

    expect(
      within(selectTab("Timeline")).getByText("Sample timeline note")
    ).toBeVisible();
    expect(
      within(selectTab("Documents")).getByText("Documents for 1")
    ).toBeVisible();
    expect(
      within(selectTab("Decision History")).getByText("Decisions for 1")
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Sample Client A" })
    ).toBeVisible();
    expect(screen.getByText("MEM-001")).not.toBeVisible();
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(within(selectTab("Overview")).getByText("MEM-001")).toBeVisible();
  });

  it("uses the selected authorization LOC for events without recorded decision LOC", () => {
    render(
      <AuthorizationReadOnlyView
        {...makeProps({
          auth: makeRecord({ loc: "PHP" }),
          events: [makeEvent({ recordedDecisionLoc: null })],
        })}
      />
    );
    const panel = within(selectTab("Timeline"));
    expect(
      panel
        .getByText("Current authorization LOC: PHP (reference)")
        .closest("li")
    ).toHaveClass("border-l-[color:var(--cqf-chart-php)]");
  });

  it("mounts documents and decision history only on first activation and retains them", () => {
    render(<AuthorizationReadOnlyView {...makeProps()} />);
    expect(screen.queryByText("Documents for 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Decisions for 1")).not.toBeInTheDocument();
    selectTab("Timeline");
    expect(screen.queryByText("Documents for 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Decisions for 1")).not.toBeInTheDocument();
    const documents = within(selectTab("Documents")).getByText(
      "Documents for 1"
    );
    expect(screen.queryByText("Decisions for 1")).not.toBeInTheDocument();
    const decisions = within(selectTab("Decision History")).getByText(
      "Decisions for 1"
    );
    expect(documents).not.toBeVisible();
    expect(within(selectTab("Documents")).getByText("Documents for 1")).toBe(
      documents
    );
    expect(decisions).not.toBeVisible();
    expect(
      within(selectTab("Decision History")).getByText("Decisions for 1")
    ).toBe(decisions);
  });

  it("resets deferred panels when switching authorizations", () => {
    const props = makeProps();
    const { rerender } = render(<AuthorizationReadOnlyView {...props} />);
    selectTab("Documents");
    selectTab("Decision History");
    rerender(
      <AuthorizationReadOnlyView {...props} auth={makeRecord({ id: "2" })} />
    );
    for (const text of [
      "Documents for 1",
      "Decisions for 1",
      "Documents for 2",
      "Decisions for 2",
    ]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
    expect(
      within(selectTab("Decision History")).getByText("Decisions for 2")
    ).toBeVisible();
    expect(screen.queryByText("Documents for 2")).not.toBeInTheDocument();
    expect(
      within(selectTab("Documents")).getByText("Documents for 2")
    ).toBeVisible();
  });

  it("excludes timeline events and denial actions belonging to another authorization", () => {
    render(
      <AuthorizationReadOnlyView
        {...makeProps({
          events: [
            makeEvent(),
            makeEvent({
              id: 99,
              authId: 2,
              outcome: "Denied",
              notes: "Different record note",
            }),
          ],
        })}
      />
    );
    expect(
      screen.queryByRole("button", { name: "Manage Denial / P2P / Retro" })
    ).not.toBeInTheDocument();
    const panel = within(selectTab("Timeline"));
    expect(panel.getByText("Sample timeline note")).toBeVisible();
    expect(panel.queryByText("Different record note")).not.toBeInTheDocument();
    expect(
      panel.queryByRole("button", { name: "Track Denial / P2P / Retro" })
    ).not.toBeInTheDocument();
  });

  it("supports keyboard tab navigation and associated panel IDs", () => {
    render(<AuthorizationReadOnlyView {...makeProps()} />);
    const overview = screen.getByRole("tab", { name: "Overview" });
    const timeline = screen.getByRole("tab", { name: "Timeline" });
    const decisions = screen.getByRole("tab", { name: "Decision History" });
    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    expect(timeline).toHaveFocus();
    expect(timeline).toHaveAttribute("aria-selected", "true");
    expect(timeline).toHaveAttribute("tabindex", "0");
    expect(overview).toHaveAttribute("tabindex", "-1");
    const panel = screen.getByRole("tabpanel", { name: "Timeline" });
    expect(timeline).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", timeline.id);
    fireEvent.keyDown(timeline, { key: "End" });
    expect(decisions).toHaveFocus();
    fireEvent.keyDown(decisions, { key: "Home" });
    expect(overview).toHaveFocus();
    fireEvent.keyDown(overview, { key: "ArrowLeft" });
    expect(decisions).toHaveFocus();
    fireEvent.keyDown(decisions, { key: "ArrowRight" });
    expect(overview).toHaveFocus();
  });

  it("retains document selection when switching sections of the same record", () => {
    render(<AuthorizationReadOnlyView {...makeProps()} />);
    const input = within(selectTab("Documents")).getByRole("textbox", {
      name: "Document selection",
    });
    fireEvent.change(input, { target: { value: "Synthetic selection" } });
    selectTab("Timeline");
    expect(input).not.toBeVisible();
    expect(
      within(selectTab("Documents")).getByRole("textbox", {
        name: "Document selection",
      })
    ).toHaveValue("Synthetic selection");
  });

  it("resets the tab and child state when a different record opens", () => {
    const props = makeProps();
    const { rerender } = render(<AuthorizationReadOnlyView {...props} />);
    fireEvent.change(
      within(selectTab("Documents")).getByRole("textbox", {
        name: "Document selection",
      }),
      { target: { value: "Prior selection" } }
    );
    rerender(
      <AuthorizationReadOnlyView
        {...props}
        auth={makeRecord({
          id: "2",
          patientId: "Sample Client B",
          memberId: "MEM-002",
        })}
      />
    );
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.queryByText("Sample Client A")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Sample Client B" })
    ).toBeVisible();
    const panel = selectTab("Documents");
    expect(within(panel).getByText("Documents for 2")).toBeVisible();
    expect(
      within(panel).getByRole("textbox", { name: "Document selection" })
    ).toHaveValue("");
  });

  it.each([false, true])(
    "protects non-editable records (voided=%s)",
    (isVoided) => {
      const auth = makeRecord({ status: "Denied", isVoided });
      render(
        <AuthorizationReadOnlyView
          {...makeProps({
            auth,
            canEdit: isVoided,
            events: [makeEvent({ outcome: "Denied" })],
          })}
        />
      );
      expect(
        screen.queryByRole("button", { name: "Edit Auth" })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Manage Denial / P2P / Retro" })
      ).not.toBeInTheDocument();
      expect(
        within(selectTab("Timeline")).queryByRole("button", {
          name: "Track Denial / P2P / Retro",
        })
      ).not.toBeInTheDocument();
      expect(
        within(selectTab("Documents")).queryByRole("textbox", {
          name: "Document selection",
        })
      ).not.toBeInTheDocument();
      if (isVoided) expect(screen.getByText("Voided")).toBeVisible();
    }
  );

  it("opens follow-up tracking for a historical record with details but no requested flag", () => {
    const props = makeProps({
      auth: makeRecord({
        status: "Approved",
        p2pRequested: false,
        p2pOutcome: "Overturned",
        p2pDecidedAt: "2026-01-10",
      }),
    });
    render(<AuthorizationReadOnlyView {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Manage Denial / P2P / Retro" })
    );
    expect(props.onManageDenialFollowUp).toHaveBeenCalledWith(props.auth);
  });

  it("preserves edit and denial-follow-up callbacks for permitted records", () => {
    const props = makeProps({ events: [makeEvent({ outcome: "Denied" })] });
    render(<AuthorizationReadOnlyView {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Auth" }));
    expect(props.onEdit).toHaveBeenCalledWith(props.auth);
    fireEvent.click(
      screen.getByRole("button", { name: "Manage Denial / P2P / Retro" })
    );
    fireEvent.click(
      within(selectTab("Timeline")).getByRole("button", {
        name: "Track Denial / P2P / Retro",
      })
    );
    expect(props.onManageDenialFollowUp).toHaveBeenCalledTimes(2);
    expect(props.onManageDenialFollowUp).toHaveBeenLastCalledWith(props.auth);
  });

  it("preserves pending days and timeline loading, error and empty states", () => {
    const props = makeProps({
      auth: makeRecord({ status: "Pending" }),
      isLoadingEvents: true,
    });
    const { rerender } = render(<AuthorizationReadOnlyView {...props} />);
    expect(screen.getByText("14 / -")).toBeVisible();
    expect(
      within(selectTab("Timeline")).getByText("Loading timeline...")
    ).toBeVisible();
    rerender(
      <AuthorizationReadOnlyView
        {...props}
        isLoadingEvents={false}
        eventsError="Unable to load timeline"
      />
    );
    expect(screen.getByText("Unable to load timeline")).toBeVisible();
    expect(
      screen.queryByText("No timeline events recorded yet.")
    ).not.toBeInTheDocument();
    rerender(
      <AuthorizationReadOnlyView
        {...props}
        isLoadingEvents={false}
        eventsError={null}
      />
    );
    expect(screen.getByText("No timeline events recorded yet.")).toBeVisible();
  });
});

describe("Authorization overview", () => {
  it("groups existing record fields by coverage, schedule and review", () => {
    const submittedAt = "2026-12-01T09:00:00";
    const decisionAt = "2026-12-03T10:00:00";
    render(
      <AuthorizationReadOnlyView
        {...makeProps({
          auth: makeRecord({
            insurancePlan: "Sample Plan",
            programmingDays: "M-F",
            submittedAt,
            decisionAt,
            submissionMethods: "Web Portal",
            urSpecialist: "Sample Reviewer",
          }),
        })}
      />
    );
    const panel = within(screen.getByRole("tabpanel", { name: "Overview" }));
    const coverage = within(
      panel.getByRole("region", { name: "Member and coverage" })
    );
    expect(coverage.getByText("MEM-001")).toBeVisible();
    expect(coverage.getByText("GROUP-001")).toBeVisible();
    expect(
      coverage.getByText(new Date(1990, 0, 1).toLocaleDateString())
    ).toBeVisible();
    expect(coverage.getByText("Sample Plan")).toBeVisible();
    const schedule = within(
      panel.getByRole("region", { name: "Treatment schedule" })
    );
    expect(
      schedule.getByText(new Date(2026, 11, 1).toLocaleDateString())
    ).toBeVisible();
    expect(schedule.getByText("M-F")).toBeVisible();
    const review = within(
      panel.getByRole("region", { name: "Submission and review" })
    );
    expect(
      review.getByText(new Date(submittedAt).toLocaleString())
    ).toBeVisible();
    expect(
      review.getByText(new Date(decisionAt).toLocaleString())
    ).toBeVisible();
    expect(review.getByText("Web Portal")).toBeVisible();
    expect(review.getByText("Sample Reviewer")).toBeVisible();
    expect(screen.getByText("REF-001")).toBeVisible();
    expect(
      panel.queryByRole("region", { name: "Archive information" })
    ).not.toBeInTheDocument();
  });

  it("distinguishes missing fields from unrecorded timestamps", () => {
    render(
      <AuthorizationReadOnlyView
        {...makeProps({
          auth: makeRecord({
            memberId: "",
            groupNumber: "   ",
            dateOfBirth: "",
            insurancePlan: undefined,
            submittedAt: null,
            decisionAt: null,
            submissionMethods: "",
            programmingDays: undefined,
          }),
        })}
      />
    );
    const panel = within(screen.getByRole("tabpanel", { name: "Overview" }));
    for (const label of [
      "Member ID",
      "Group Number",
      "Date of Birth",
      "Insurance Plan",
      "Submission Method",
      "Programming Days",
    ]) {
      expect(panel.getByText(label).nextElementSibling).toHaveTextContent(
        /^Not provided$/
      );
    }
    for (const label of ["Submitted Date", "Decision Date"]) {
      expect(panel.getByText(label).nextElementSibling).toHaveTextContent(
        /^Not recorded$/
      );
    }
  });

  it("shows archive metadata only while a record is voided", () => {
    const auth = makeRecord({
      isVoided: true,
      voidedAt: "2026-12-03T09:00:00",
      voidReason: "Duplicate record\nRetained for history",
    });
    const props = makeProps({ auth });
    const { rerender } = render(<AuthorizationReadOnlyView {...props} />);
    const archive = within(
      screen.getByRole("region", { name: "Archive information" })
    );
    expect(
      archive.getByText(new Date(auth.voidedAt!).toLocaleString())
    ).toBeVisible();
    expect(
      archive.getByText("Void Reason").nextElementSibling?.textContent
    ).toBe(auth.voidReason);
    expect(
      screen.queryByRole("button", { name: "Edit Auth" })
    ).not.toBeInTheDocument();
    rerender(
      <AuthorizationReadOnlyView
        {...props}
        auth={{ ...auth, isVoided: false }}
      />
    );
    expect(
      screen.queryByRole("region", { name: "Archive information" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Auth" })).toBeVisible();
  });

  it("does not fabricate archive dates or reasons when they are missing", () => {
    render(
      <AuthorizationReadOnlyView
        {...makeProps({
          auth: makeRecord({
            isVoided: true,
            voidedAt: null,
            voidReason: null,
          }),
        })}
      />
    );
    const archive = within(
      screen.getByRole("region", { name: "Archive information" })
    );
    expect(
      archive.getByText("Date Voided").nextElementSibling
    ).toHaveTextContent(/^Not recorded$/);
    expect(
      archive.getByText("Void Reason").nextElementSibling
    ).toHaveTextContent(/^Not provided$/);
  });
});

function makeAssessment(
  overrides: Partial<ClinicalAssessmentRecord> = {}
): ClinicalAssessmentRecord {
  return {
    id: 1,
    auth_id: 1,
    auth_event_id: 12,
    instrument: "PHQ-9",
    score: 0,
    assessed_at: "2026-12-01",
    loc: "RTC",
    source: "manual",
    created_at: "2026-12-01T09:00:00+00:00",
    updated_at: "2026-12-01T09:00:00+00:00",
    ...overrides,
  };
}

const mockAssessmentFetch = vi.mocked(fetchClinicalAssessments);

describe("Authorization clinical assessment history", () => {
  beforeEach(() => {
    mockAssessmentFetch.mockReset();
    mockAssessmentFetch.mockResolvedValue([]);
  });

  it("loads the assessment list only when its tab opens and retains it across tab changes", async () => {
    mockAssessmentFetch.mockResolvedValue([makeAssessment()]);
    render(<AuthorizationReadOnlyView {...makeProps()} />);
    expect(mockAssessmentFetch).not.toHaveBeenCalled();
    selectTab("Timeline");
    expect(mockAssessmentFetch).not.toHaveBeenCalled();
    const panel = within(selectTab("Clinical Assessments"));
    const table = await panel.findByRole("table", {
      name: "Recorded clinical assessments",
    });
    const row = within(table).getByRole("row", { name: /PHQ-9/ });
    expect(within(row).getByText("0")).toBeVisible();
    expect(within(row).getByText("RTC")).toBeVisible();
    expect(
      within(table).getByRole("columnheader", { name: "Entered at" })
    ).toBeVisible();
    expect(
      within(table).queryByRole("columnheader", { name: "Source" })
    ).not.toBeInTheDocument();
    expect(within(row).queryByText("manual")).not.toBeInTheDocument();
    expect(
      within(row).getByText(
        new Date(makeAssessment().created_at).toLocaleString()
      )
    ).toBeVisible();
    expect(within(row).getByText("Event #12")).toBeVisible();
    expect(
      within(row).getByText(new Date(2026, 11, 1).toLocaleDateString())
    ).toBeVisible();
    expect(mockAssessmentFetch).toHaveBeenCalledWith(
      "1",
      expect.any(AbortSignal)
    );
    selectTab("Documents");
    expect(table).not.toBeVisible();
    selectTab("Clinical Assessments");
    expect(table).toBeVisible();
    expect(mockAssessmentFetch).toHaveBeenCalledTimes(1);
  });

  it("provides keyboard access to the assessment tab and an accurate empty state", async () => {
    render(<AuthorizationReadOnlyView {...makeProps()} />);
    const timeline = screen.getByRole("tab", { name: "Timeline" });
    fireEvent.click(timeline);
    timeline.focus();
    fireEvent.keyDown(timeline, { key: "ArrowRight" });
    const assessmentsTab = screen.getByRole("tab", {
      name: "Clinical Assessments",
    });
    expect(assessmentsTab).toHaveFocus();
    expect(assessmentsTab).toHaveAttribute("aria-selected", "true");
    expect(
      await screen.findByText(
        "No clinical assessments recorded for this authorization."
      )
    ).toBeVisible();
    expect(mockAssessmentFetch).toHaveBeenCalledTimes(1);
  });

  it("distinguishes failed loads from empty results and supports an explicit retry", async () => {
    mockAssessmentFetch.mockRejectedValueOnce(new Error("Request failed"));
    mockAssessmentFetch.mockResolvedValueOnce([
      makeAssessment({ instrument: "GAD-7", score: 3 }),
    ]);
    render(<AuthorizationReadOnlyView {...makeProps()} />);
    const panel = within(selectTab("Clinical Assessments"));
    expect(await panel.findByRole("alert")).toHaveTextContent(
      "Unable to load clinical assessments."
    );
    expect(
      panel.queryByText(
        "No clinical assessments recorded for this authorization."
      )
    ).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "Refresh assessments" }));
    expect(await panel.findByText("GAD-7")).toBeVisible();
    expect(panel.queryByRole("alert")).not.toBeInTheDocument();
    expect(mockAssessmentFetch).toHaveBeenCalledTimes(2);
  });

  it("aborts the previous record's request and ignores a late response after switching records", async () => {
    let resolveOld!: (records: ClinicalAssessmentRecord[]) => void;
    const oldRequest = new Promise<ClinicalAssessmentRecord[]>((resolve) => {
      resolveOld = resolve;
    });
    mockAssessmentFetch.mockReturnValueOnce(oldRequest);
    mockAssessmentFetch.mockResolvedValueOnce([
      makeAssessment({ id: 2, auth_id: 2, instrument: "GAD-7" }),
    ]);
    const props = makeProps();
    const { rerender } = render(<AuthorizationReadOnlyView {...props} />);
    const oldPanel = within(selectTab("Clinical Assessments"));
    expect(
      oldPanel.getByText("Loading clinical assessments...")
    ).toBeVisible();
    expect(
      oldPanel.getByRole("button", { name: "Refresh assessments" })
    ).toBeDisabled();
    const oldSignal = mockAssessmentFetch.mock.calls[0][1];
    rerender(
      <AuthorizationReadOnlyView
        {...props}
        auth={makeRecord({ id: "2", patientId: "Sample Client B" })}
      />
    );
    expect(oldSignal?.aborted).toBe(true);
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(mockAssessmentFetch).toHaveBeenCalledTimes(1);
    const newPanel = within(selectTab("Clinical Assessments"));
    expect(await newPanel.findByText("GAD-7")).toBeVisible();
    await act(async () => {
      resolveOld([makeAssessment()]);
      await oldRequest;
    });
    expect(newPanel.queryByText("PHQ-9")).not.toBeInTheDocument();
    expect(newPanel.getByText("GAD-7")).toBeVisible();
  });

  it.each([false, true])(
    "allows viewing without modification controls on restricted records (voided=%s)",
    async (isVoided) => {
      mockAssessmentFetch.mockResolvedValue([
        makeAssessment({ auth_event_id: null, loc: null }),
      ]);
      render(
        <AuthorizationReadOnlyView
          {...makeProps({ auth: makeRecord({ isVoided }), canEdit: isVoided })}
        />
      );
      const panel = within(selectTab("Clinical Assessments"));
      expect(await panel.findByText("PHQ-9")).toBeVisible();
      expect(panel.getByText("Not linked")).toBeVisible();
      expect(panel.getByText("Not provided")).toBeVisible();
      expect(await panel.findByText("No documentation attached")).toBeVisible();
      expect(panel.getAllByRole("button")).toHaveLength(1);
      expect(fetchAssessmentDocuments).toHaveBeenCalledWith(
        "1",
        makeAssessment().id,
        expect.any(AbortSignal)
      );
      expect(
        panel.queryByRole("button", {
          name: /Correct details|Delete assessment|Add Assessment|Upload PDF/,
        })
      ).not.toBeInTheDocument();
      expect(
        panel.getByRole("button", { name: "Refresh assessments" })
      ).toBeEnabled();
    }
  );
});

describe("Authorization clinical assessment management integration", () => {
  it("passes editing permissions and only the selected record's timeline events to the assessment editor", async () => {
    mockAssessmentFetch.mockReset().mockResolvedValue([]);
    render(
      <AuthorizationReadOnlyView
        {...makeProps({
          events: [makeEvent({ id: 12 }), makeEvent({ id: 99, authId: 2 })],
        })}
      />
    );
    const panel = within(selectTab("Clinical Assessments"));
    await panel.findByText(
      "No clinical assessments recorded for this authorization."
    );
    fireEvent.click(panel.getByRole("button", { name: "Add Assessment" }));
    expect(
      panel.getByRole("option", { name: /Event #12/ })
    ).toBeInTheDocument();
    expect(
      panel.queryByRole("option", { name: /Event #99/ })
    ).not.toBeInTheDocument();
  });
});

it("opens the existing clinical assessment tab directly", () => {
  render(<AuthorizationReadOnlyView {...makeProps({ initialTab: "assessments" })} />);
  expect(screen.getByRole("tab", { name: "Clinical Assessments" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel", { name: "Clinical Assessments" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "false");
});
