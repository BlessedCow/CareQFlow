import type {
  DenialInsightsFollowUpMetrics,
  DenialInsightsSummary,
  FollowUpMetricSummary,
} from "../../api/denialInsights";
import { cn } from "../../utils/cn";

interface OutcomeMetricsSectionsProps {
  darkMode: boolean;
  followUpMetrics: DenialInsightsFollowUpMetrics;
  retroRootMetrics: DenialInsightsSummary;
}

function formatRate(value: number | null) {
  if (value === null) {
    return "—";
  }

  return `${(value * 100).toFixed(1)}%`;
}

const pathLabels = {
  direct: "Direct appeal",
  after_p2p: "Appeal after P2P",
  unknown: "Unconfirmed path",
};

function FollowUpBreakdown({ metrics }: { metrics: FollowUpMetricSummary }) {
  const paths = metrics.appeal_paths;
  const incomplete =
    metrics.initiated_count - metrics.pending_count - metrics.resolved_count;
  return (
    <details className="mt-3 border-t border-[var(--cqf-border)] pt-2 text-[13px]">
      <summary className="cursor-pointer font-medium">
        Resolution and timing
      </summary>
      <div className="mt-2 space-y-2 tabular-nums">
        <p>
          {metrics.resolved_count} of {metrics.initiated_count} initiated
          reviews resolved ({formatRate(metrics.resolution_rate ?? null)})
        </p>
        {incomplete > 0 && (
          <p>
            {incomplete} initiated without a pending status or linked
            resolution.
          </p>
        )}
        <p>
          {metrics.approved_count} approved · {metrics.partially_approved_count}{" "}
          partially approved · {metrics.upheld_count} upheld ·{" "}
          {metrics.denied_count} denied · {metrics.overturned_count} overturned
        </p>
        <p>
          {metrics.median_days_from_decision == null
            ? "No usable resolution dates."
            : `Median from original decision: ${metrics.median_days_from_decision} calendar days`}
        </p>
        <p>
          {metrics.timed_count ?? 0} of {metrics.resolved_count} resolved
          reviews have usable dates.
        </p>
        {paths && metrics.resolved_count > 0 && (
          <div className="space-y-1">
            <h4 className="font-medium">Appeal paths</h4>
            {(["direct", "after_p2p", "unknown"] as const).map((key) => {
              const path = paths[key];
              if (!path.resolved_count) return null;
              return (
                <p key={key}>
                  {pathLabels[key]} · {path.overturned_count} overturned of{" "}
                  {path.resolved_count} resolved (
                  {formatRate(path.overturned_count / path.resolved_count)})
                </p>
              );
            })}
          </div>
        )}
      </div>
    </details>
  );
}

