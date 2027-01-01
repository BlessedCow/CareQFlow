import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  fetchDenialInsights,
  type ComparisonChoice,
  type DenialInsightsDimension,
  type DenialInsightsResponse,
} from "../api/denialInsights";
import { cn } from "../utils/cn";
import { DateRangeControl } from "../components/ui/DateRangeControl";
import {
  dateRangeLabel,
  resolveDateRange,
  type DateRange,
} from "../utils/dateRanges";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { SelectField } from "../components/ui/SelectField";
import { getPatternRows, type PatternSort } from "./denialInsights/patternRows";
import { ReviewerOutcomes } from "./denialInsights/ReviewerOutcomes";
import {
  ComparisonPanel,
  QualitySummary,
} from "./denialInsights/ComparisonPanel";
import { OutcomeMetricsSections } from "./denialInsights/OutcomeMetricsSections";

interface DenialInsightsPageProps {
  darkMode: boolean;
  canShowEvidenceCalculation?: boolean;
}

const DIMENSION_OPTIONS: {
  value: DenialInsightsDimension;
  label: string;
}[] = [
  { value: "insurance", label: "Insurance" },
  { value: "insurance_plan", label: "Insurance Plan" },
  { value: "facility", label: "Facility" },
  { value: "loc", label: "Level of Care" },
  {
    value: "days_at_current_loc",
    label: "Days at Current LOC",
  },
  {
    value: "total_treatment_days",
    label: "Total Treatment Days",
  },
  {
    value: "clinical_context_origin",
    label: "Clinical Score Origin",
  },
  {
    value: "clinical_instrument",
    label: "Clinical Assessment",
  },
  {
    value: "clinical_latest_score",
    label: "Latest Clinical Score",
  },
  {
    value: "clinical_score_age_days",
    label: "Clinical Score Age",
  },
  {
    value: "clinical_score_change",
    label: "Clinical Score Change",
  },
  {
    value: "clinical_score_trend",
    label: "Clinical Score Trend",
  },
  {
    value: "clinical_assessment_count",
    label: "Clinical Assessment Count",
  },
  {
    value: "clinical_min_score",
    label: "Clinical Minimum Score",
  },
  {
    value: "clinical_max_score",
    label: "Clinical Maximum Score",
  },
  { value: "auth_type", label: "Review Type" },
  { value: "outcome", label: "Decision Outcome" },
  {
    value: "denial_reason_category",
    label: "Denial Reason Category",
  },
  { value: "denial_source", label: "Denial Source" },
];

function formatRate(value: number | null): string {
  if (value === null) {
    return "—";
  }

  return `${(value * 100).toFixed(1)}%`;
}

function formatSampleState(value: string): string {
  switch (value) {
    case "standard":
      return "Standard";
    case "preliminary":
      return "Preliminary";
    default:
      return "Insufficient";
  }
}

function formatInterval(
  interval: {
    lower: number;
    upper: number;
  } | null
): string {
  if (!interval) {
    return "—";
  }

  return `${(interval.lower * 100).toFixed(1)}% to ${(
    interval.upper * 100
  ).toFixed(1)}%`;
}

function formatPoints(points: number, maximum: number): string {
  return `${points.toFixed(1)} / ${maximum.toFixed(0)}`;
}

