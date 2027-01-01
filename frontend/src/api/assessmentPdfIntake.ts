import {
  parsePdfCandidate,
  requestPdfPreview,
  type PdfIntakeCandidate,
} from "./pdfIntake";
import { parsePdfOcrStatus, parsePdfPages, type PdfOcrStatus } from "./pdfOcr";

export const conflictLabels = {
  instrument: "instrument",
  date: "assessment date",
  time: "assessment time",
  version: "instrument version",
  method: "scoring method",
  score: "score",
  component: "component result",
  total_mismatch: "component scores inconsistent with the total",
};

export interface AssessmentCandidate extends PdfIntakeCandidate {
  form_pages?: number[];
  text_pages?: number[];
  catalog_default?: boolean;
  calculated_from_responses?: boolean;
  mark_pages?: number[];
}

export interface AssessmentPdfPreviewResult {
  component_key: string;
  candidate: AssessmentCandidate;
}

export type ResponseStatus = "not_detected" | "incomplete" | "ambiguous" | "calculated" | "mismatch";

export interface AssessmentPdfPreview {
  instrument: AssessmentCandidate | null;
  score: AssessmentCandidate | null;
  assessed_at: AssessmentCandidate | null;
  instrument_version: AssessmentCandidate | null;
  scoring_method: AssessmentCandidate | null;
  results: AssessmentPdfPreviewResult[];
  has_usable_text: boolean;
  ocr_status?: PdfOcrStatus;
  ambiguous: boolean;
  response_status?: ResponseStatus;
  response_count?: number;
  calculated_score?: AssessmentCandidate | null;
  reported_score?: AssessmentCandidate | null;
  conflicts?: (keyof typeof conflictLabels)[];
  score_proof?: string;
}

const INVALID_PREVIEW = "Invalid PDF preview response.";