function FollowUpMetricCard({
  title,
  metrics,
  showOverturnRate,
}: {
  title: string;
  metrics: FollowUpMetricSummary;
  showOverturnRate: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-[var(--cqf-radius-md)] border p-3",
        "border-[var(--cqf-border)] bg-[var(--cqf-surface)]"
      )}
    >
      <h3 className="font-semibold">{title}</h3>

      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <div>
          <dt
            className={cn(
              "text-xs uppercase tracking-wide",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            Eligible
          </dt>
          <dd className="mt-1 font-semibold">{metrics.eligible_count}</dd>
        </div>

        <div>
          <dt
            className={cn(
              "text-xs uppercase tracking-wide",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            Initiated
          </dt>
          <dd className="mt-1 font-semibold">{metrics.initiated_count}</dd>
        </div>

        <div>
          <dt
            className={cn(
              "text-xs uppercase tracking-wide",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            Pending
          </dt>
          <dd className="mt-1 font-semibold">{metrics.pending_count}</dd>
        </div>

        <div>
          <dt
            className={cn(
              "text-xs uppercase tracking-wide",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            Resolved
          </dt>
          <dd className="mt-1 font-semibold">{metrics.resolved_count}</dd>
        </div>

        <div>
          <dt
            className={cn(
              "text-xs uppercase tracking-wide",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            Upheld / Denied
          </dt>
          <dd className="mt-1 font-semibold">
            {metrics.upheld_count + metrics.denied_count}
          </dd>
        </div>

        <div>
          <dt
            className={cn(
              "text-xs uppercase tracking-wide",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            Favorable
          </dt>
          <dd className="mt-1 font-semibold">
            {metrics.overturned_count +
              metrics.approved_count +
              metrics.partially_approved_count}
          </dd>
        </div>

        {showOverturnRate && (
          <div className="col-span-2">
            <dt
              className={cn(
                "text-xs uppercase tracking-wide",
                "text-[color:var(--cqf-text-secondary)]"
              )}
            >
              Overturn rate among resolved
            </dt>
            <dd className="mt-1 text-lg font-semibold">
              {formatRate(metrics.overturn_rate)}
            </dd>
            <dd className="text-xs">
              {metrics.overturned_count} overturned of {metrics.resolved_count}{" "}
              resolved
            </dd>
          </div>
        )}
      </dl>
      {showOverturnRate && metrics.resolution_rate !== undefined && (
        <FollowUpBreakdown metrics={metrics} />
      )}
    </div>
  );
}

export function OutcomeMetricsSections({
  followUpMetrics,
  retroRootMetrics,
}: OutcomeMetricsSectionsProps) {
  return (
    <>
      <section
        className={cn(
          "rounded-[var(--cqf-radius-md)] border p-4 ",
          "border-[var(--cqf-border)] bg-[var(--cqf-surface)]"
        )}
      >
        <div>
          <h2 className="text-lg font-semibold">Follow-up outcomes</h2>
          <p
            className={cn(
              "mt-1 text-sm",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            The date range selects original adverse decisions. Each counts once
            per review type, using its latest linked result. Only explicit
            overturns count toward the overturn rate. Pending P2P and appeal
            flags are attributed to the latest non-retro denial or partial
            decision. Timing starts at the original decision, including any
            intervening review.
          </p>
        </div>

        <div className="mt-3 grid gap-2 lg:grid-cols-3">
          <FollowUpMetricCard
            title="Peer to Peer"
            metrics={followUpMetrics.p2p}
            showOverturnRate
          />

          <FollowUpMetricCard
            title="Appeal"
            metrics={followUpMetrics.appeal}
            showOverturnRate
          />

          <FollowUpMetricCard
            title="Retro Follow-up"
            metrics={followUpMetrics.retro}
            showOverturnRate={false}
          />
        </div>
      </section>

      <section
        className={cn(
          "rounded-[var(--cqf-radius-md)] border p-4 ",
          "border-[var(--cqf-border)] bg-[var(--cqf-surface)]"
        )}
      >
        <div>
          <h2 className="text-lg font-semibold">Standalone Retro decisions</h2>
          <p
            className={cn(
              "mt-1 text-sm",
              "text-[color:var(--cqf-text-secondary)]"
            )}
          >
            Retro reviews that began without a prior clinical authorization
            decision are reported separately from denial and follow-up cohorts.
          </p>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              label: "Retro decisions",
              value: String(retroRootMetrics.decision_count),
            },
            {
              label: "Approved",
              value: String(retroRootMetrics.approved_count),
            },
            {
              label: "Partially approved",
              value: String(retroRootMetrics.partial_count),
            },
            {
              label: "Denied",
              value: String(retroRootMetrics.denied_count),
            },
          ].map((item) => (
            <div
              key={item.label}
              className={cn(
                "rounded-[var(--cqf-radius-md)] border p-4",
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
        </div>

        <div
          className={cn(
            "mt-4 text-xs",
            "text-[color:var(--cqf-text-secondary)]"
          )}
        >
          Denial rate: {formatRate(retroRootMetrics.observed_denial_rate)}
          {" · "}
          Partial approval rate:{" "}
          {formatRate(retroRootMetrics.observed_partial_rate)}
        </div>
      </section>
    </>
  );
}
