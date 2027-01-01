import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchDenialInsights } from "../../api/denialInsights";
import { DenialInsightsPage } from "../DenialInsightsPage";

vi.mock("../../api/denialInsights", () => ({
  fetchDenialInsights: vi.fn(),
}));

const mockedFetchDenialInsights = vi.mocked(fetchDenialInsights);

function responseFor(dimensions: string[] = ["insurance"]) {
  return {
    dimensions,
    filters: {},
    baseline_filters: {},
    start_at: null,
    end_at: null,
    summary: {
      decision_count: 10,
      approved_count: 5,
      partial_count: 1,
      denied_count: 4,
      adverse_count: 5,
      unclassified_count: 0,
      observed_denial_rate: 0.4,
      observed_partial_rate: 0.1,
      observed_adverse_rate: 0.5,
      requested_days: 50,
      approved_days: 30,
      denied_days: 20,
    },
    follow_up_metrics: {
      p2p: {
        eligible_count: 5,
        initiated_count: 4,
        pending_count: 1,
        resolved_count: 3,
        approved_count: 0,
        denied_count: 0,
        upheld_count: 2,
        overturned_count: 1,
        partially_approved_count: 0,
        overturn_rate: 1 / 3,
        resolution_rate: 0.75,
        timed_count: 2,
        median_days_from_decision: 0,
      },
      appeal: {
        eligible_count: 3,
        initiated_count: 2,
        pending_count: 0,
        resolved_count: 2,
        approved_count: 0,
        denied_count: 1,
        upheld_count: 0,
        overturned_count: 1,
        partially_approved_count: 0,
        overturn_rate: 0.5,
        resolution_rate: 1,
        timed_count: 2,
        median_days_from_decision: 4.5,
        appeal_paths: {
          direct: { resolved_count: 1, overturned_count: 0 },
          after_p2p: { resolved_count: 1, overturned_count: 1 },
          unknown: { resolved_count: 0, overturned_count: 0 },
        },
      },
      retro: {
        eligible_count: 2,
        initiated_count: 1,
        pending_count: 0,
        resolved_count: 1,
        approved_count: 1,
        denied_count: 0,
        upheld_count: 0,
        overturned_count: 0,
        partially_approved_count: 0,
        overturn_rate: null,
      },
    },
    retro_root_metrics: {
      decision_count: 3,
      approved_count: 1,
      partial_count: 1,
      denied_count: 1,
      adverse_count: 2,
      unclassified_count: 0,
      observed_denial_rate: 1 / 3,
      observed_partial_rate: 1 / 3,
      observed_adverse_rate: 2 / 3,
      requested_days: 15,
      approved_days: 5,
      denied_days: 5,
    },
    baseline: {
      dimensions: {},
      decision_count: 10,
      approved_count: 5,
      partial_count: 1,
      denied_count: 4,
      adverse_count: 5,
      unclassified_count: 0,
      observed_denial_rate: 0.4,
      observed_partial_rate: 0.1,
      observed_adverse_rate: 0.5,
      requested_days: 50,
      approved_days: 30,
      denied_days: 20,
      sample_state: "preliminary" as const,
    },
    groups: [
      {
        dimensions: {
          insurance: "Payer A",
          loc: "RTC",
          days_at_current_loc: "11",
        },
        decision_count: 5,
        approved_count: 2,
        partial_count: 1,
        denied_count: 2,
        adverse_count: 3,
        unclassified_count: 0,
        observed_denial_rate: 0.4,
        observed_partial_rate: 0.2,
        observed_adverse_rate: 0.6,
        requested_days: 25,
        approved_days: 15,
        denied_days: 10,
        sample_state: "preliminary" as const,
      },
    ],
    evaluations: [
      {
        triggered: false,
        dimensions: {
          insurance: "Payer A",
        },
        decision_count: 5,
        baseline_decision_count: 10,
        observed_denial_rate: 0.4,
        baseline_denial_rate: 0.4,
        absolute_rate_difference: 0,
        relative_rate_increase: 0,
        minimum_sample_size: 5,
        minimum_denial_rate: 0.2,
        minimum_relative_increase: 0.25,
        reason:
          "Observed denial rate does not exceed the selected baseline by the configured amount.",
        evidence_strength: {
          score: 62,
          level: "Moderate",
          sample_size: 5,
          baseline_sample_size: 10,
          wilson_95_interval: {
            lower: 0.1176,
            upper: 0.7693,
          },
        },
      },
    ],
  };
}

