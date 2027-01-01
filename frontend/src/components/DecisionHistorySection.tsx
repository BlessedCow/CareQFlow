import { DataQualityIssues } from "./authorizations/DataQualityIssues";
import { useEffect, useMemo, useState } from "react";

import {
  fetchAuthDecisionSnapshots,
  type AuthDecisionSnapshot,
  type DecisionClinicalEvidence,
} from "../api/authDecisionSnapshots";
import {
  formatDateOnly,
  formatDateTime,
  formatValue,
} from "./authorizations/recordFormatting";
import { Button } from "./ui/Button";
import { Notice } from "./ui/Notice";
import { StatusIndicator, type StatusTone } from "./ui/StatusIndicator";

interface DecisionHistorySectionProps {
  workflowViewMode?: "relaxed" | "detailed";
  authId: string;
  darkMode: boolean;
}

const reviewLabels: Record<string, string> = {
  initial: "Initial",
  concurrent: "Concurrent",
  loc_change: "LOC Change",
  p2p: "Peer to Peer",
  appeal: "Appeal",
  retro: "Retro",
  unknown: "Historical",
};

const provenanceLabels: Record<string, string> = {
  loc_episode: "Recorded LOC episode",
  auth_loc_fallback: "Authorization LOC fallback",
  retro_review_context: "Reviewed service context",
  inherited_root: "Inherited from root decision",
  legacy: "Historical context",
};

function formatRecordedDate(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? formatDateOnly(value)
    : formatDateTime(value);
}

function effectiveDecisionDate(snapshot: AuthDecisionSnapshot) {
  return snapshot.snapshot_role === "follow_up"
    ? snapshot.follow_up_decision_at
    : snapshot.decision_at;
}

function compareDecisions(
  left: AuthDecisionSnapshot,
  right: AuthDecisionSnapshot,
  newestFirst = false
) {
  const time = (snapshot: AuthDecisionSnapshot) => {
    const date = effectiveDecisionDate(snapshot);
    return date ? Date.parse(date) : NaN;
  };
  const a = time(left);
  const b = time(right);
  if (!Number.isFinite(a)) return Number.isFinite(b) ? 1 : left.id - right.id;
  if (!Number.isFinite(b)) return -1;
  return (newestFirst ? b - a : a - b) || left.id - right.id;
}

function outcomeTone(outcome: string): StatusTone {
  switch (outcome) {
    case "Approved":
    case "P2P Approved":
    case "P2P Overturned":
    case "Appeal Approved":
    case "Appeal Overturned":
    case "Retro Approved":
      return "success";
    case "Denied":
    case "P2P Denied":
    case "P2P Upheld":
    case "Appeal Denied":
    case "Appeal Upheld":
    case "Retro Denied":
      return "danger";
    case "Partial":
    case "Retro Partially Approved":
      return "warning";
    default:
      return "neutral";
  }
}

interface DecisionGroup {
  anchor: AuthDecisionSnapshot;
  members: AuthDecisionSnapshot[];
  unlinked: boolean;
}

function buildDecisionGroups(
  snapshots: AuthDecisionSnapshot[]
): DecisionGroup[] {
  const roots = new Map<number, DecisionGroup>();
  const groups: DecisionGroup[] = [];
  for (const snapshot of snapshots) {
    if (
      snapshot.snapshot_role === "root" ||
      snapshot.snapshot_role === "legacy"
    ) {
      const group = { anchor: snapshot, members: [], unlinked: false };
      roots.set(snapshot.id, group);
      groups.push(group);
    }
  }
  for (const snapshot of snapshots) {
    if (roots.has(snapshot.id)) continue;
    const group =
      snapshot.snapshot_role === "follow_up" &&
      snapshot.root_snapshot_id !== null
        ? roots.get(snapshot.root_snapshot_id)
        : undefined;
    if (group) {
      group.members.push(snapshot);
    } else {
      groups.push({ anchor: snapshot, members: [], unlinked: true });
    }
  }
  groups.sort((a, b) => compareDecisions(a.anchor, b.anchor, true));
  for (const group of groups) group.members.sort(compareDecisions);
  return groups;
}

