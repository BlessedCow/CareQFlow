import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchAuthDecisionSnapshots, type AuthDecisionSnapshot } from "../../api/authDecisionSnapshots";
import { DecisionHistorySection } from "../DecisionHistorySection";

vi.mock("../../api/authDecisionSnapshots", () => ({
  fetchAuthDecisionSnapshots: vi.fn(),
}));

const mockFetch = vi.mocked(fetchAuthDecisionSnapshots);
const root: AuthDecisionSnapshot = {
  id: 10,
  auth_id: 1,
  auth_event_id: 2,
  facility: "Facility A",
  insurance: "Payer A",
  insurance_plan: "Gold",
  loc: "RTC",
  auth_type: "Concurrent",
  outcome: "Denied",
  requested_days: 5,
  approved_days: 0,
  denied_days: 5,
  decision_at: "2026-09-01T12:00:00+00:00",
  denial_reason_category: "Medical Necessity",
  denial_source: "Payer Review",
  days_at_current_loc: 10,
  total_treatment_days: 10,
  source: "automatic",
  snapshot_role: "root",
  review_type: "concurrent",
  parent_snapshot_id: null,
  root_snapshot_id: 10,
  follow_up_decision_at: null,
  reviewed_from: null,
  reviewed_to: null,
  reviewed_loc: null,
  retro_reason: null,
  context_derivation_version: 2,
  context_provenance: "loc_episode",
  created_at: "2026-09-01T12:00:00+00:00",
  updated_at: "2026-09-01T12:00:00+00:00",
};
const p2p: AuthDecisionSnapshot = {
  ...root,
  id: 11,
  auth_event_id: 3,
  snapshot_role: "follow_up",
  review_type: "p2p",
  outcome: "P2P Upheld",
  parent_snapshot_id: 10,
  follow_up_decision_at: "2026-09-03T15:00:00+00:00",
  context_provenance: "inherited_root",
};
const appeal: AuthDecisionSnapshot = {
  ...p2p,
  id: 12,
  review_type: "appeal",
  outcome: "Appeal Overturned",
  parent_snapshot_id: 11,
  follow_up_decision_at: "2026-09-04T15:00:00+00:00",
};

const savedEvidence: NonNullable<AuthDecisionSnapshot["clinical_evidence"]> = {
  origin: "captured",
  assessment_state: "matches",
  assessment_id: 4,
  assessment_event_id: null,
  source: "imported",
  assessed_at: "2026-08-31",
  instrument: "PHQ-9",
  instrument_version: null,
  scoring_method: null,
  score: 12,
  age_days: 1,
  previous_score: 0,
  previous_score_calculated: false,
  change: 12,
  trend: "increasing",
  count: 2,
  minimum: 0,
  maximum: 12,
  matching_time_count: 1,
  documents: [{ id: 7, still_linked: true }, { id: 9, still_linked: false }],
};

function showHistory(authId = "1") {
  return render(<DecisionHistorySection authId={authId} darkMode={false} />);
}

