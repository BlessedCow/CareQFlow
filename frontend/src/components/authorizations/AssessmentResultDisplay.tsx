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
          <span className="tabular-nums font-semibold">{assessment.score}</span>

          {overallBand && <div className={secondaryClass}>{overallBand}</div>}

          {scoreGuidance && (
            <details className={`mt-1 ${secondaryClass}`}>
              <summary className="cursor-pointer">Scoring guidance</summary>
              <p className="mt-1 max-w-64 whitespace-normal">{scoreGuidance}</p>
            </details>
          )}
        </div>
      )}

      {results.length > 0 && (
        assessment.score !== null ? (
          <details className={secondaryClass}>
            <summary className="cursor-pointer">Show details</summary>
            <div className="mt-1">{resultDetails}</div>
          </details>
        ) : resultDetails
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
