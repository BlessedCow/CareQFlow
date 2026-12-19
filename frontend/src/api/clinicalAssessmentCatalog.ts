import { API_BASE_URL, authenticatedFetch } from "./client";

export interface ClinicalAssessmentScoreBand {
  max_score: number;
  label: string;
}

export interface ClinicalAssessmentComponentDefinition {
  component_key: string;
  label: string;
  min_score: number | null;
  max_score: number | null;
  whole_number: boolean;
  score_step: number | null;
  allowed_scores?: number[];
  coded_values: string[];
  required: boolean;
  score_bands: ClinicalAssessmentScoreBand[];
}

export interface ClinicalAssessmentResultFormat {
  scoring_method: string;
  label: string;
  components: ClinicalAssessmentComponentDefinition[];
}

export interface ClinicalAssessmentInstrument {
  instrument: string;
  category: string;
  min_score: number | null;
  max_score: number | null;
  whole_number: boolean;
  version_required: boolean;
  version_options: string[];
  aliases: string[];
  score_guidance?: string | null;
  score_bands: ClinicalAssessmentScoreBand[];
  result_formats: ClinicalAssessmentResultFormat[];
  optional_components?: ClinicalAssessmentComponentDefinition[];
}

function validBands(bands: ClinicalAssessmentScoreBand[]): boolean {
  return (
    Array.isArray(bands) &&
    bands.every(
      (band) =>
        band &&
        Number.isFinite(band.max_score) &&
        typeof band.label === "string"
    )
  );
}

function validComponent(component: ClinicalAssessmentComponentDefinition): boolean {
  return (
    !!component &&
    typeof component.component_key === "string" &&
    typeof component.label === "string" &&
    typeof component.required === "boolean" &&
    Array.isArray(component.coded_values) &&
    validBands(component.score_bands) &&
    (component.allowed_scores === undefined ||
      (Array.isArray(component.allowed_scores) &&
        component.allowed_scores.length <= 64 &&
        component.allowed_scores.every((score) =>
          Number.isInteger(score) &&
          component.min_score !== null &&
          component.max_score !== null &&
          score >= component.min_score &&
          score <= component.max_score
        )))
  );
}

export async function fetchClinicalAssessmentCatalog(
  signal?: AbortSignal
): Promise<ClinicalAssessmentInstrument[]> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/auths/clinical-assessments/instruments`,
    { signal }
  );

  if (!response.ok) {
    throw new Error("Unable to load clinical assessment instruments.");
  }

  const data = (await response.json()) as {
    instruments: ClinicalAssessmentInstrument[];
  };

  if (
    !Array.isArray(data?.instruments) ||
    data.instruments.some(
      (instrument) =>
        !instrument ||
        typeof instrument.instrument !== "string" ||
        typeof instrument.category !== "string" ||
        typeof instrument.whole_number !== "boolean" ||
        typeof instrument.version_required !== "boolean" ||
        !Array.isArray(instrument.version_options) ||
        instrument.version_options.some(
          (version) => typeof version !== "string" || !version.trim()
        ) ||
        !Array.isArray(instrument.aliases) ||
        instrument.aliases.some(
          (alias) => typeof alias !== "string" || !alias.trim()
        ) ||
        (instrument.score_guidance != null &&
          typeof instrument.score_guidance !== "string") ||
        !Array.isArray(instrument.result_formats) ||
        instrument.result_formats.some(
          (format) =>
            !format ||
            typeof format.scoring_method !== "string" ||
            typeof format.label !== "string" ||
            !Array.isArray(format.components) ||
            format.components.some((component) => !validComponent(component))
        ) ||
        (instrument.optional_components !== undefined &&
          (!Array.isArray(instrument.optional_components) ||
            instrument.optional_components.length > 64 ||
            instrument.optional_components.some((component) =>
              !validComponent(component) ||
              component.required ||
              component.coded_values.length !== 0
            ) ||
            new Set(instrument.optional_components.map((component) => component.component_key))
              .size !== instrument.optional_components.length))
    )
  ) {
    throw new Error("Invalid clinical assessment instrument catalog.");
  }

  return data.instruments;
}
