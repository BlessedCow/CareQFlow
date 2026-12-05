import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DenialsPipelinePage } from "../../DenialsPipelinePage";
import { FollowUpFormSections } from "../FollowUpFormSections";
import type { AuthRequest } from "../../../types/auth";
import {
  updateAuthRequest,
  type UpdateAuthRequestPayload,
} from "../../../api/authStatus";
import { authenticatedFetch } from "../../../api/client";

vi.mock("../../../api/client", () => ({
  API_BASE_URL: "http://localhost:8000",
  authenticatedFetch: vi.fn(),
}));
vi.mock("../../../components/DecisionHistorySection", () => ({
  DecisionHistorySection: ({ authId }: { authId: string }) => (
    <p>Recorded decisions for {authId}</p>
  ),
}));

const record: AuthRequest = {
  id: "1",
  patientId: "Synthetic patient",
  memberId: "",
  authNumber: "",
  groupNumber: "",
  dateOfBirth: "",
  date: new Date(2026, 0, 1),
  dateStr: "2026-01-01",
  facility: "Test Facility",
  payer: "Test Payer",
  loc: "RTC",
  status: "Denied",
  requestedDays: 10,
  approvedDays: 3,
  deniedDays: 7,
  urSpecialist: "Test User",
  denialReasonCategory: "Historical reason",
  denialDate: "2026-01-05",
  denialSource: "Concurrent Auth",
  p2pRequested: true,
  p2pOutcome: "Pending",
  appealSubmitted: true,
  appealOutcome: "Pending",
  retroRequested: true,
  retroOutcome: "Pending",
};

