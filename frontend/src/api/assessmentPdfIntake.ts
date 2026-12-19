import {
  parsePdfCandidate,
  requestPdfPreview,
  type PdfIntakeCandidate,
} from "./pdfIntake";

export interface AssessmentPdfPreviewResult {
  component_key: string;
  candidate: PdfIntakeCandidate;
}

export interface AssessmentPdfPreview {
  instrument: PdfIntakeCandidate | null;
  score: PdfIntakeCandidate | null;
  assessed_at: PdfIntakeCandidate | null;
  instrument_version: PdfIntakeCandidate | null;
  scoring_method: PdfIntakeCandidate | null;
  results: AssessmentPdfPreviewResult[];
  has_usable_text: boolean;
  ambiguous: boolean;
}

const INVALID_PREVIEW = "Invalid PDF preview response.";

const candidateFields = [
  "instrument", "score", "assessed_at", "instrument_version", "scoring_method",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAssessmentCandidate(value: unknown): PdfIntakeCandidate | null {
  const candidate = parsePdfCandidate(value);
  if (candidate && (!candidate.needs_review || candidate.value.length > 128)) {
    throw new Error(INVALID_PREVIEW);
  }
  return candidate;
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

  const candidates = Object.fromEntries(
    candidateFields.map((field) => [field, parseAssessmentCandidate(value[field])])
  ) as Record<(typeof candidateFields)[number], PdfIntakeCandidate | null>;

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
    (Object.values(candidates).some((candidate) => candidate !== null) || results.length > 0)
  ) {
    throw new Error(INVALID_PREVIEW);
  }

  return {
    ...candidates,
    results,
    has_usable_text: value.has_usable_text,
    ambiguous: value.ambiguous,
  };
}

export function previewAssessmentPdf(
  file: File,
  signal?: AbortSignal
): Promise<AssessmentPdfPreview> {
  return requestPdfPreview(file, "assessment-preview", parsePreview, signal);
}
