import { useState } from "react";
import type { ReviewerOutcome } from "../../api/denialInsights";
import { Button } from "../../components/ui/Button";

const pageSize = 15;

export function ReviewerOutcomes({ rows }: { rows: ReviewerOutcome[] }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const query = search.trim().toLowerCase();
  const matches = rows.filter((row) =>
    [row.reviewer ?? "Unattributed", row.payer].some((value) =>
      value.toLowerCase().includes(query)
    )
  );
  const total = rows.reduce((sum, row) => sum + row.resolved_count, 0);
  const named = rows.reduce(
    (sum, row) => sum + (row.reviewer ? row.resolved_count : 0),
    0
  );
  const start = page * pageSize;

  return (
    <section
      aria-label="P2P reviewer outcomes"
      className="space-y-3 rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4"
    >
      <h2 className="text-lg font-semibold">P2P reviewers within payer</h2>
      {!total ? (
        <p>No resolved P2P reviews for these decisions.</p>
      ) : (
        <>
          <p className="text-sm font-medium">
            {named} of {total} resolved reviews have a recorded reviewer.
          </p>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            Each original adverse decision counts once, using its latest
            resolved P2P. The date filter applies to the original decision.
            Pending reviews are excluded. Other includes every resolved outcome
            except upheld and overturned. Matching names may refer to different
            people. Small samples can produce misleading rates.
          </p>
          <label className="block text-sm">
            Search reviewers or payers
            <input
              type="search"
              autoComplete="off"
              value={search}
              className="mt-1 block w-full rounded border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-2 sm:max-w-sm"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
              }}
            />
          </label>
          {!matches.length ? (
            <p>No matching groups.</p>
          ) : (
            <div className="overflow-x-auto">
              <table
                className="w-full text-left text-sm tabular-nums"
                aria-label="Resolved P2P outcomes"
              >
                <thead className="bg-[var(--cqf-surface-subtle)]">
                  <tr>
                    {[
                      "Payer",
                      "Reviewer",
                      "Original review",
                      "LOC",
                      "Overturned / resolved",
                      "Upheld",
                      "Other",
                      "Sample",
                    ].map((label) => (
                      <th key={label} scope="col" className="p-2">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matches.slice(start, start + pageSize).map((row) => (
                    <tr
                      key={JSON.stringify([
                        row.payer,
                        row.reviewer,
                        row.review_type,
                        row.loc,
                      ])}
                      className="border-t border-[var(--cqf-border)]"
                    >
                      <td className="p-2">{row.payer}</td>
                      <th scope="row" className="p-2 font-medium">
                        {row.reviewer ?? "Unattributed"}
                      </th>
                      <td className="p-2">{row.review_type}</td>
                      <td className="p-2">{row.loc}</td>
                      <td className="whitespace-nowrap p-2">
                        {row.overturned_count} / {row.resolved_count} (
                        {(100 * row.overturn_rate).toFixed(1)}%)
                      </td>
                      <td className="p-2">{row.upheld_count}</td>
                      <td className="p-2">{row.other_count}</td>
                      <td className="p-2 capitalize">{row.sample_state}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {matches.length > pageSize && (
            <div className="flex items-center justify-between gap-2 text-sm">
              <Button disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              Page {page + 1} of {Math.ceil(matches.length / pageSize)}
              <Button
                disabled={start + pageSize >= matches.length}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
