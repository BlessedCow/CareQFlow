import { useMemo, useState } from "react";
import type {
  ComparisonAxis,
  DecisionComparison,
  DecisionQuality,
} from "../../api/denialInsights";
import { Button } from "../../components/ui/Button";
import { SelectField } from "../../components/ui/SelectField";

const titles: Record<ComparisonAxis, string> = {
  payer: "Payer comparisons",
  facility: "Facility comparisons",
  plan: "Plan comparisons within each payer",
  payer_facility: "Facility comparisons within each payer",
};
const pageSize = 10;
const panel =
  "rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4";
const secondary = "text-xs text-[color:var(--cqf-text-secondary)]";

function rate(value: number | null) {
  return value === null ? "Unavailable" : (100 * value).toFixed(1) + "%";
}

function Counts({
  title,
  values,
}: {
  title: string;
  values: Record<string, number>;
}) {
  return (
    <div className="min-w-0">
      <h4 className="mb-1 font-medium">{title}</h4>
      {!Object.keys(values).length && (
        <p className={secondary}>None recorded</p>
      )}
      <dl>
        {Object.entries(values).map(([label, count]) => (
          <div key={label} className="flex justify-between gap-3 py-0.5">
            <dt className="break-words">{label}</dt>
            <dd className="font-medium tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function QualitySummary({ quality }: { quality: DecisionQuality }) {
  return (
    <details className={panel + " text-sm"}>
      <summary className="cursor-pointer font-semibold">
        Data quality · {quality.flagged_count} of {quality.decision_count}{" "}
        decisions flagged
      </summary>
      <p className={"my-2 " + secondary}>
        Each decision counts once in the total and can appear under several
        checks. Flags do not remove decisions from observed rates. Scores can be
        absent even when structured assessments exist. Review current source
        changes and document links in Decision History.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <Counts title="Checks to review" values={quality.issues} />
        <Counts title="Clinical evidence origin" values={quality.evidence} />
      </div>
    </details>
  );
}

function DurationSummary({ row }: { row: DecisionComparison }) {
  const { duration: days, summary } = row;
  const delta = days.difference_days;
  return (
    <div className="grid gap-3 tabular-nums sm:grid-cols-2 xl:grid-cols-4">
      <div className="min-w-0">
        <h4 className="break-words font-semibold">{row.names.join(" / ")}</h4>
        <p className={secondary}>
          {row.review} · {row.loc}
        </p>
        <p className={secondary}>
          {days.valid_count} of {summary.decision_count} decisions included
        </p>
      </div>
      <div>
        <p className={secondary}>Requested days approved</p>
        <p className="font-semibold">{rate(days.approved_day_share)}</p>
        <p>
          {days.requested_days} requested · {days.approved_days} approved ·{" "}
          {days.denied_days} denied
        </p>
      </div>
      <div>
        <p className={secondary}>
          Days per grant · {days.grant_sample_state} sample
        </p>
        {days.grant_count ? (
          <>
            <p className="font-semibold">
              Mean {days.mean_granted_days} · Median {days.median_granted_days}
            </p>
            <p>
              Range {days.min_granted_days} to {days.max_granted_days} across{" "}
              {days.grant_count} grants
            </p>
          </>
        ) : (
          <p>No positive grants</p>
        )}
      </div>
      <div>
        <p className={secondary}>
          Matched peers · {days.peer_grant_count} grants
        </p>
        {delta == null ? (
          <p>
            {days.peer_grant_count
              ? "Too few grants to compare"
              : "No eligible peer grants"}
          </p>
        ) : (
          <>
            <p className="font-semibold">
              Peer mean {days.peer_mean_granted_days} days
            </p>
            <p>
              Mean difference {delta > 0 ? "+" : ""}
              {delta} days
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function ComparisonDetails({ row }: { row: DecisionComparison }) {
  const { summary, interval, duration } = row;
  return (
    <details className="mt-2 text-[13px]">
      <summary className="cursor-pointer font-medium">
        Outcomes, days and data quality
      </summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div className="space-y-1">
          <h4 className="font-medium">Decisions</h4>
          <p>
            {summary.approved_count} approved · {summary.partial_count} partial
            · {summary.denied_count} denied
          </p>
          <p>{summary.unclassified_count} unclassified</p>
          <p>
            95% Wilson interval for denials{" "}
            {interval
              ? rate(interval[0]) + " to " + rate(interval[1])
              : "unavailable"}
          </p>
          <p>{row.peer_count} classified peer decisions</p>
          {row.peer_rate !== null && (
            <p>{row.peer_denied} full denials among peers</p>
          )}
          <h4 className="pt-2 font-medium">Authorization days</h4>
          <p>
            {duration.requested_days} requested · {duration.approved_days}{" "}
            approved · {duration.denied_days} denied
          </p>
          <p>
            Mean days granted {duration.mean_granted_days ?? "unavailable"}{" "}
            across {duration.grant_count} grants
          </p>
          <p className={secondary}>
            {duration.valid_count} of {summary.decision_count} decisions have
            eligible original day totals. Only those contribute to day metrics.
            Grants require positive approved days.
          </p>
        </div>
        <div className="space-y-3">
          <Counts
            title="Full denial categories"
            values={row.denial_categories}
          />
          {(["p2p", "appeal"] as const).map((kind) => {
            const metric = row.follow_ups[kind];
            return (
              <div key={kind}>
                <h4 className="font-medium">
                  {kind === "p2p" ? "Peer-to-peer" : "Appeal"}
                </h4>
                <p>
                  {metric.overturned_count} overturned of{" "}
                  {metric.resolved_count} resolved ({rate(metric.overturn_rate)}
                  )
                </p>
                {metric.resolution_rate !== undefined && (
                  <p className={secondary}>
                    {metric.resolved_count} of {metric.initiated_count}{" "}
                    initiated resolved ({rate(metric.resolution_rate)})
                    {metric.median_days_from_decision != null &&
                      ` · Median ${metric.median_days_from_decision} days from original decision (n=${metric.timed_count})`}
                  </p>
                )}
                <p className={secondary}>
                  {metric.pending_count} pending · {metric.approved_count}{" "}
                  approved · {metric.upheld_count} upheld
                </p>
              </div>
            );
          })}
        </div>
        <div className="space-y-3">
          <Counts title="Checks to review" values={row.quality.issues} />
          <Counts
            title="Clinical evidence origin"
            values={row.quality.evidence}
          />
        </div>
      </div>
    </details>
  );
}

export function ComparisonPanel({
  axis,
  rows,
}: {
  axis: ComparisonAxis;
  rows: DecisionComparison[];
}) {
  const [query, setQuery] = useState("");
  const [durationView, setDurationView] = useState(false);
  const [order, setOrder] = useState("volume");
  const [page, setPage] = useState(1);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    const matches = rows.filter((row) =>
      [...row.names, row.review, row.loc].join(" ").toLowerCase().includes(term)
    );
    return matches.sort((a, b) => {
      if (order === "mean")
        return (
          (b.duration.mean_granted_days ?? -1) -
          (a.duration.mean_granted_days ?? -1)
        );
      if (order === "share")
        return (
          (b.duration.approved_day_share ?? -1) -
          (a.duration.approved_day_share ?? -1)
        );
      if (order === "grants")
        return b.duration.grant_count - a.duration.grant_count;
      if (order === "flags")
        return b.quality.flagged_count - a.quality.flagged_count;
      if (order === "name")
        return a.names.join(" / ").localeCompare(b.names.join(" / "));
      if (order === "difference")
        return (b.difference_points ?? -101) - (a.difference_points ?? -101);
      return b.classified_count - a.classified_count;
    });
  }, [rows, query, order]);
  const start = (page - 1) * pageSize;
  return (
    <section className={panel + " space-y-3 text-sm"} aria-label={titles[axis]}>
      <h3 className="font-semibold">{titles[axis]}</h3>
      <p className={secondary}>
        Peers include other known groups with the same review type and level of
        care in the selected period. Plan and within-payer comparisons also
        match the payer. Search only changes the rows shown.
      </p>
      {durationView ? (
        <p className={secondary}>
          Approval share divides total approved days by total requested days,
          including full denials. Grant lengths use positive approvals only,
          including partial grants. Inconsistent totals and inherited follow-up
          days are excluded. Comparing mean lengths requires at least five
          grants on each side.
        </p>
      ) : (
        <p className={secondary}>
          Peer denial rates and differences require at least five classified
          decisions on each side.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          label="Comparison view"
          value={durationView ? "duration" : "outcomes"}
          onChange={(event) => {
            const duration = event.target.value === "duration";
            setDurationView(duration);
            setOrder(duration ? "grants" : "volume");
            setPage(1);
          }}
        >
          <option value="outcomes">Decision outcomes</option>
          <option value="duration">Authorization duration</option>
        </SelectField>
        <label className={secondary}>
          Search comparison groups
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            className="mt-1 block min-h-[var(--cqf-control-height)] w-full rounded border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 text-sm text-[color:var(--cqf-text)]"
          />
        </label>
        <SelectField
          label="Sort comparisons"
          value={order}
          onChange={(event) => {
            setOrder(event.target.value);
            setPage(1);
          }}
        >
          {durationView ? (
            <>
              <option value="grants">Most grants</option>
              <option value="mean">Longest mean grant</option>
              <option value="share">Highest share of days approved</option>
            </>
          ) : (
            <>
              <option value="volume">Most classified decisions</option>
              <option value="flags">Most flagged decisions</option>
              <option value="difference">
                Largest denial rate difference first
              </option>
            </>
          )}
          <option value="name">Group name</option>
        </SelectField>
      </div>
      {!visible.length && <p>No comparison groups match this selection.</p>}
      {visible.slice(start, start + pageSize).map((row) => (
        <article
          key={JSON.stringify([row.names, row.loc, row.review])}
          className="border-t border-[var(--cqf-border)] pt-3"
        >
          {durationView ? (
            <DurationSummary row={row} />
          ) : (
            <div className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-3 xl:grid-cols-6">
              <div className="col-span-2 min-w-0">
                <h4 className="break-words font-semibold">
                  {row.names.join(" / ")}
                </h4>
                <p className={secondary}>
                  {row.review} · {row.loc} · {row.sample_state} sample
                </p>
              </div>
              <div>
                <p className={secondary}>Denied</p>
                {rate(row.summary.observed_denial_rate)}
                {row.classified_count > 0 && (
                  <span>
                    {" "}
                    ({row.summary.denied_count}/{row.classified_count})
                  </span>
                )}
              </div>
              <div>
                <p className={secondary}>Denied or partial</p>
                {rate(row.summary.observed_adverse_rate)}
              </div>
              <div>
                <p className={secondary}>Peer denial rate</p>
                {row.difference_points === null ? (
                  row.peer_count === 0 ? (
                    "No eligible peers"
                  ) : (
                    "Small sample"
                  )
                ) : (
                  <span>
                    {rate(row.peer_rate)} (
                    {row.difference_points > 0 ? "+" : ""}
                    {row.difference_points} pp)
                  </span>
                )}
              </div>
              <div>
                <p className={secondary}>Flagged for review</p>
                {row.quality.flagged_count} of {row.quality.decision_count}
              </div>
            </div>
          )}
          <ComparisonDetails row={row} />
        </article>
      ))}
      {visible.length > pageSize && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span>
            {start + 1}–{Math.min(start + pageSize, visible.length)} of{" "}
            {visible.length}
          </span>
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous comparisons
          </Button>
          <Button
            disabled={start + pageSize >= visible.length}
            onClick={() => setPage(page + 1)}
          >
            Next comparisons
          </Button>
        </div>
      )}
    </section>
  );
}
