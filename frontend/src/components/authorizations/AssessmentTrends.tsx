import { memo } from "react";
import type { ClinicalAssessmentInstrument } from "../../api/clinicalAssessmentCatalog";
import type { ClinicalAssessmentRecord } from "../../api/clinicalAssessments";
import { parseDateOnly } from "../../utils/authSchedule";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import { findAssessmentInstrument, isSupportedAssessmentRecord } from "./assessmentPresentation";

export type HistoryFilters = { instrument: string; from: string; through: string };
type Catalog = ClinicalAssessmentInstrument[];
type RecordList = ClinicalAssessmentRecord[];

function instrumentName(row: ClinicalAssessmentRecord, catalog: Catalog) {
  return findAssessmentInstrument(catalog, row.instrument)?.instrument ?? row.instrument;
}

export function filterHistory(records: RecordList, catalog: Catalog, filters: HistoryFilters) {
  return records.filter((row) => {
    const day = row.assessed_at.slice(0, 10);
    return (!filters.instrument || instrumentName(row, catalog) === filters.instrument) &&
      ((!filters.from && !filters.through) || (
        !!parseDateOnly(day) && (!filters.from || day >= filters.from) &&
        (!filters.through || day <= filters.through)
      ));
  }).sort((a, b) => b.assessed_at.localeCompare(a.assessed_at) || b.id - a.id);
}

interface Series {
  title: string;
  identity: string;
  component: boolean;
  maximum: number;
  points: { id: number; day: string; value: number }[];
}

export function buildSeries(visible: RecordList, catalog: Catalog) {
  const groups = new Map<string, Series>();
  for (const row of [...visible].reverse()) {
    const definition = findAssessmentInstrument(catalog, row.instrument);
    const day = row.assessed_at.slice(0, 10);
    if (!definition || !parseDateOnly(day) || !isSupportedAssessmentRecord(row, definition)) continue;

    const format = definition.result_formats.find((item) => item.scoring_method === row.scoring_method);
    const identity = [definition.instrument, row.instrument_version ?? null, row.scoring_method ?? null];
    const heading = [
      definition.instrument,
      row.instrument_version,
      format?.label ?? row.scoring_method,
    ].filter(Boolean).join(" · ");

    function add(key: string | null, label: string, value: number | null, maximum: number | null) {
      if (value === null || !Number.isFinite(value) || maximum === null || maximum <= 0) return;
      const groupKey = JSON.stringify([...identity, key]);
      let series = groups.get(groupKey);
      if (!series) {
        series = { title: heading + label, identity: JSON.stringify(identity), component: key !== null, maximum, points: [] };
        groups.set(groupKey, series);
      }
      series.points.push({ day, id: row.id, value });
    }

    add(null, "", row.score, definition.max_score);
    for (const result of row.results ?? []) {
      const component = (format?.components ?? definition.optional_components ?? [])
        .find((item) => item.component_key === result.component_key);
      if (component) {
        add(component.component_key, " · " + component.label, result.numeric_value, component.max_score);
      }
    }
  }
  return [...groups.values()];
}

const control = "mt-1 block w-full rounded-md border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-2";

export const AssessmentTrends = memo(function AssessmentTrends({ records, visible, catalog, filters, onChange }: {
  records: RecordList;
  visible: RecordList;
  catalog: Catalog;
  filters: HistoryFilters;
  onChange: (filters: HistoryFilters) => void;
}) {
  const instruments = [...new Set([
    ...records.map((row) => instrumentName(row, catalog)),
    ...(filters.instrument ? [filters.instrument] : []),
  ])].sort();
  const series = buildSeries(visible, catalog);
  const plotted = new Set(series.flatMap((item) => item.points.map((point) => point.id)));
  const grouped = new Map<string, Series[]>();
  for (const item of series) {
    const items = grouped.get(item.identity) ?? [];
    items.push(item);
    grouped.set(item.identity, items);
  }
  const chart = ({ title, maximum, points }: Series) => (
    <figure key={title} className="min-w-0 rounded-lg bg-[var(--cqf-surface-subtle)] p-3">
      <figcaption className="mb-2 font-semibold">
        {title} <span className="text-xs font-normal"> (0 to {maximum})</span>
      </figcaption>
      <ol className="max-h-72 space-y-2 overflow-y-auto text-xs tabular-nums">
        {points.map(({ day, id, value }) => (
          <li key={id} className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
            <span>{day} · #{id}</span>
            <span aria-hidden="true" className="h-2 rounded bg-[var(--cqf-border)]">
              <span className="block h-full rounded bg-[var(--cqf-accent)]"
                style={{ width: `${100 * value / maximum}%` }} />
            </span>
            <strong className="min-w-8 text-right">{value}</strong>
          </li>
        ))}
      </ol>
    </figure>
  );


  return (
    <section aria-label="Score trends" className="space-y-3 text-sm">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>Instrument
          <select className={control} value={filters.instrument}
            onChange={(event) => onChange({ ...filters, instrument: event.target.value })}>
            <option value="">All instruments</option>
            {instruments.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
        {(["from", "through"] as const).map((field) => (
          <label key={field}>Assessed {field}
            <input type="date" className={control} value={filters[field]}
              onChange={(event) => onChange({ ...filters, [field]: event.target.value })} />
          </label>
        ))}
        <Button onClick={() => onChange({ instrument: "", from: "", through: "" })}>
          Reset filters
        </Button>
      </div>
      {filters.through && filters.from > filters.through && (
        <Notice tone="warning">The start date must be on or before the end date.</Notice>
      )}
      {visible.length > plotted.size && (
        <Notice>
          {visible.length - plotted.size} of {visible.length} records have no chartable numeric result.
          Review the original results below.
        </Notice>
      )}
      <div className="grid gap-3 xl:grid-cols-2">
        {[...grouped.entries()].map(([identity, items]) => {
          const total = items.find(item => !item.component);
          const components = items.filter(item => item.component);
          if (!total || !components.length) {
            return <div key={identity} className="min-w-0 space-y-2">{items.map(chart)}</div>;
          }
          return <details key={identity} className="min-w-0 rounded-lg border border-[var(--cqf-border)]">
            <summary className="cursor-pointer p-1" aria-label={`Show ${total.title} component trends`}>
              {chart(total)}
              <span className="px-3 text-xs text-[color:var(--cqf-text-secondary)]">
                {components.length} component charts
              </span>
            </summary>
            <div className="space-y-2 p-2">{components.map(chart)}</div>
          </details>;
        })}
      </div>
    </section>
  );
});