describe("DecisionHistorySection", () => {
  beforeEach(() => { mockFetch.mockReset(); });

  it("shows decision quality warnings alongside the historical decision", async () => {
    mockFetch.mockResolvedValue([{ ...root, quality_issues: ["Missing denial source"] }]);
    showHistory();
    fireEvent.click(await screen.findByText("Data quality checks (1)"));
    expect(screen.getByText("Missing denial source")).toBeVisible();
  });

  it("renders the root before its chronological follow-ups and preserves exact parent IDs", async () => {
    mockFetch.mockResolvedValue([appeal, p2p, root]);
    showHistory();
    const group = within(await screen.findByRole("region", { name: "Decision group #10" }));
    const rows = group.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("Denied")).toBeVisible();
    expect(within(rows[1]).getByText("Peer to Peer")).toBeVisible();
    expect(within(rows[1]).getByText("Parent decision #10")).toBeVisible();
    expect(within(rows[2]).getByText("Appeal Overturned")).toBeVisible();
    expect(within(rows[2]).getByText("Parent decision #11")).toBeVisible();
    expect(within(rows[2]).getByText("Root decision #10")).toBeVisible();
    expect(mockFetch).toHaveBeenCalledWith("1", expect.any(AbortSignal));
  });

  it("explains inherited day counts without presenting them as a new decision allocation", async () => {
    mockFetch.mockResolvedValue([root, {
      ...p2p, outcome: "P2P Overturned", p2p_reviewer: "Example Reviewer",
    }]);
    showHistory();
    const group = within(await screen.findByRole("region", { name: "Decision group #10" }));
    const followUp = within(group.getAllByRole("listitem")[1]);
    expect(followUp.getByText("Inherited root context")).toBeVisible();
    expect(followUp.queryByText("Denied days", { exact: true })).not.toBeInTheDocument();
    const disclosure = followUp.getByText("Recorded context for decision #11");
    fireEvent.click(disclosure);
    expect(followUp.getByText("P2P reviewer at decision").nextElementSibling)
      .toHaveTextContent("Example Reviewer");
    expect(followUp.getByText("Original denied days")).toBeVisible();
    expect(followUp.getByText(/not newly determined/)).toBeVisible();
    expect(followUp.getByText("Original approved days").nextElementSibling).toHaveTextContent("0");
  });

  it("keeps standalone Retro decisions separate and displays the reviewed service span", async () => {
    mockFetch.mockResolvedValue([root, {
      ...root, id: 20, root_snapshot_id: 20, review_type: "retro", outcome: "Retro Approved",
      decision_at: "2026-09-10T12:00:00+00:00", loc: "PHP", reviewed_loc: "PHP",
      reviewed_from: "2026-08-01", reviewed_to: "2026-08-05", retro_reason: "Delayed review",
      days_at_current_loc: null, total_treatment_days: null, context_provenance: "retro_review_context",
    }]);
    showHistory();
    const retro = within(await screen.findByRole("region", { name: "Decision group #20" }));
    expect(screen.getAllByRole("region").filter((region) => region.getAttribute("aria-label")?.startsWith("Decision group"))[0]).toHaveAttribute("aria-label", "Decision group #20");
    fireEvent.click(retro.getByText("Recorded context for decision #20"));
    expect(retro.getByText("Reviewed service context", { selector: "h5" })).toBeVisible();
    expect(retro.getByText("Delayed review")).toBeVisible();
    expect(retro.getByText("Reviewed from").nextElementSibling).toHaveTextContent(new Date("2026-08-01T00:00:00").toLocaleDateString());
    expect(retro.getByText("Days at LOC").nextElementSibling).toHaveTextContent("Not provided");
  });

  it("does not mislabel historical or unlinked decisions as roots", async () => {
    mockFetch.mockResolvedValue([
      { ...root, id: 30, snapshot_role: "legacy", review_type: "unknown", root_snapshot_id: null },
      { ...p2p, root_snapshot_id: 999, parent_snapshot_id: 998 },
    ]);
    showHistory();
    expect(await screen.findByText("Historical decision #30")).toBeVisible();
    expect(screen.getByText("Unlinked decision #11")).toBeVisible();
    expect(screen.getByText("Root decision #999")).toBeVisible();
    expect(screen.getByText("Recorded lineage is incomplete")).toBeVisible();
  });

  it("flags a missing parent within a known root group", async () => {
    mockFetch.mockResolvedValue([root, { ...appeal, parent_snapshot_id: 999 }]);
    showHistory();
    expect(await screen.findByText("Recorded lineage is incomplete")).toBeVisible();
    expect(screen.getByText("Parent decision #999")).toBeVisible();
  });

  it("hides recorded context in relaxed view and restores it in detailed view", async () => {
    mockFetch.mockResolvedValue([root]);
    const view = render(<DecisionHistorySection authId="1" darkMode={false} workflowViewMode="relaxed" />);
    expect(await screen.findByText("Decision chain #10")).toBeVisible();
    expect(screen.queryByText("Recorded context for decision #10")).not.toBeInTheDocument();
    view.rerender(<DecisionHistorySection authId="1" darkMode={false} workflowViewMode="detailed" />);
    expect(screen.getByText("Recorded context for decision #10")).toBeVisible();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("shows the frozen numeric evidence and document links in relaxed view", async () => {
    mockFetch.mockResolvedValue([{ ...root, clinical_evidence: savedEvidence }]);
    render(<DecisionHistorySection authId="1" darkMode={false} workflowViewMode="relaxed" />);
    const summary = await screen.findByText("Clinical evidence for decision #10");
    expect(screen.getByText("Captured with decision")).toBeVisible();
    expect(screen.getByText("Saved score")).not.toBeVisible();
    fireEvent.click(summary.closest("summary")!);
    expect(screen.getByText("Saved score").nextElementSibling).toHaveTextContent("12");
    expect(screen.getByText("Previous score").nextElementSibling).toHaveTextContent("0");
    expect(screen.getByText("Score change").nextElementSibling).toHaveTextContent("+12");
    expect(screen.getByText("Assessed at").nextElementSibling).toHaveTextContent(
      new Date("2026-08-31T00:00:00").toLocaleDateString()
    );
    expect(screen.getByText("Entry source").nextElementSibling).toHaveTextContent("Imported");
    expect(screen.getByText("PDF #7 · Still linked")).toBeVisible();
    expect(screen.getByText("PDF #9 · No longer linked")).toBeVisible();
    expect(screen.queryByText("Recorded context for decision #10")).not.toBeInTheDocument();
  });

  it("separates corrections and later PDF links from captured evidence", async () => {
    mockFetch.mockResolvedValue([{
      ...root,
      clinical_evidence: {
        ...savedEvidence, assessment_state: "modified", source_changes: { score: 0, source: "manual" },
        added_document_ids: [11],
      },
    }]);
    showHistory();
    fireEvent.click((await screen.findByText("Clinical evidence for decision #10")).closest("summary")!);
    const table = within(screen.getByRole("table", { name: "Changes to assessment #4" }));
    expect(table.getByRole("row", { name: "Score 12 0" })).toBeVisible();
    expect(table.getByRole("row", { name: "Source imported manual" })).toBeVisible();
    expect(screen.getByText("PDFs linked after capture").nextElementSibling).toHaveTextContent("PDF #11");
    expect(screen.getByText("PDF #7 · Still linked")).toBeVisible();
  });

  it.each(["modified", "deleted"] as const)("keeps the captured score when the source is %s", async (state) => {
    mockFetch.mockResolvedValue([{
      ...root,
      clinical_evidence: {
        ...savedEvidence, assessment_state: state, previous_score_calculated: true,
        documents: null, matching_time_count: null,
      },
    }]);
    showHistory();
    fireEvent.click((await screen.findByText("Clinical evidence for decision #10")).closest("summary")!);
    expect(screen.getByText(new RegExp(`source assessment was ${state}`))).toBeVisible();
    expect(screen.getByText("Saved score").nextElementSibling).toHaveTextContent("12");
    expect(screen.getByText("Previous score (calculated)")).toBeVisible();
    expect(screen.getByText("Historical PDF links were not recorded.")).toBeVisible();
  });

  it("separates an empty capture from reconstructed and follow-up scores", async () => {
    mockFetch.mockResolvedValue([
      {
        ...root,
        clinical_evidence: {
          ...savedEvidence, origin: "no_score", assessment_state: null, score: null, assessment_id: null,
          count: 0, assessed_at: null, instrument: null, source: null, previous_score: null,
          age_days: null, minimum: null, maximum: null, trend: null, change: null,
          matching_time_count: null, documents: null,
        },
      },
      { ...p2p, clinical_evidence: { ...savedEvidence, documents: [], matching_time_count: 2 } },
      {
        ...appeal,
        clinical_evidence: {
          ...savedEvidence, origin: "reconstructed", assessment_state: null, documents: null,
        },
      },
    ]);
    showHistory();
    for (const id of [10, 11, 12]) {
      fireEvent.click((await screen.findByText(`Clinical evidence for decision #${id}`)).closest("summary")!);
    }
    expect(screen.getByText("No eligible score at capture")).toBeVisible();
    expect(screen.getByText(/No eligible numeric score was recorded/)).toBeVisible();
    expect(screen.getByText("Reconstructed from current records")).toBeVisible();
    expect(screen.getByText("Reconstructed score")).toBeVisible();
    expect(screen.getByText(/Check for duplicate entries/)).toBeVisible();
    expect(screen.getByText(/No PDF was linked/)).toBeVisible();
    expect(screen.getAllByText("Saved score")).toHaveLength(1);
  });

  it("does not infer a capture from missing evidence", async () => {
    mockFetch.mockResolvedValue([root]);
    showHistory();
    expect(await screen.findByText("Evidence unavailable")).toBeVisible();
    expect(screen.queryByText("No eligible score at capture")).not.toBeInTheDocument();
  });

  it("shows an empty state when no decisions exist", async () => {
    mockFetch.mockResolvedValue([]);
    showHistory();
    expect(await screen.findByText("No immutable decision snapshots recorded yet.")).toBeVisible();
  });

  it("distinguishes a failed load from an empty result and supports refresh", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce([root]);
    showHistory();
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load decision history");
    expect(screen.queryByText("No immutable decision snapshots recorded yet.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh decisions" }));
    expect(await screen.findByText("Decision chain #10")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("aborts the previous request and discards late results when records change", async () => {
    let resolveFirst!: (records: AuthDecisionSnapshot[]) => void;
    const pending = new Promise<AuthDecisionSnapshot[]>((resolve) => { resolveFirst = resolve; });
    mockFetch.mockReturnValueOnce(pending).mockResolvedValueOnce([{ ...root, id: 40, root_snapshot_id: 40, auth_id: 2 }]);
    const view = showHistory();
    const signal = mockFetch.mock.calls[0][1];
    view.rerender(<DecisionHistorySection authId="2" darkMode={false} />);
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByText("Decision chain #40")).toBeVisible();
    await act(async () => { resolveFirst([root]); await pending; });
    expect(screen.queryByText("Decision chain #10")).not.toBeInTheDocument();
  });
});
