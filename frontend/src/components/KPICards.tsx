import { useMemo } from "react";
import type { AuthRequest } from "../types/auth";

interface KPICardsProps {
  data: AuthRequest[];
  comparisonData: AuthRequest[];
  showComparison: boolean;
}

interface KPIStats {
  total: number;
  approved: number;
  denied: number;
  pending: number;
  approvalRate: number;
}

function calculateStats(data: AuthRequest[]): KPIStats {
  const total = data.length;
  let approved = 0;
  let denied = 0;
  let pending = 0;

  for (const item of data) {
    if (item.status === "Approved") approved += 1;
    else if (item.status === "Denied") denied += 1;
    else if (item.status === "Pending") pending += 1;
  }

  return {
    total,
    approved,
    denied,
    pending,
    approvalRate: total === 0 ? 0 : Math.round((approved / total) * 100),
  };
}

function formatCountChange(currentValue: number, previousValue: number) {
  if (previousValue === 0) {
    return currentValue === 0 ? "No change" : "No prior count";
  }

  const change = Math.round(
    ((currentValue - previousValue) / previousValue) * 100
  );

  return `${change > 0 ? "+" : ""}${change}%`;
}

function formatRateChange(current: KPIStats, previous: KPIStats) {
  if (current.total === 0 || previous.total === 0) {
    return "No comparable rate";
  }

  const change = current.approvalRate - previous.approvalRate;
  return `${change > 0 ? "+" : ""}${change} pts`;
}

export default function KPICards({
  data,
  comparisonData,
  showComparison,
}: KPICardsProps) {
  const current = useMemo(() => calculateStats(data), [data]);
  const previous = useMemo(
    () => (showComparison ? calculateStats(comparisonData) : null),
    [comparisonData, showComparison]
  );

  const metrics = [
    {
      label: "Total Requests",
      value: current.total,
      color: "text-[color:var(--cqf-text)]",
      change: previous ? formatCountChange(current.total, previous.total) : null,
    },
    {
      label: "Approval Rate",
      value: `${current.approvalRate}%`,
      color: "text-[color:var(--cqf-success)]",
      change: previous ? formatRateChange(current, previous) : null,
    },
    {
      label: "Denied",
      value: current.denied,
      color: "text-[color:var(--cqf-danger)]",
      change: previous ? formatCountChange(current.denied, previous.denied) : null,
    },
    {
      label: "Pending",
      value: current.pending,
      color: "text-[color:var(--cqf-warning)]",
      change: previous ? formatCountChange(current.pending, previous.pending) : null,
    },
  ];

  return (
    <section
      aria-label="Authorization metrics"
      className="overflow-hidden rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-border)]"
    >
      <dl className="grid grid-cols-1 gap-px sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className="min-w-0 bg-[var(--cqf-surface)] px-4 py-3"
          >
            <dt className="text-xs font-medium text-[color:var(--cqf-text-secondary)]">
              {metric.label}
            </dt>
            <dd
              className={`mt-1 text-[26px] font-semibold leading-tight tabular-nums ${metric.color}`}
            >
              {metric.value}
            </dd>
            {metric.change !== null && (
              <dd className="mt-1 text-xs tabular-nums text-[color:var(--cqf-text-secondary)]">
                {metric.change}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}