describe("DenialInsightsPage", () => {
  beforeEach(() => {
    mockedFetchDenialInsights.mockReset();
    mockedFetchDenialInsights.mockResolvedValue(responseFor());
  });

  it("requests reviewer outcomes explicitly and searches the returned groups locally", async () => {
    const group = {
      payer: "Example Health",
      review_type: "concurrent",
      loc: "RTC",
      resolved_count: 2,
      overturned_count: 1,
      upheld_count: 1,
      other_count: 0,
      overturn_rate: 0.5,
      sample_state: "insufficient" as const,
    };
    mockedFetchDenialInsights.mockResolvedValue({
      ...responseFor(),
      reviewer_outcomes: [
        { ...group, reviewer: "Example Reviewer" },
        { ...group, reviewer: null },
      ],
    });
    render(<DenialInsightsPage darkMode={false} />);
    await screen.findByText("Observed patterns");
    expect(screen.queryByText("Example Reviewer")).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Compare by" }), {
      target: { value: "p2p_reviewer" },
    });
    expect(await screen.findByText("Example Reviewer")).toBeVisible();
    await waitFor(() =>
      expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
        { dimensions: ["insurance"], compare_by: "p2p_reviewer" },
        expect.any(AbortSignal)
      )
    );
    const calls = mockedFetchDenialInsights.mock.calls.length;
    expect(screen.getByText("Unattributed")).toBeVisible();
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search reviewers or payers" }),
      {
        target: { value: "reviewer" },
      }
    );
    expect(screen.queryByText("Unattributed")).toBeNull();
    expect(screen.getByText("1 / 2 (50.0%)")).toBeVisible();
    expect(mockedFetchDenialInsights).toHaveBeenCalledTimes(calls);
    fireEvent.click(screen.getByText("Reset analysis"));
    expect(screen.queryByText("Example Reviewer")).toBeNull();
  });

  it("requests matched peers, searches locally and clears the comparison on reset", async () => {
    const data = responseFor();
    const quality = {
      decision_count: 10,
      flagged_count: 2,
      issues: { "Missing denial source": 2 },
      evidence: { "Captured with decision": 10 },
    };
    mockedFetchDenialInsights.mockResolvedValue({
      ...data,
      quality,
      comparisons: [
        {
          names: ["North Center"],
          review: "concurrent",
          loc: "RTC",
          summary: data.summary,
          classified_count: 10,
          sample_state: "preliminary",
          interval: [0.1682, 0.6873],
          peer_count: 10,
          peer_denied: 2,
          peer_rate: 0.2,
          difference_points: 20,
          denial_categories: { Administrative: 4 },
          duration: {
            valid_count: 10,
            grant_count: 6,
            requested_days: 50,
            approved_days: 30,
            denied_days: 20,
            mean_granted_days: 5,
            median_granted_days: 4,
            min_granted_days: 2,
            max_granted_days: 10,
            approved_day_share: 0.6,
            grant_sample_state: "preliminary",
            peer_grant_count: 8,
            peer_mean_granted_days: 4.5,
            difference_days: 0.5,
          },
          quality,
          follow_ups: data.follow_up_metrics,
        },
      ],
    });
    render(<DenialInsightsPage darkMode={false} />);
    fireEvent.click(await screen.findByText(/2 of 10 decisions flagged/));
    expect(screen.getByText("Missing denial source")).toBeVisible();
    const select = screen.getByRole("combobox", { name: "Compare by" });
    fireEvent.change(select, { target: { value: "facility" } });
    expect(await screen.findByText("North Center")).toBeVisible();
    expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
      { dimensions: ["insurance"], compare_by: "facility" },
      expect.any(AbortSignal)
    );
    expect(screen.getByText("20.0% (+20 pp)")).toBeVisible();
    fireEvent.click(screen.getByText("Outcomes, days and data quality"));
    expect(
      screen.getByText(/Mean days granted 5 across 6 grants/)
    ).toBeVisible();
    const requests = mockedFetchDenialInsights.mock.calls.length;
    fireEvent.change(
      screen.getByRole("combobox", { name: "Comparison view" }),
      {
        target: { value: "duration" },
      }
    );
    expect(screen.getByText("Mean 5 · Median 4")).toBeVisible();
    expect(screen.getByText("Range 2 to 10 across 6 grants")).toBeVisible();
    expect(screen.getByText("Mean difference +0.5 days")).toBeVisible();
    expect(
      screen.getByText("Requested days approved").nextElementSibling
    ).toHaveTextContent("60.0%");
    expect(
      screen.getByRole("combobox", { name: "Sort comparisons" })
    ).toHaveValue("grants");
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search comparison groups" }),
      {
        target: { value: "South" },
      }
    );
    expect(screen.queryByText("North Center")).toBeNull();
    expect(mockedFetchDenialInsights).toHaveBeenCalledTimes(requests);
    fireEvent.click(screen.getByRole("button", { name: "Reset analysis" }));
    await screen.findByText(/2 of 10 decisions flagged/);
    expect(select).toHaveValue("");
    expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
      { dimensions: ["insurance"] },
      expect.any(AbortSignal)
    );
  });

  it("queries by insurance by default", async () => {
    render(<DenialInsightsPage darkMode={false} />);

    await waitFor(() => {
      expect(mockedFetchDenialInsights).toHaveBeenCalledWith(
        {
          dimensions: ["insurance"],
        },
        expect.any(AbortSignal)
      );
    });
  });

  it("queries inclusive custom calendar dates and clears them with all dates", async () => {
    render(<DenialInsightsPage darkMode={false} />);
    await screen.findByText("Payer A");
    fireEvent.click(
      screen.getByRole("button", { name: "Choose custom date range" })
    );
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "09/01/2026" },
    });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "09/30/2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply range" }));
    await waitFor(() =>
      expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
        {
          dimensions: ["insurance"],
          start_at: "2026-09-01",
          end_at: "2026-09-30",
        },
        expect.any(AbortSignal)
      )
    );
    fireEvent.change(
      screen.getByRole("combobox", { name: "Decision date range" }),
      { target: { value: "all" } }
    );
    await waitFor(() =>
      expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
        { dimensions: ["insurance"] },
        expect.any(AbortSignal)
      )
    );
  });

  it("groups by the origin of the clinical score", async () => {
    render(<DenialInsightsPage darkMode={false} />);
    await screen.findByText("Payer A");
    fireEvent.click(screen.getByText(/^Clinical assessment dimensions/));
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Clinical Score Origin" })
    );

    await waitFor(() => {
      expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
        { dimensions: ["insurance", "clinical_context_origin"] },
        expect.any(AbortSignal)
      );
    });
  });

  it("supports multiple dimensions", async () => {
    render(<DenialInsightsPage darkMode={false} />);

    await screen.findByText("Payer A");

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Level of Care",
      })
    );

    await waitFor(() => {
      expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
        {
          dimensions: ["insurance", "loc"],
        },
        expect.any(AbortSignal)
      );
    });
  });

  it("does not allow the final dimension to be removed", async () => {
    render(<DenialInsightsPage darkMode={false} />);

    await screen.findByText("Payer A");

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Insurance",
      })
    );

    expect(
      screen.getByRole("checkbox", {
        name: "Insurance",
      })
    ).toBeChecked();

    expect(mockedFetchDenialInsights).toHaveBeenCalledTimes(1);
  });

  it("limits selection to five dimensions", async () => {
    render(<DenialInsightsPage darkMode={false} />);

    await screen.findByText("Payer A");

    for (const label of [
      "Insurance Plan",
      "Facility",
      "Level of Care",
      "Days at Current LOC",
    ]) {
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: label,
        })
      );
    }

    await waitFor(() => {
      expect(screen.getByText("5 of 5 selected")).toBeInTheDocument();
    });

    expect(
      screen.getByRole("checkbox", {
        name: "Total Treatment Days",
      })
    ).toBeDisabled();
  });

  it("renders one column for each selected dimension", async () => {
    mockedFetchDenialInsights.mockResolvedValue(
      responseFor(["insurance", "loc"])
    );

    render(<DenialInsightsPage darkMode={false} />);

    await screen.findByText("Payer A");

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Level of Care",
      })
    );

    expect(
      await screen.findByRole("columnheader", {
        name: "Insurance",
      })
    ).toBeInTheDocument();

    expect(
      screen.getByRole("columnheader", {
        name: "Level of Care",
      })
    ).toBeInTheDocument();

    expect(screen.getByText("RTC")).toBeInTheDocument();
  });

  it("shows evidence strength to denial insights users", async () => {
    render(<DenialInsightsPage darkMode={false} />);

    expect(await screen.findByText("Moderate")).toBeInTheDocument();

    expect(screen.getByText("62/100")).toBeInTheDocument();

    expect(screen.getByText("11.8% to 76.9%")).toBeInTheDocument();
  });

  it("does not show the calculation toggle to non admins", async () => {
    render(
      <DenialInsightsPage darkMode={false} canShowEvidenceCalculation={false} />
    );

    await screen.findByText("Moderate");

    expect(
      screen.queryByRole("checkbox", {
        name: "Show evidence calculation",
      })
    ).not.toBeInTheDocument();
  });

  it("allows admins to request evidence calculation", async () => {
    mockedFetchDenialInsights
      .mockResolvedValueOnce(responseFor())
      .mockResolvedValueOnce({
        ...responseFor(),
        evaluations: [
          {
            ...responseFor().evaluations[0],
            evidence_strength: {
              ...responseFor().evaluations[0].evidence_strength,
              calculation: {
                version: "1.1",
                sample_strength: {
                  points: 20,
                  maximum_points: 40,
                  effective_sample_size: 10,
                  standard_sample_size: 20,
                },
                baseline_separation: {
                  points: 12,
                  maximum_points: 30,
                  absolute_rate_difference: 0.1,
                  full_points_difference: 0.25,
                },
                rate_stability: {
                  points: 10,
                  maximum_points: 20,
                  wilson_interval_width: 0.4,
                },
                data_completeness: {
                  points: 10,
                  maximum_points: 10,
                  ratio: 1,
                },
                uncapped_score: 52,
                sample_cap: 49,
                final_score: 49,
              },
            },
          },
        ],
      });

    render(<DenialInsightsPage darkMode={false} canShowEvidenceCalculation />);

    await screen.findByText("Moderate");

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Show evidence calculation",
      })
    );

    await waitFor(() => {
      expect(mockedFetchDenialInsights).toHaveBeenLastCalledWith(
        {
          dimensions: ["insurance"],
          include_evidence_calculation: true,
        },
        expect.any(AbortSignal)
      );
    });

    expect(await screen.findByText(/Sample strength:/)).toBeInTheDocument();

    expect(screen.getByText(/Calculation version:/)).toBeInTheDocument();
  });

  it("shows follow-up and standalone Retro metrics", async () => {
    render(<DenialInsightsPage darkMode={false} />);

    expect(await screen.findByText("Follow-up outcomes")).toBeInTheDocument();

    expect(screen.getByText("Peer to Peer")).toBeInTheDocument();
    expect(screen.getByText("Appeal")).toBeInTheDocument();
    expect(screen.getByText("Retro Follow-up")).toBeInTheDocument();

    expect(screen.getByText("Standalone Retro decisions")).toBeInTheDocument();

    expect(screen.getByText("33.3%")).toBeInTheDocument();
    const details = screen.getAllByText("Resolution and timing");
    expect(details).toHaveLength(2);
    fireEvent.click(details[0]);
    expect(
      screen.getByText("3 of 4 initiated reviews resolved (75.0%)")
    ).toBeVisible();
    expect(
      screen.getByText(/Median from original decision: 0 calendar days/)
    ).toBeVisible();
    fireEvent.click(details[1]);
    expect(
      screen.getByText("Direct appeal · 0 overturned of 1 resolved (0.0%)")
    ).toBeVisible();
    expect(
      screen.getByText("Appeal after P2P · 1 overturned of 1 resolved (100.0%)")
    ).toBeVisible();
    expect(screen.queryByText(/Unconfirmed path/)).toBeNull();
  });

  it("aborts superseded queries and ignores their late responses", async () => {
    let resolveOld!: (value: ReturnType<typeof responseFor>) => void;
    mockedFetchDenialInsights.mockReset();
    mockedFetchDenialInsights.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    );
    mockedFetchDenialInsights.mockResolvedValueOnce(
      responseFor(["insurance", "loc"])
    );
    render(<DenialInsightsPage darkMode={false} />);
    const signal = mockedFetchDenialInsights.mock.calls[0][1];
    fireEvent.click(screen.getByRole("checkbox", { name: "Level of Care" }));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByText("RTC")).toBeInTheDocument();
    await act(async () =>
      resolveOld({ ...responseFor(), groups: [], evaluations: [] })
    );
    expect(screen.getByText("RTC")).toBeInTheDocument();
  });

  it("keeps the query cohort unchanged when filtering displayed results", async () => {
    render(<DenialInsightsPage darkMode={false} />);
    await screen.findByText("Payer A");
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search grouped results" }),
      { target: { value: "missing" } }
    );
    expect(
      screen.getByText("No grouped results match the display filters.")
    ).toBeInTheDocument();
    expect(mockedFetchDenialInsights).toHaveBeenCalledTimes(1);
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search grouped results" }),
      { target: { value: "payer a" } }
    );
    expect(screen.getByText("Payer A")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Elevated vs baseline only" })
    );
    expect(
      screen.getByText("No grouped results match the display filters.")
    ).toBeInTheDocument();
  });

  it("allows retry after a failed query", async () => {
    mockedFetchDenialInsights.mockRejectedValueOnce(
      new Error("Analysis unavailable")
    );
    render(<DenialInsightsPage darkMode={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Analysis unavailable"
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Payer A")).toBeInTheDocument();
  });

  it("aborts an outstanding query on unmount", () => {
    mockedFetchDenialInsights.mockImplementationOnce(
      () => new Promise(() => {})
    );
    const view = render(<DenialInsightsPage darkMode={false} />);
    const signal = mockedFetchDenialInsights.mock.calls[0][1];
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
