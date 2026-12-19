import type {
  ClinicalAssessmentComponentDefinition,
  ClinicalAssessmentInstrument,
  ClinicalAssessmentScoreBand,
} from "../../api/clinicalAssessmentCatalog";
import type {
  ClinicalAssessmentRecord,
  ClinicalAssessmentResult,
} from "../../api/clinicalAssessments";

interface NumericScoreDefinition {
  min_score: number | null;
  max_score: number | null;
  whole_number: boolean;
  score_step?: number | null;
  allowed_scores?: number[];
  score_bands: ClinicalAssessmentScoreBand[];
}

function normalizeInstrumentName(name: string): string {
  return name.toLowerCase().replace(/[\s-]+/g, "");
}

export function findAssessmentInstrument(
  catalog: ClinicalAssessmentInstrument[],
  name: string
): ClinicalAssessmentInstrument | undefined {
  const normalized = normalizeInstrumentName(name);

  return catalog.find((instrument) =>
    [instrument.instrument, ...instrument.aliases].some(
      (candidate) => normalizeInstrumentName(candidate) === normalized
    )
  );
}

export function isValidAssessmentScore(
  score: number,
  definition?: NumericScoreDefinition
): boolean {
  if (!Number.isFinite(score)) return false;
  if (!definition) return true;

  if (
    definition.min_score === null ||
    definition.max_score === null ||
    !Number.isFinite(definition.min_score) ||
    !Number.isFinite(definition.max_score)
  ) {
    return false;
  }

  if (
    score < definition.min_score ||
    score > definition.max_score
  ) {
    return false;
  }

  if (definition.whole_number && !Number.isInteger(score)) {
    return false;
  }

  if (
    definition.score_step != null &&
    score % definition.score_step !== 0
  ) {
    return false;
  }

  return !definition.allowed_scores?.length || definition.allowed_scores.includes(score);
}

export function assessmentReferenceBand(
  score: number | null,
  definition?: NumericScoreDefinition
): string | null {
  if (
    score === null ||
    !definition ||
    !isValidAssessmentScore(score, definition)
  ) {
    return null;
  }

  return (
    definition.score_bands.find(
      (band) => score <= band.max_score
    )?.label ?? null
  );
}

export function formatAssessmentCode(value: string): string {
  const label = value.replace(/_/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function isValidAssessmentComponent(
  result: ClinicalAssessmentResult,
  definition: ClinicalAssessmentComponentDefinition
): boolean {
  if (definition.coded_values.length > 0) {
    return (
      result.numeric_value === null &&
      result.coded_value !== null &&
      definition.coded_values.includes(result.coded_value)
    );
  }

  return (
    result.coded_value === null &&
    result.numeric_value !== null &&
    isValidAssessmentScore(result.numeric_value, definition)
  );
}

export function getOptionalComponentTotalError(
  score: number,
  results: ClinicalAssessmentResult[],
  components: ClinicalAssessmentComponentDefinition[]
): string | null {
  if (results.length === 0) return null;

  const subtotal = results.reduce((sum, result) => sum + (result.numeric_value ?? 0), 0);

  if (subtotal > score) {
    return "Recorded component scores cannot exceed the overall score.";
  }
  if (results.length === components.length && subtotal !== score) {
    return "The overall score must equal the sum of all recorded component scores.";
  }

  return null;
}

export function isSupportedAssessmentRecord(
  record: ClinicalAssessmentRecord,
  definition?: ClinicalAssessmentInstrument
): boolean {
  const results = record.results ?? [];

  if (!definition) {
    return record.score !== null && results.length === 0;
  }

  if (definition.version_required && !record.instrument_version?.trim()) {
    return false;
  }

  if (
    record.instrument_version &&
    !definition.version_options.includes(record.instrument_version)
  ) {
    return false;
  }

  if (definition.result_formats.length === 0) {
    const components = definition.optional_components ?? [];
    return (
      record.score !== null &&
      isValidAssessmentScore(record.score, definition) &&
      new Set(results.map((result) => result.component_key)).size === results.length &&
      results.every((result) => {
        const component = components.find(
          (candidate) => candidate.component_key === result.component_key
        );
        return component !== undefined && isValidAssessmentComponent(result, component);
      }) &&
      getOptionalComponentTotalError(record.score, results, components) === null
    );
  }

  if (record.score !== null) return false;

  const format = definition.result_formats.find(
    (candidate) => candidate.scoring_method === record.scoring_method
  );

  if (!format) return false;

  const keys = new Set(results.map((result) => result.component_key));

  if (keys.size !== results.length) return false;

  return (
    format.components.every(
      (component) =>
        !component.required || keys.has(component.component_key)
    ) &&
    results.every((result) => {
      const component = format.components.find(
        (candidate) => candidate.component_key === result.component_key
      );

      return (
        component !== undefined &&
        isValidAssessmentComponent(result, component)
      );
    })
  );
}