export function DenialInsightsPage({
  darkMode,
  canShowEvidenceCalculation = false,
}: DenialInsightsPageProps) {
  const [dimensions, setDimensions] = useState<DenialInsightsDimension[]>([
    "insurance",
  ]);
  const [compareBy, setCompareBy] = useState<ComparisonChoice | "">("");
  const [dateRange, setDateRange] = useState<DateRange>("all");
  const requestGeneration = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const [result, setResult] = useState<DenialInsightsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showEvidenceCalculation, setShowEvidenceCalculation] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<PatternSort>("default");
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const rows = useMemo(
    () => (result ? getPatternRows(result, search, sort, flaggedOnly) : []),
    [result, search, sort, flaggedOnly]
  );
  const pageCount = Math.max(1, Math.ceil(rows.length / 25));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = rows.slice((currentPage - 1) * 25, currentPage * 25);

  const toggleDimension = (dimension: DenialInsightsDimension) => {
    setDimensions((current) => {
      if (current.includes(dimension)) {
        if (current.length === 1) {
          return current;
        }

        return current.filter((item) => item !== dimension);
      }

      if (current.length >= 5) {
        return current;
      }

      return [...current, dimension];
    });
  };

  const loadInsights = useCallback(async () => {
    const generation = ++requestGeneration.current;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setResult(null);
    setPage(1);
    const bounds = resolveDateRange(dateRange);
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetchDenialInsights(
        {
          dimensions,
          ...(compareBy ? { compare_by: compareBy } : {}),
          ...(bounds ? { start_at: bounds.start, end_at: bounds.end } : {}),
          ...(canShowEvidenceCalculation && showEvidenceCalculation
            ? {
                include_evidence_calculation: true,
              }
            : {}),
        },
        controller.signal
      );
      if (
        generation === requestGeneration.current &&
        !controller.signal.aborted
      )
        setResult(response);
    } catch (loadError) {
      if (generation !== requestGeneration.current) return;
      setResult(null);
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load denial insights."
      );
    } finally {
      if (generation === requestGeneration.current) {
        activeRequest.current = null;
        setIsLoading(false);
      }
    }
  }, [
    dimensions,
    compareBy,
    dateRange,
    canShowEvidenceCalculation,
    showEvidenceCalculation,
  ]);

  useEffect(() => {
    void loadInsights();
    return () => {
      requestGeneration.current += 1;
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [loadInsights]);

  const renderDimension = (option: (typeof DIMENSION_OPTIONS)[number]) => {
    const checked = dimensions.includes(option.value);
    return (
      <label
        key={option.value}
        className={cn(
          "flex items-center gap-2 rounded border px-2 py-1.5 text-[13px]",
          checked
            ? "border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)]"
            : "border-[var(--cqf-border)] bg-[var(--cqf-surface)]",
          !checked && dimensions.length >= 5 && "opacity-50"
        )}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={!checked && dimensions.length >= 5}
          onChange={() => toggleDimension(option.value)}
        />
        {option.label}
      </label>
    );
  };

  return (
    <div className="space-y-3 text-[color:var(--cqf-text)]">
      <section className="rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold">Denial Insights</h2>
            <p className="mt-1 text-[13px] text-[color:var(--cqf-text-secondary)]">
              Review observed decision patterns from historical decision
              snapshots. Associations do not establish payer policy or
              causation. Evidence strength measures the historical evidence, not
              the probability of denial.
            </p>
          </div>
          <Button onClick={() => void loadInsights()} disabled={isLoading}>
            Refresh
          </Button>
        </div>
        <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(220px,1fr)_minmax(0,3fr)]">
          <div>
            <DateRangeControl
              value={dateRange}
              onChange={setDateRange}
              label="Decision date range"
            />
            <p className="mt-2 text-xs text-[color:var(--cqf-text-secondary)]">
              Filters recorded decision dates and their associated follow-ups.
            </p>
            <div className="mt-3">
              <SelectField
                label="Compare by"
                value={compareBy}
                onChange={(event) =>
                  setCompareBy(event.target.value as ComparisonChoice | "")
                }
              >
                <option value="">Off</option>
                <option value="payer">Payer</option>
                <option value="plan">Plans within payer</option>
                <option value="facility">Facility</option>
                <option value="p2p_reviewer">P2P reviewers within payer</option>
                <option value="payer_facility">Facilities within payer</option>
              </SelectField>
            </div>
            <Button
              className="mt-2"
              onClick={() => {
                setCompareBy("");
                setDimensions(["insurance"]);
                setDateRange("all");
                setSearch("");
                setSort("default");
                setFlaggedOnly(false);
                setShowEvidenceCalculation(false);
                setPage(1);
              }}
            >
              Reset analysis
            </Button>
          </div>
          <div>
            <div className="flex justify-between gap-2 text-xs font-medium">
              <span>Group by</span>
              <span>{dimensions.length} of 5 selected</span>
            </div>
            <div className="mt-1 grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
              {DIMENSION_OPTIONS.filter(
                (option) => !option.value.startsWith("clinical_")
              ).map(renderDimension)}
            </div>
            <details className="mt-2 rounded border border-[var(--cqf-border)] p-2">
              <summary className="cursor-pointer text-sm font-medium">
                Clinical assessment dimensions (
                {
                  dimensions.filter((dimension) =>
                    dimension.startsWith("clinical_")
                  ).length
                }{" "}
                selected)
              </summary>
              <p className="mt-2 text-xs text-[color:var(--cqf-text-secondary)]">
                Group by Clinical Score Origin to separate scores saved with a
                decision from older results reconstructed from current records.
                A saved score does not establish what the payer reviewed.
              </p>
              <div className="mt-2 grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
                {DIMENSION_OPTIONS.filter((option) =>
                  option.value.startsWith("clinical_")
                ).map(renderDimension)}
              </div>
            </details>
            <p className="mt-2 text-xs text-[color:var(--cqf-text-secondary)]">
              Select one to five dimensions.
            </p>
          </div>
        </div>
        <p className="mt-3 border-t border-[var(--cqf-border)] pt-2 text-xs text-[color:var(--cqf-text-secondary)]">
          Decision cohort: {dateRangeLabel(dateRange)} ·{" "}
          {dimensions
            .map(
              (dimension) =>
                DIMENSION_OPTIONS.find((option) => option.value === dimension)
                  ?.label ?? dimension
            )
            .join(" · ")}
        </p>
      </section>

      {error && (
        <Notice tone="danger">
          {error} <Button onClick={() => void loadInsights()}>Retry</Button>
        </Notice>
      )}
      {isLoading ? (
        <Notice>Loading denial insights...</Notice>
      ) : result ? (
        <>
          <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: "Decisions",
                value: String(result.summary.decision_count),
              },
              {
                label: "Observed denial rate",
                value: formatRate(result.summary.observed_denial_rate),
              },
              {
                label: "Observed partial rate",
                value: formatRate(result.summary.observed_partial_rate),
              },
              {
                label: "Observed adverse rate",
                value: formatRate(result.summary.observed_adverse_rate),
              },
            ].map((item) => (
              <div
                key={item.label}
                className={cn(
                  "rounded-[var(--cqf-radius-md)] border p-3 ",
                  "border-[var(--cqf-border)] bg-[var(--cqf-surface)]"
                )}
              >
                <div
                  className={cn(
                    "text-sm",
                    "text-[color:var(--cqf-text-secondary)]"
                  )}
                >
                  {item.label}
                </div>

                <div className="mt-2 text-2xl font-semibold">{item.value}</div>
              </div>
            ))}
          </section>

          {result.quality && <QualitySummary quality={result.quality} />}
          {compareBy === "p2p_reviewer" && result.reviewer_outcomes && (
            <ReviewerOutcomes rows={result.reviewer_outcomes} />
          )}
          {compareBy && compareBy !== "p2p_reviewer" && result.comparisons && (
            <ComparisonPanel axis={compareBy} rows={result.comparisons} />
          )}
          <OutcomeMetricsSections
            darkMode={darkMode}
            followUpMetrics={result.follow_up_metrics}
            retroRootMetrics={result.retro_root_metrics}
          />

          <section
            className={cn(
              "rounded-[var(--cqf-radius-md)] border ",
              "border-[var(--cqf-border)] bg-[var(--cqf-surface)]"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-inherit p-4">
              <div>
                <h2 className="text-lg font-semibold">Observed patterns</h2>

                <p
                  className={cn(
                    "mt-1 text-sm",
                    "text-[color:var(--cqf-text-secondary)]"
                  )}
                >
                  {result.groups.length} grouped result
                  {result.groups.length === 1 ? "" : "s"}
                </p>
                <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
                  Baseline: {result.baseline.decision_count} decisions ·
                  Observed denial rate{" "}
                  {formatRate(result.baseline.observed_denial_rate)} ·{" "}
                  {formatSampleState(result.baseline.sample_state)} sample
                </p>
              </div>

              <div className="flex items-center gap-3">
                {canShowEvidenceCalculation && (
                  <label
                    className={cn(
                      "flex items-center gap-2 text-sm",
                      "text-[color:var(--cqf-text-secondary)]"
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={showEvidenceCalculation}
                      onChange={(event) =>
                        setShowEvidenceCalculation(event.target.checked)
                      }
                    />

                    <span>Show evidence calculation</span>
                  </label>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2 border-b border-[var(--cqf-border)] p-3">
              <label className="min-w-0 flex-1 text-xs font-medium">
                Search grouped results
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                  className="mt-1 block w-full rounded border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] p-2 text-sm"
                />
              </label>
              <SelectField
                label="Sort grouped results"
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value as PatternSort);
                  setPage(1);
                }}
              >
                <option value="default">Server order</option>
                <option value="sample">Most decisions</option>
                <option value="denial">Highest observed denial rate</option>
                <option value="adverse">Highest observed adverse rate</option>
              </SelectField>
              <label className="flex items-center gap-2 py-2 text-xs">
                <input
                  type="checkbox"
                  checked={flaggedOnly}
                  onChange={(event) => {
                    setFlaggedOnly(event.target.checked);
                    setPage(1);
                  }}
                />{" "}
                Elevated vs baseline only
              </label>
              <p
                role="status"
                className="w-full text-xs text-[color:var(--cqf-text-secondary)]"
              >
                {rows.length} of {result.groups.length} grouped results. Display
                filters do not change the decision cohort or baseline.
              </p>
            </div>
            {rows.length === 0 ? (
              <div
                className={cn(
                  "p-4 text-sm",
                  "text-[color:var(--cqf-text-secondary)]"
                )}
              >
                {result.groups.length === 0
                  ? "No decision snapshots are available for this analysis."
                  : "No grouped results match the display filters."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table
                  aria-label="Observed decision patterns"
                  className="w-full min-w-[1050px] text-left text-[13px]"
                >
                  <thead
                    className={cn(
                      "border-b",
                      "border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] text-[color:var(--cqf-text-secondary)]"
                    )}
                  >
                    <tr>
                      {dimensions.map((dimension) => {
                        const option = DIMENSION_OPTIONS.find(
                          (item) => item.value === dimension
                        );

                        return (
                          <th key={dimension} className="px-3 py-2 font-medium">
                            {option?.label ?? dimension}
                          </th>
                        );
                      })}
                      <th className="px-3 py-2 font-medium">Decisions</th>
                      <th className="px-3 py-2 font-medium">Denied</th>
                      <th className="px-3 py-2 font-medium">Partial</th>
                      <th className="px-3 py-2 font-medium">Adverse</th>
                      <th className="px-3 py-2 font-medium">Sample</th>
                      <th className="px-3 py-2 font-medium">
                        Evidence Strength
                      </th>
                      <th className="px-3 py-2 font-medium">95% Interval</th>
                      <th className="px-3 py-2 font-medium">Comparison</th>
                    </tr>
                  </thead>

                  <tbody>
                    {visibleRows.map(({ group, evaluation, key }) => {
                      return (
                        <tr
                          key={key}
                          className="border-b border-[var(--cqf-border)] hover:bg-[var(--cqf-surface-hover)]"
                        >
                          {dimensions.map((dimension, dimensionIndex) => (
                            <td
                              key={dimension}
                              className={cn(
                                "px-3 py-2",
                                dimensionIndex === 0 && "font-medium"
                              )}
                            >
                              {group.dimensions[dimension] ?? "Unknown"}
                            </td>
                          ))}

                          <td className="px-3 py-2">{group.decision_count}</td>

                          <td className="px-3 py-2">
                            {formatRate(group.observed_denial_rate)}
                          </td>

                          <td className="px-3 py-2">
                            {formatRate(group.observed_partial_rate)}
                          </td>

                          <td className="px-3 py-2">
                            {formatRate(group.observed_adverse_rate)}
                          </td>

                          <td className="px-3 py-2">
                            {formatSampleState(group.sample_state)}
                          </td>

                          <td className="px-3 py-2 align-top">
                            {evaluation?.evidence_strength ? (
                              <div className="space-y-1">
                                <div className="font-medium">
                                  {evaluation.evidence_strength.level}
                                </div>

                                <div
                                  className={cn(
                                    "text-xs",
                                    "text-[color:var(--cqf-text-secondary)]"
                                  )}
                                >
                                  {evaluation.evidence_strength.score}/100
                                </div>

                                <div
                                  className={cn(
                                    "text-xs",
                                    "text-[color:var(--cqf-text-secondary)]"
                                  )}
                                >
                                  n={evaluation.evidence_strength.sample_size}
                                  {" · "}
                                  baseline n=
                                  {
                                    evaluation.evidence_strength
                                      .baseline_sample_size
                                  }
                                </div>

                                {canShowEvidenceCalculation &&
                                  showEvidenceCalculation &&
                                  evaluation.evidence_strength.calculation && (
                                    <div
                                      className={cn(
                                        "mt-3 space-y-1 rounded-lg border p-3 text-xs",
                                        "border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)]"
                                      )}
                                    >
                                      <div>
                                        Sample strength:{" "}
                                        {formatPoints(
                                          evaluation.evidence_strength
                                            .calculation.sample_strength.points,
                                          evaluation.evidence_strength
                                            .calculation.sample_strength
                                            .maximum_points
                                        )}
                                      </div>

                                      <div>
                                        Baseline separation:{" "}
                                        {formatPoints(
                                          evaluation.evidence_strength
                                            .calculation.baseline_separation
                                            .points,
                                          evaluation.evidence_strength
                                            .calculation.baseline_separation
                                            .maximum_points
                                        )}
                                      </div>

                                      <div>
                                        Rate stability:{" "}
                                        {formatPoints(
                                          evaluation.evidence_strength
                                            .calculation.rate_stability.points,
                                          evaluation.evidence_strength
                                            .calculation.rate_stability
                                            .maximum_points
                                        )}
                                      </div>

                                      <div>
                                        Data completeness:{" "}
                                        {formatPoints(
                                          evaluation.evidence_strength
                                            .calculation.data_completeness
                                            .points,
                                          evaluation.evidence_strength
                                            .calculation.data_completeness
                                            .maximum_points
                                        )}
                                      </div>

                                      <div
                                        className={cn(
                                          "mt-2 border-t pt-2 font-medium",
                                          "border-[var(--cqf-border)]"
                                        )}
                                      >
                                        Final score:{" "}
                                        {
                                          evaluation.evidence_strength
                                            .calculation.final_score
                                        }
                                        /100
                                      </div>

                                      <div>
                                        Sample cap:{" "}
                                        {
                                          evaluation.evidence_strength
                                            .calculation.sample_cap
                                        }
                                      </div>

                                      <div>
                                        Calculation version:{" "}
                                        {
                                          evaluation.evidence_strength
                                            .calculation.version
                                        }
                                      </div>
                                    </div>
                                  )}
                              </div>
                            ) : (
                              "—"
                            )}
                          </td>

                          <td className="px-3 py-2 align-top">
                            {evaluation?.evidence_strength
                              ? formatInterval(
                                  evaluation.evidence_strength
                                    .wilson_95_interval
                                )
                              : "—"}
                          </td>

                          <td className="px-3 py-2">
                            <div>
                              {evaluation
                                ? evaluation.triggered
                                  ? "Elevated vs baseline"
                                  : "Not flagged"
                                : "Unavailable"}
                            </div>

                            {evaluation && (
                              <div
                                className={cn(
                                  "mt-1 max-w-md text-xs",
                                  "text-[color:var(--cqf-text-secondary)]"
                                )}
                              >
                                {evaluation.reason}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > 25 && (
              <div className="flex items-center justify-end gap-2 p-3 text-xs">
                <Button
                  disabled={currentPage <= 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  Previous results
                </Button>
                <span>
                  Page {currentPage} of {pageCount}
                </span>
                <Button
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage(currentPage + 1)}
                >
                  Next results
                </Button>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
