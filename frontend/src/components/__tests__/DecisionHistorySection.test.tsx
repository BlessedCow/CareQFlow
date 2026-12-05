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

function showHistory(authId = "1") {
  return render(<DecisionHistorySection authId={authId} darkMode={false} />);
}

describe("DecisionHistorySection", () => {
  beforeEach(() => { mockFetch.mockReset(); });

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
    mockFetch.mockResolvedValue([root, { ...p2p, outcome: "P2P Overturned" }]);
    showHistory();
    const group = within(await screen.findByRole("region", { name: "Decision group #10" }));
    const followUp = within(group.getAllByRole("listitem")[1]);
    expect(followUp.getByText("Inherited root context")).toBeVisible();
    expect(followUp.queryByText("Denied days", { exact: true })).not.toBeInTheDocument();
    const disclosure = followUp.getByText("Recorded context for decision #11");
    fireEvent.click(disclosure);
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
