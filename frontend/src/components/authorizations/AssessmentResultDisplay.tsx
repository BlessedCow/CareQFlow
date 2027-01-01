import type { ClinicalAssessmentInstrument } from "../../api/clinicalAssessmentCatalog";
import type { ClinicalAssessmentRecord } from "../../api/clinicalAssessments";
import {
  assessmentReferenceBand,
  findAssessmentInstrument,
  formatAssessmentCode,
  isSupportedAssessmentRecord,
} from "./assessmentPresentation";

interface AssessmentResultDisplayProps {
  assessment: ClinicalAssessmentRecord;
  catalog: ClinicalAssessmentInstrument[];
}

const secondaryClass =
  "text-xs font-normal text-[color:var(--cqf-text-secondary)]";

export function AssessmentResultDisplay({
  assessment,
  catalog,
}: AssessmentResultDisplayProps) {
  const definition = findAssessmentInstrument(catalog, assessment.instrument);

  const format = definition?.result_formats.find(
    (candidate) => candidate.scoring_method === assessment.scoring_method
  );

  const supported = isSupportedAssessmentRecord(assessment, definition);

  const results = assessment.results ?? [];

  const overallBand =
    supported && assessment.score !== null
      ? assessmentReferenceBand(assessment.score, definition)
      : null;

  const scoreGuidance =
    supported && assessment.score !== null ? definition?.score_guidance : null;

  const resultDetails = (
    <dl className="space-y-1">
      {results.map((result) => {
        const component = (format?.components ?? definition?.optional_components ?? []).find(
          (candidate) => candidate.component_key === result.component_key
        );

        const band = supported
          ? assessmentReferenceBand(result.numeric_value, component)
          : null;

        return (
          <div key={result.component_key}>
            <dt className={secondaryClass}>
              {component?.label ??
                formatAssessmentCode(result.component_key)}
            </dt>

            <dd className="tabular-nums font-semibold">
              {result.numeric_value ??
                formatAssessmentCode(result.coded_value ?? "")}
            </dd>

            {band && <dd className={secondaryClass}>{band}</dd>}
          </div>
        );
      })}
    </dl>
  );

  return (
    <div className="min-w-32 space-y-2">
      {assessment.score !== null && (
        <div>
          {results.length ? (
            <details>
              <summary className="cursor-pointer tabular-nums font-semibold" aria-label={`Score ${assessment.score}: component scores`}>
                {assessment.score}
              </summary>
              <div className="mt-2">{resultDetails}</div>
            </details>
          ) : <span className="tabular-nums font-semibold">{assessment.score}</span>}

          {overallBand && <div className={secondaryClass}>{overallBand}</div>}

          {scoreGuidance && (
            <details className={`mt-1 ${secondaryClass}`}>
              <summary className="cursor-pointer">Scoring guidance</summary>
              <p className="mt-1 max-w-64 whitespace-normal">{scoreGuidance}</p>
            </details>
          )}
        </div>
      )}

      {results.length > 0 && assessment.score === null && resultDetails}

      {assessment.original_score && (
        <div className={secondaryClass}>
          <div>Original extraction: {assessment.original_score.instrument} {assessment.original_score.score} · PDF #{assessment.original_score.document_id}</div>
          {(assessment.score !== assessment.original_score.score || assessment.instrument !== assessment.original_score.instrument) &&
            <div className="font-medium text-[color:var(--cqf-warning)]">Differs from original extracted score</div>}
          {assessment.documents && !assessment.documents.some(document => document.id === assessment.original_score?.document_id) &&
            <div>Original PDF removed</div>}
        </div>
      )}

      {assessment.score === null && results.length === 0 && (
        <span className={secondaryClass}>Not recorded</span>
      )}

      {assessment.instrument_version && (
        <div className={secondaryClass}>
          Version: {assessment.instrument_version}
        </div>
      )}

      {assessment.scoring_method && (
        <div className={secondaryClass}>
          {format?.label ?? formatAssessmentCode(assessment.scoring_method)}
        </div>
      )}
    </div>
  );
}