function FieldList({ fields }: { fields: Array<[string, string | number]> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 xl:grid-cols-4">
      {fields.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-[color:var(--cqf-text-secondary)]">
            {label}
          </dt>
          <dd className="mt-0.5 whitespace-pre-wrap break-words text-[13px] font-medium tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const originLabels = {
  captured: "Captured with decision",
  no_score: "No eligible score at capture",
  reconstructed: "Reconstructed from current records",
};

const sourceLabels = {
  manual: "Manual entry",
  imported: "Imported",
  timeline: "Timeline",
  other: "Other",
};

const changeLabels = {
  score: "Score",
  instrument: "Instrument",
  instrument_version: "Version",
  scoring_method: "Scoring method",
  assessed_at: "Assessed at",
  assessment_event_id: "Event ID",
  source: "Source",
  updated_at: "Last updated",
};

function SourceComparison({
  evidence,
}: {
  evidence: DecisionClinicalEvidence;
}) {
  const changes = evidence.source_changes;
  if (!changes || evidence.assessment_state !== "modified") return null;
  const keys = Object.keys(changeLabels) as Array<keyof typeof changeLabels>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <caption className="mb-2 text-left font-semibold">
          Changes to assessment #{evidence.assessment_id}
        </caption>
        <thead className="bg-[var(--cqf-surface-subtle)]">
          <tr>
            <th scope="col" className="p-2">
              Field
            </th>
            <th scope="col" className="p-2">
              At capture
            </th>
            <th scope="col" className="p-2">
              Current record
            </th>
          </tr>
        </thead>
        <tbody>
          {keys
            .filter((key) => Object.prototype.hasOwnProperty.call(changes, key))
            .map((key) => (
              <tr key={key} className="border-t border-[var(--cqf-border)]">
                <th scope="row" className="p-2">
                  {changeLabels[key]}
                </th>
                <td className="p-2">
                  {formatValue(
                    key === "updated_at"
                      ? evidence.saved_updated_at
                      : evidence[key]
                  )}
                </td>
                <td className="p-2">{formatValue(changes[key])}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs">
        The trend below uses the saved values. Only fields that differ now are
        listed.
      </p>
    </div>
  );
}

function EvidenceFields({ evidence }: { evidence: DecisionClinicalEvidence }) {
  const {
    assessment_state: state,
    documents,
    change,
    assessed_at: assessedAt,
  } = evidence;
  const dateOnly =
    assessedAt !== null && /^\d{4}-\d{2}-\d{2}$/.test(assessedAt);
  const changeLabel =
    change === null ? "Not available" : `${change > 0 ? "+" : ""}${change}`;
  const previousLabel = evidence.previous_score_calculated
    ? "Previous score (calculated)"
    : "Previous score";
  return (
    <>
      {state === "matches" && (
        <StatusIndicator tone="neutral" label="Source assessment matches" />
      )}
      {state === "modified" && (
        <Notice tone="warning">
          The source assessment was modified. The saved score is shown below.
        </Notice>
      )}
      <SourceComparison evidence={evidence} />
      {state === "deleted" && (
        <Notice tone="warning">
          The source assessment was deleted. The saved score is shown below.
        </Notice>
      )}
      {(evidence.matching_time_count ?? 0) > 1 && (
        <Notice tone="warning">
          {evidence.matching_time_count} comparable assessments share this{" "}
          {dateOnly ? "date" : "time"}. Check for duplicate entries. The highest
          assessment ID was selected.
        </Notice>
      )}
      <FieldList
        fields={[
          ["Instrument", formatValue(evidence.instrument)],
          ["Instrument version", formatValue(evidence.instrument_version)],
          ["Scoring method", formatValue(evidence.scoring_method)],
          [
            "Entry source",
            evidence.source ? sourceLabels[evidence.source] : "Not recorded",
          ],
          ["Assessment ID", `#${evidence.assessment_id}`],
          [
            "Assessment event",
            evidence.assessment_event_id === null
              ? "Not linked"
              : `#${evidence.assessment_event_id}`,
          ],
          ["Assessed at", formatRecordedDate(assessedAt)],
          [
            "Score age",
            `${evidence.age_days} ${evidence.age_days === 1 ? "day" : "days"}`,
          ],
          [
            evidence.origin === "captured"
              ? "Saved score"
              : "Reconstructed score",
            formatValue(evidence.score),
          ],
          [previousLabel, evidence.previous_score ?? "Not available"],
          ["Score change", changeLabel],
          ["Trend", evidence.trend ?? "Not available"],
          ["Comparable assessments", evidence.count],
          ["Minimum score", formatValue(evidence.minimum)],
          ["Maximum score", formatValue(evidence.maximum)],
        ]}
      />
      <div className="space-y-1 text-xs text-[color:var(--cqf-text-secondary)]">
        <p>
          Only scores for the same instrument, version and scoring method are
          compared.
        </p>
        {evidence.previous_score_calculated && (
          <p>
            The previous score was calculated from the saved score and change.
          </p>
        )}
        {evidence.origin === "captured" && (
          <div className="mt-2 space-y-1">
            {evidence.saved_updated_at && (
              <p>
                Source last updated at capture ·{" "}
                {formatRecordedDate(evidence.saved_updated_at)}
              </p>
            )}
            <h6 className="font-semibold text-[color:var(--cqf-text)]">
              Supporting PDFs at capture
            </h6>
            {documents === null ? (
              <p>Historical PDF links were not recorded.</p>
            ) : documents.length === 0 ? (
              <p>No PDF was linked to this assessment at capture.</p>
            ) : (
              <>
                {documents.map((doc) => (
                  <p key={doc.id}>
                    PDF #{doc.id} ·{" "}
                    {doc.still_linked ? "Still linked" : "No longer linked"}
                  </p>
                ))}
                {documents.some((doc) => doc.still_linked) && (
                  <p>
                    Use the matching PDF number in Clinical Assessments to view
                    an available document.
                  </p>
                )}
              </>
            )}
            {!!evidence.added_document_ids?.length && (
              <div className="pt-2">
                <h6 className="font-semibold text-[color:var(--cqf-text)]">
                  PDFs linked after capture
                </h6>
                <p>
                  {evidence.added_document_ids
                    .map((id) => `PDF #${id}`)
                    .join(", ")}
                </p>
                <p>
                  These links are current only. They were absent when the
                  decision was saved.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function ClinicalEvidenceDetails({
  snapshot,
}: {
  snapshot: AuthDecisionSnapshot;
}) {
  const evidence = snapshot.clinical_evidence;
  return (
    <details className="mt-2 rounded border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)]">
      <summary className="cursor-pointer px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]">
        <span className="text-[color:var(--cqf-accent)]">
          Clinical evidence for decision #{snapshot.id}
        </span>
        <span className="ml-2 text-[color:var(--cqf-text-secondary)]">
          {evidence ? originLabels[evidence.origin] : "Evidence unavailable"}
        </span>
      </summary>
      <div className="space-y-3 border-t border-[var(--cqf-border)] p-3">
        {!evidence ? (
          <p className="text-xs">
            Clinical evidence is unavailable for this decision.
          </p>
        ) : evidence.origin === "no_score" ? (
          <p className="text-xs">
            No eligible numeric score was recorded when this decision was saved.
          </p>
        ) : (
          <>
            {evidence.origin === "reconstructed" && (
              <Notice tone="warning">
                This decision has no saved score summary. Changes to assessment
                records can change these results.
              </Notice>
            )}
            {evidence.count > 0 ? (
              <EvidenceFields evidence={evidence} />
            ) : (
              <p className="text-xs">
                No eligible numeric score was found in the current records.
              </p>
            )}
          </>
        )}
      </div>
    </details>
  );
}

function DecisionDetails({ snapshot }: { snapshot: AuthDecisionSnapshot }) {
  const inherited = snapshot.snapshot_role === "follow_up";
  const reviewed =
    snapshot.reviewed_from ||
    snapshot.reviewed_to ||
    snapshot.reviewed_loc ||
    snapshot.retro_reason;
  return (
    <details className="mt-2 border-t border-[var(--cqf-border)] pt-2">
      <summary className="w-fit cursor-pointer text-xs font-medium text-[color:var(--cqf-accent)] focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]">
        Recorded context for decision #{snapshot.id}
      </summary>
      <div className="mt-3 space-y-3">
        {inherited && (
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            Day counts, coverage and treatment context are inherited from the
            original decision, not newly determined by this follow-up outcome.
          </p>
        )}
        {inherited && snapshot.review_type === "p2p" && (
          <FieldList
            fields={[
              [
                "P2P reviewer at decision",
                snapshot.p2p_reviewer == null
                  ? "Not captured"
                  : formatValue(snapshot.p2p_reviewer),
              ],
            ]}
          />
        )}
        <FieldList
          fields={[
            ["Facility", formatValue(snapshot.facility)],
            ["Payer", formatValue(snapshot.insurance)],
            ["Insurance plan", formatValue(snapshot.insurance_plan)],
            ["Authorization type", formatValue(snapshot.auth_type)],
            [
              inherited ? "Original decision date" : "Decision date",
              formatRecordedDate(snapshot.decision_at),
            ],
            ["Level of care", formatValue(snapshot.loc)],
            ["Days at LOC", formatValue(snapshot.days_at_current_loc)],
            [
              "Total treatment days",
              formatValue(snapshot.total_treatment_days),
            ],
            [
              inherited ? "Original requested days" : "Requested days",
              snapshot.requested_days,
            ],
            [
              inherited ? "Original approved days" : "Approved days",
              snapshot.approved_days,
            ],
            [
              inherited ? "Original denied days" : "Denied days",
              snapshot.denied_days,
            ],
            ["Denial category", formatValue(snapshot.denial_reason_category)],
            ["Denial source", formatValue(snapshot.denial_source)],
            [
              "Timeline event",
              snapshot.auth_event_id === null
                ? "Not linked"
                : `#${snapshot.auth_event_id}`,
            ],
            [
              "Context provenance",
              Object.prototype.hasOwnProperty.call(
                provenanceLabels,
                snapshot.context_provenance
              )
                ? provenanceLabels[snapshot.context_provenance]
                : formatValue(snapshot.context_provenance),
            ],
            ["Context version", snapshot.context_derivation_version],
            ["Snapshot source", formatValue(snapshot.source)],
            ["Recorded at", formatDateTime(snapshot.created_at)],
          ]}
        />
        {reviewed && (
          <div className="border-t border-[var(--cqf-border)] pt-2">
            <h5 className="mb-2 text-xs font-semibold">
              Reviewed service context
            </h5>
            <FieldList
              fields={[
                ["Reviewed from", formatDateOnly(snapshot.reviewed_from)],
                ["Reviewed to", formatDateOnly(snapshot.reviewed_to)],
                ["Reviewed LOC", formatValue(snapshot.reviewed_loc)],
                ["Retro reason", formatValue(snapshot.retro_reason)],
              ]}
            />
          </div>
        )}
      </div>
    </details>
  );
}

function DecisionRow({
  snapshot,
  group,
  detailed,
}: {
  snapshot: AuthDecisionSnapshot;
  group: DecisionGroup;
  detailed: boolean;
}) {
  const followUp = snapshot.snapshot_role === "follow_up";
  const parentId = snapshot.parent_snapshot_id;
  const parent =
    parentId === null
      ? undefined
      : [group.anchor, ...group.members].find(
          (candidate) =>
            candidate.id === parentId && candidate.id !== snapshot.id
        );
  const missingParent = followUp && (!parent || group.unlinked);
  return (
    <li className="min-w-0 px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h5 className="break-words text-sm font-semibold">
              {Object.prototype.hasOwnProperty.call(
                reviewLabels,
                snapshot.review_type
              )
                ? reviewLabels[snapshot.review_type]
                : formatValue(snapshot.review_type)}
            </h5>
            <StatusIndicator
              label={snapshot.outcome}
              tone={outcomeTone(snapshot.outcome)}
            />
          </div>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            Decision #{snapshot.id} ·{" "}
            {followUp
              ? "Follow-up"
              : snapshot.snapshot_role === "root"
              ? "Root"
              : snapshot.snapshot_role === "legacy"
              ? "Historical"
              : "Unclassified"}
          </p>
        </div>
        <p className="text-xs text-[color:var(--cqf-text-secondary)]">
          {formatRecordedDate(effectiveDecisionDate(snapshot))}
        </p>
      </div>
      {followUp ? (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <span>
            {parentId === null
              ? "Parent decision not recorded"
              : `Parent decision #${parentId}`}
          </span>
          <span>
            {snapshot.root_snapshot_id === null
              ? "Root decision not recorded"
              : `Root decision #${snapshot.root_snapshot_id}`}
          </span>
          {missingParent && (
            <span className="text-[color:var(--cqf-warning)]">
              Recorded lineage is incomplete
            </span>
          )}
          <span className="text-[color:var(--cqf-text-secondary)]">
            Inherited root context
          </span>
        </div>
      ) : (
        <div className="mt-2 rounded-[var(--cqf-radius-sm)] bg-[var(--cqf-surface-subtle)] p-2">
          <FieldList
            fields={[
              ["Level of care", formatValue(snapshot.loc)],
              ["Requested days", snapshot.requested_days],
              ["Approved days", snapshot.approved_days],
              ["Denied days", snapshot.denied_days],
            ]}
          />
        </div>
      )}
      {!followUp &&
        (snapshot.reviewed_from ||
          snapshot.reviewed_to ||
          snapshot.reviewed_loc) && (
          <p className="mt-2 break-words text-xs text-[color:var(--cqf-text-secondary)]">
            Reviewed services: {formatDateOnly(snapshot.reviewed_from)} to{" "}
            {formatDateOnly(snapshot.reviewed_to)} ·{" "}
            {formatValue(snapshot.reviewed_loc)}
          </p>
        )}
      <DataQualityIssues issues={snapshot.quality_issues} />
      <ClinicalEvidenceDetails snapshot={snapshot} />
      {detailed && <DecisionDetails snapshot={snapshot} />}
    </li>
  );
}

function DecisionHistoryRecord({
  authId,
  detailed,
}: {
  authId: string;
  detailed: boolean;
}) {
  const [snapshots, setSnapshots] = useState<AuthDecisionSnapshot[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    setSnapshots([]);
    void fetchAuthDecisionSnapshots(authId, controller.signal)
      .then((records) => {
        if (!controller.signal.aborted) setSnapshots(records);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Unable to load decision history. Refresh to retry.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, [authId, revision]);

  const groups = useMemo(() => buildDecisionGroups(snapshots), [snapshots]);

  return (
    <section aria-label="Decision history" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Decision History</h3>
          <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
            Immutable recorded decisions, separate from operational timeline
            events. Newest root decisions first; follow-ups in recorded decision
            order.
          </p>
        </div>
        <Button
          disabled={isLoading}
          onClick={() => setRevision((value) => value + 1)}
        >
          Refresh decisions
        </Button>
      </div>
      {isLoading ? (
        <Notice>Loading decision history...</Notice>
      ) : error ? (
        <Notice tone="danger">{error}</Notice>
      ) : snapshots.length === 0 ? (
        <p className="text-sm text-[color:var(--cqf-text-secondary)]">
          No immutable decision snapshots recorded yet.
        </p>
      ) : (
        <>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            {snapshots.length} recorded{" "}
            {snapshots.length === 1 ? "decision" : "decisions"}
          </p>
          {groups.map((group) => (
            <section
              key={group.anchor.id}
              aria-label={`Decision group #${group.anchor.id}`}
              className="min-w-0 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)]"
            >
              <h4 className="border-b border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] px-3 py-2 text-[13px] font-semibold">
                {group.unlinked
                  ? `Unlinked decision #${group.anchor.id}`
                  : group.anchor.snapshot_role === "legacy"
                  ? `Historical decision #${group.anchor.id}`
                  : `Decision chain #${group.anchor.id}`}
              </h4>
              <ol className="divide-y divide-[var(--cqf-border)]">
                {[group.anchor, ...group.members].map((snapshot) => (
                  <DecisionRow
                    key={snapshot.id}
                    snapshot={snapshot}
                    group={group}
                    detailed={detailed}
                  />
                ))}
              </ol>
            </section>
          ))}
        </>
      )}
    </section>
  );
}

export function DecisionHistorySection({
  authId,
  workflowViewMode = "detailed",
}: DecisionHistorySectionProps) {
  return (
    <DecisionHistoryRecord
      key={authId}
      authId={authId}
      detailed={workflowViewMode === "detailed"}
    />
  );
}