const candidateFields = [
  "instrument", "score", "assessed_at", "instrument_version", "scoring_method",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAssessmentCandidate(value: unknown): AssessmentCandidate | null {
  const candidate = parsePdfCandidate(value);
  if (candidate && (!candidate.needs_review || candidate.value.length > 128)) {
    throw new Error(INVALID_PREVIEW);
  }
  if (!candidate || !isRecord(value)) return candidate;
  const form = parsePdfPages(value.form_pages);
  const text = parsePdfPages(value.text_pages);
  const marks = parsePdfPages(value.mark_pages);
  if (value.catalog_default !== undefined && typeof value.catalog_default !== "boolean") {
    throw new Error(INVALID_PREVIEW);
  }
  if (value.catalog_default && (form?.length || text?.length || candidate.ocr_pages?.length || marks?.length)) {
    throw new Error(INVALID_PREVIEW);
  }
  if (
    (value.calculated_from_responses !== undefined && typeof value.calculated_from_responses !== "boolean") ||
    (value.calculated_from_responses && (candidate.confidence !== "low" || value.catalog_default)) ||
    (candidate.source === "visual_mark" && (!value.calculated_from_responses || !marks?.length)) ||
    (marks?.length && candidate.source !== "visual_mark")
  ) throw new Error(INVALID_PREVIEW);
  return {
    ...candidate, form_pages: form, text_pages: text, catalog_default: value.catalog_default,
    ...(marks !== undefined ? { mark_pages: marks } : {}),
    ...(value.calculated_from_responses !== undefined
      ? { calculated_from_responses: value.calculated_from_responses } : {}),
  };
}

function parsePreview(value: unknown): AssessmentPdfPreview {
  if (
    !isRecord(value) ||
    typeof value.has_usable_text !== "boolean" ||
    typeof value.ambiguous !== "boolean" ||
    !Array.isArray(value.results) ||
    value.results.length > 64
  ) {
    throw new Error(INVALID_PREVIEW);
  }

  const conflicts = value.conflicts;
  const ocrStatus = parsePdfOcrStatus(value.ocr_status);
  if (conflicts !== undefined && (
    !Array.isArray(conflicts) || conflicts.length > Object.keys(conflictLabels).length ||
    Boolean(conflicts.length) !== value.ambiguous ||
    conflicts.some((key) => typeof key !== "string" || !Object.prototype.hasOwnProperty.call(conflictLabels, key))
  )) throw new Error(INVALID_PREVIEW);

  const candidates = Object.fromEntries(
    candidateFields.map((field) => [field, parseAssessmentCandidate(value[field])])
  ) as Record<(typeof candidateFields)[number], AssessmentCandidate | null>;

  const responseStatus = value.response_status;
  if (responseStatus !== undefined && responseStatus !== "not_detected" &&
      responseStatus !== "incomplete" && responseStatus !== "ambiguous" &&
      responseStatus !== "calculated" && responseStatus !== "mismatch") {
    throw new Error(INVALID_PREVIEW);
  }
  const count = value.response_count;
  if (count !== undefined && (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 64)) {
    throw new Error(INVALID_PREVIEW);
  }
  const calculated = value.calculated_score === undefined ? undefined : parseAssessmentCandidate(value.calculated_score);
  const reported = value.reported_score === undefined ? undefined : parseAssessmentCandidate(value.reported_score);
  if (
    (calculated && (!calculated.calculated_from_responses ||
      !Number.isFinite(Number(calculated.value)) || typeof count !== "number" || count < 1)) ||
    (candidates.score?.calculated_from_responses && !calculated) ||
    (reported && (reported.calculated_from_responses || !Number.isFinite(Number(reported.value)))) ||
    ((responseStatus === "calculated" || responseStatus === "mismatch") !== Boolean(calculated)) ||
    (responseStatus === "mismatch") !== Boolean(reported) ||
    (responseStatus === "mismatch" && candidates.score !== null) ||
    (calculated && candidates.score && Number(calculated.value) !== Number(candidates.score.value)) ||
    (reported && calculated && Number(reported.value) === Number(calculated.value))
  ) throw new Error(INVALID_PREVIEW);

  const keys = new Set<string>();
  const results = value.results.map((result: unknown) => {
    if (
      !isRecord(result) ||
      typeof result.component_key !== "string" ||
      !/^[a-z0-9_]{1,64}$/.test(result.component_key) ||
      keys.has(result.component_key)
    ) {
      throw new Error(INVALID_PREVIEW);
    }
    const candidate = parseAssessmentCandidate(result.candidate);
    if (!candidate) throw new Error(INVALID_PREVIEW);
    keys.add(result.component_key);
    return { component_key: result.component_key, candidate };
  });

  if (
    (value.ambiguous || !candidates.instrument) &&
    (Object.values(candidates).some((candidate) => candidate !== null) || results.length > 0 || calculated || reported)
  ) {
    throw new Error(INVALID_PREVIEW);
  }

  if (value.score_proof != null && (typeof value.score_proof !== "string" ||
    value.score_proof.length > 2048 || !candidates.score || !candidates.instrument)) throw new Error(INVALID_PREVIEW);

  return {
    ...candidates,
    ...(typeof value.score_proof === "string" ? { score_proof: value.score_proof } : {}),
    results,
    conflicts,
    has_usable_text: value.has_usable_text,
    ...(ocrStatus !== undefined ? { ocr_status: ocrStatus } : {}),
    ambiguous: value.ambiguous,
    ...(responseStatus !== undefined ? { response_status: responseStatus } : {}),
    ...(count !== undefined ? { response_count: count } : {}),
    ...(calculated !== undefined ? { calculated_score: calculated } : {}),
    ...(reported !== undefined ? { reported_score: reported } : {}),
  };
}

export function previewAssessmentPdf(
  file: File,
  signal?: AbortSignal
): Promise<AssessmentPdfPreview> {
  return requestPdfPreview(file, "assessment-preview", parsePreview, signal);
}
