import type { DenialInsightsResponse } from "../../api/denialInsights";

export type PatternSort = "default" | "sample" | "denial" | "adverse";

export function getPatternRows(result: DenialInsightsResponse, search: string, sort: PatternSort, flaggedOnly: boolean) {
  const key = (values: Record<string, string>) => JSON.stringify(result.dimensions.map((dimension) => values[dimension] ?? null));
  const evaluations = new Map(result.evaluations.map((evaluation) => [key(evaluation.dimensions), evaluation]));
  const query = search.trim().toLocaleLowerCase();
  const rows = result.groups.map((group) => ({ key: key(group.dimensions), group, evaluation: evaluations.get(key(group.dimensions)) }))
    .filter(({ group, evaluation }) => (!flaggedOnly || evaluation?.triggered === true) &&
      (!query || result.dimensions.some((dimension) => (group.dimensions[dimension] ?? "Unknown").toLocaleLowerCase().includes(query))));
  const score = (row: (typeof rows)[number]) => sort === "sample" ? row.group.decision_count : sort === "denial" ? row.group.observed_denial_rate ?? -1 : row.group.observed_adverse_rate ?? -1;
  if (sort !== "default") rows.sort((a, b) => score(b) - score(a) || a.key.localeCompare(b.key));
  return rows;
}
