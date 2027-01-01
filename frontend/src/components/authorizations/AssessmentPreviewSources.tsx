import type {
  AssessmentCandidate,
  AssessmentPdfPreview,
} from "../../api/assessmentPdfIntake";

function describeSource(candidate: AssessmentCandidate) {
  if (candidate.catalog_default) return "Instrument catalog default";
  const sources = [];
  if (candidate.form_pages?.length)
    sources.push("Form field · p. " + candidate.form_pages.join(", "));
  if (candidate.text_pages?.length)
    sources.push("PDF text · p. " + candidate.text_pages.join(", "));
  if (candidate.ocr_pages?.length)
    sources.push("Local OCR · p. " + candidate.ocr_pages.join(", "));
  if (candidate.mark_pages?.length)
    sources.push("Visual marks · p. " + candidate.mark_pages.join(", "));
  const source =
    sources.join(" / ") ||
    (candidate.source === "form_field"
      ? "Form field"
      : candidate.source === "ocr"
      ? "Local OCR"
      : "PDF text");
  return candidate.calculated_from_responses
    ? "Calculated from responses · " + source
    : source;
}

export function AssessmentPreviewSources({
  preview,
}: {
  preview: AssessmentPdfPreview;
}) {
  const rows: [string, AssessmentCandidate | null, boolean?][] = [
    ["Instrument", preview.instrument],
    ["Version", preview.instrument_version],
    ["Scoring method", preview.scoring_method],
    ["Assessment date and time", preview.assessed_at],
    ["Score", preview.score, true],
    ["Reported score", preview.reported_score ?? null, true],
    [
      "Calculated score",
      preview.score?.calculated_from_responses
        ? null
        : preview.calculated_score ?? null,
      true,
    ],
  ];
  for (const result of preview.results) {
    rows.push([result.component_key.replace(/_/g, " "), result.candidate, true]);
  }
  return (
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-left text-xs">
        <caption className="pb-2 text-left font-semibold">
          Original suggestions before edits
        </caption>
        <thead className="bg-[var(--cqf-surface-subtle)]">
          <tr>
            <th scope="col" className="p-2">
              Field
            </th>
            <th scope="col" className="p-2">
              Suggested value
            </th>
            <th scope="col" className="p-2">
              Source
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(
            ([label, candidate, numeric]) =>
              candidate && (
                <tr key={label} className="border-t border-[var(--cqf-border)]">
                  <th scope="row" className="p-2 font-medium">
                    {label}
                  </th>
                  <td className="p-2 break-words">{numeric && /^-?\d+\.0+$/.test(candidate.value) ? String(Number(candidate.value)) : candidate.value}</td>
                  <td className="p-2">{describeSource(candidate)}</td>
                </tr>
              )
          )}
        </tbody>
      </table>
    </div>
  );
}