function change(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function section(name: string) {
  fireEvent.click(
    within(screen.getByRole("group", { name: "Follow-up sections" })).getByRole(
      "button",
      {
        name: new RegExp(name, "i"),
      }
    )
  );
}
function editor(
  options: {
    allowed?: boolean;
    save?: (
      id: string,
      payload: UpdateAuthRequestPayload
    ) => Promise<AuthRequest>;
    initialType?: "Denial" | "P2P" | "Appeal" | "Retro Auth";
  } = {}
) {
  const save = vi.fn(options.save ?? (async () => record));
  const onBack = vi.fn();
  const view = render(
    <FollowUpFormSections
      selectedAuth={record}
      initialType={options.initialType ?? "Denial"}
      darkMode={false}
      canManageAuthorizations={options.allowed ?? true}
      saveFollowUp={save}
      onClearSelectedAuth={onBack}
    />
  );
  return { ...view, save, onBack };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("follow-up workspace", () => {
  it("opens the exact workflow and retains queue filters on return", () => {
    function Harness() {
      const [id, setId] = useState<string | null>(null);
      return (
        <DenialsPipelinePage
          data={[record]}
          darkMode={false}
          selectedAuthId={id}
          canManageAuthorizations
          onSelectAuth={(auth) => setId(auth.id)}
          onClearSelectedAuth={() => setId(null)}
          saveFollowUp={async () => record}
        />
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /Appeals 1/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Appeal: Synthetic patient" })
    );
    expect(
      screen.getByRole("region", { name: "Appeal details" })
    ).toBeVisible();
    expect(screen.queryByLabelText("P2P Reviewer")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to Dashboard" }));
    expect(screen.getByRole("button", { name: /Appeals 1/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(
      screen.queryByRole("button", { name: "Denial: Synthetic patient" })
    ).not.toBeInTheDocument();
  });

  it("preserves historical options and unsaved sibling drafts after a save", async () => {
    const { save } = editor({
      save: async () => ({ ...record, denialReasonNotes: "Saved denial note" }),
    });
    expect(screen.getByLabelText("Reason Category")).toHaveValue(
      "Historical reason"
    );
    expect(screen.getByLabelText("Denied Days")).toHaveValue(7);
    section("P2P");
    change("P2P Reviewer", "Synthetic reviewer");
    section("Denial");
    change("Reason Notes", "Saved denial note");
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Save Denial Details" })
      )
    );
    expect(save).toHaveBeenCalledWith(
      "1",
      expect.objectContaining({
        denied_days: 7,
        denial_source: "Concurrent Auth",
        denial_reason_notes: "Saved denial note",
      })
    );
    expect(screen.getByText("Follow-up details saved.")).toBeVisible();
    section("P2P");
    expect(screen.getByLabelText("P2P Reviewer")).toHaveValue(
      "Synthetic reviewer"
    );
    expect(
      screen.getByRole("button", { name: "Save P2P Details" })
    ).toBeEnabled();
  });

  it("blocks a final P2P outcome until the date is entered and sends it with the save", async () => {
    const { save } = editor({
      initialType: "P2P",
      save: async () => ({
        ...record,
        p2pOutcome: "Overturned",
        p2pDecidedAt: "2026-01-09",
      }),
    });
    change("P2P Outcome", "Overturned");
    fireEvent.click(screen.getByRole("button", { name: "Save P2P Details" }));
    expect(screen.getByRole("alert")).toHaveTextContent("decision date");
    expect(save).not.toHaveBeenCalled();
    change(/P2P Decision Date/, "2026-01-09");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Save P2P Details" }))
    );
    expect(save).toHaveBeenCalledWith(
      "1",
      expect.objectContaining({
        p2p_outcome: "Overturned",
        p2p_decided_at: "2026-01-09",
      })
    );
    section("Decision History");
    expect(screen.getByText("Recorded decisions for 1")).toBeVisible();
  });

  it("separates P2P scheduling from decisions and keeps the summary tied to saved values", async () => {
    const initial = { ...record, p2pScheduledAt: "2000-01-02T14:30:00-08:00", p2pDeadline: "2000-01-03" };
    const updated = { ...initial, p2pOutcome: "Overturned", p2pDecidedAt: "2000-01-02" };
    const save = vi.fn(async () => updated);
    function Harness() {
      const [auth, setAuth] = useState(initial);
      return <FollowUpFormSections selectedAuth={auth} initialType="P2P" darkMode={false} canManageAuthorizations saveFollowUp={async () => { const result = await save(); setAuth(result); return result; }} onClearSelectedAuth={() => {}} />;
    }
    render(<Harness />);
    const scheduling = screen.getByRole("region", { name: "Request and scheduling" });
    const decision = screen.getByRole("region", { name: "Reviewer and decision" });
    const summary = screen.getByRole("group", { name: "Saved workflow status" });
    expect(within(scheduling).getByLabelText("P2P Scheduled At")).toHaveValue(initial.p2pScheduledAt);
    expect(within(scheduling).getByLabelText("P2P Deadline")).toHaveValue(initial.p2pDeadline);
    expect(within(summary).getByText("Overdue")).toBeVisible();
    change("P2P Outcome", "Overturned");
    expect(within(decision).getByLabelText(/P2P Decision Date/)).toHaveAttribute("aria-required", "true");
    expect(within(summary).getByText("Pending")).toBeVisible();
    expect(within(summary).getByText("Unsaved edits are not reflected in this summary.")).toBeVisible();
    change(/P2P Decision Date/, "2000-01-02");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save P2P Details" })));
    expect(save).toHaveBeenCalledTimes(1);
    expect(within(summary).getByText("Overturned")).toBeVisible();
    expect(within(summary).getByText("Resolved / historical")).toBeVisible();
    expect(within(summary).queryByText("Overdue")).not.toBeInTheDocument();
    expect(within(scheduling).getByLabelText("P2P Scheduled At")).toHaveValue(initial.p2pScheduledAt);
  });

  it("separates appeal submission from decisions and requires an actual decision date", async () => {
    const { save } = editor({ initialType: "Appeal", save: async () => ({ ...record, appealOutcome: "Upheld", appealDecidedAt: "2026-01-09" }) });
    expect(within(screen.getByRole("region", { name: "Submission and deadline" })).getByLabelText("Appeal submitted")).toBeChecked();
    const decision = screen.getByRole("region", { name: "Appeal decision" });
    change("Appeal Outcome", "Upheld");
    expect(within(decision).getByLabelText(/Appeal Decision Date/)).toHaveAttribute("aria-required", "true");
    fireEvent.click(screen.getByRole("button", { name: "Save Appeal Details" }));
    expect(screen.getByRole("alert")).toHaveTextContent("decision date");
    expect(save).not.toHaveBeenCalled();
    change(/Appeal Decision Date/, "2026-01-09");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save Appeal Details" })));
    expect(save).toHaveBeenCalledWith("1", expect.objectContaining({ appeal_outcome: "Upheld", appeal_decided_at: "2026-01-09" }));
  });

  it("groups retro reviewed service fields and marks them required for a decision", () => {
    editor({ initialType: "Retro Auth" });
    const context = screen.getByRole("region", { name: "Reviewed service context" });
    expect(within(context).getByLabelText("Reviewed From")).not.toHaveAttribute("aria-required");
    change("Retro Auth Outcome", "Partially Approved");
    for (const label of [/Reviewed From/, /Reviewed Through/, /Reviewed LOC/, /Retro Reason/]) {
      expect(within(context).getByLabelText(label)).toHaveAttribute("aria-required", "true");
    }
    expect(within(screen.getByRole("region", { name: "Retro decision" })).getByLabelText(/Retro Decision Date/)).toHaveAttribute("aria-required", "true");
  });

  it.each([
    ["P2P", "P2P Outcome"],
    ["Appeal", "Appeal Outcome"],
    ["Retro Auth", "Retro Auth Outcome"],
  ] as const)("keeps %s grouped fields read-only without write access", (type, label) => {
    const { save } = editor({ initialType: type, allowed: false });
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.getByRole("group", { name: "Saved workflow status" })).toBeVisible();
    expect(screen.queryByRole("button", { name: `Save ${type} Details` })).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole("form", { name: `${type} tracking form` }));
    expect(save).not.toHaveBeenCalled();
  });

  it("requires the reviewed service context before recording a retro decision", async () => {
    const updated = {
      ...record,
      retroOutcome: "Approved",
      retroDecidedAt: "2026-02-10",
      retroReviewedFrom: "2026-01-01",
      retroReviewedTo: "2026-01-05",
      retroReviewedLoc: "PHP",
      retroReason: "Delayed eligibility",
    };
    const { save } = editor({
      initialType: "Retro Auth",
      save: async () => updated,
    });
    change("Retro Auth Outcome", "Approved");
    change(/Retro Decision Date/, "2026-02-10");
    fireEvent.click(
      screen.getByRole("button", { name: "Save Retro Auth Details" })
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "reviewed service dates"
    );
    expect(save).not.toHaveBeenCalled();
    change(/Reviewed From/, "2026-01-01");
    change(/Reviewed Through/, "2026-01-05");
    change(/Reviewed LOC/, "PHP");
    change(/Retro Reason/, "Delayed eligibility");
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Save Retro Auth Details" })
      )
    );
    expect(save).toHaveBeenCalledWith(
      "1",
      expect.objectContaining({
        retro_reviewed_from: "2026-01-01",
        retro_reviewed_to: "2026-01-05",
        retro_reviewed_loc: "PHP",
        retro_reason: "Delayed eligibility",
        retro_decided_at: "2026-02-10",
      })
    );
  });

  it("protects read-only forms from direct submit events", () => {
    const { save } = editor({ allowed: false });
    expect(screen.getByLabelText("Denied Days")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save Denial Details" })
    ).not.toBeInTheDocument();
    fireEvent.submit(
      screen.getByRole("form", { name: "Denial tracking form" })
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("prevents duplicate and cross-section writes during a pending mutation", async () => {
    let resolve!: (auth: AuthRequest) => void;
    const { save } = editor({
      save: () =>
        new Promise((done) => {
          resolve = done;
        }),
    });
    change("Reason Notes", "Synthetic note");
    const form = screen.getByRole("form", { name: "Denial tracking form" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(save).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Back to Dashboard" })
    ).toBeDisabled();
    expect(
      within(
        screen.getByRole("group", { name: "Follow-up sections" })
      ).getByRole("button", { name: "P2P" })
    ).toBeDisabled();
    await act(async () =>
      resolve({ ...record, denialReasonNotes: "Synthetic note" })
    );
    expect(
      screen.getByRole("button", { name: "Back to Dashboard" })
    ).toBeEnabled();
  });

  it("retains the draft on a failed write and confirms before leaving", async () => {
    const { onBack } = editor({
      save: async () => {
        throw new Error("synthetic failure");
      },
    });
    change("Reason Notes", "Unsaved note");
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Save Denial Details" })
      )
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to confirm the update"
    );
    expect(screen.getByLabelText("Reason Notes")).toHaveValue("Unsaved note");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Back to Dashboard" }));
    expect(onBack).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Back to Dashboard" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("clears only the selected workflow after explicit confirmation", async () => {
    const { save } = editor({
      initialType: "Appeal",
      save: async () => ({
        ...record,
        appealSubmitted: false,
        appealOutcome: "",
        appealDeadline: "",
        appealDecidedAt: "",
        appealNotes: "",
      }),
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(
      screen.getByRole("button", { name: "Clear Appeal Details" })
    );
    expect(save).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Clear Appeal Details" })
      )
    );
    expect(save).toHaveBeenCalledWith("1", {
      appeal_submitted: false,
      appeal_deadline: "",
      appeal_decided_at: "",
      appeal_outcome: "",
      appeal_notes: "",
    });
    expect(screen.getByText("Tracking details cleared.")).toBeVisible();
  });

  it("maps backend follow-up decision dates and service context back into the editor", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 1,
          client_name: "Synthetic patient",
          facility: "Test Facility",
          insurance: "Test Payer",
          loc: "RTC",
          status: "Denied",
          p2p_decided_at: "2026-01-08",
          appeal_decided_at: "2026-01-09",
          retro_decided_at: "2026-01-10",
          retro_reviewed_from: "2025-12-01",
          retro_reviewed_to: "2025-12-07",
          retro_reviewed_loc: "PHP",
          retro_reason: "Eligibility",
          retro_outcome: "Approved",
        }),
        { status: 200 }
      )
    );
    const updated = await updateAuthRequest("1", { retro_outcome: "Approved" });
    expect(updated).toMatchObject({
      p2pDecidedAt: "2026-01-08",
      appealDecidedAt: "2026-01-09",
      retroDecidedAt: "2026-01-10",
      retroReviewedFrom: "2025-12-01",
      retroReviewedTo: "2025-12-07",
      retroReviewedLoc: "PHP",
      retroReason: "Eligibility",
    });
    render(
      <FollowUpFormSections
        selectedAuth={updated}
        initialType="Retro Auth"
        darkMode={false}
        canManageAuthorizations
        saveFollowUp={async () => updated}
        onClearSelectedAuth={() => {}}
      />
    );
    expect(screen.getByLabelText("Retro Decision Date")).toHaveValue(
      "2026-01-10"
    );
    expect(screen.getByLabelText("Reviewed LOC")).toHaveValue("PHP");
    expect(screen.getByLabelText("Retro Reason")).toHaveValue("Eligibility");
  });
});
