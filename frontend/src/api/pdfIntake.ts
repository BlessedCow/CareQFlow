import { API_BASE_URL, authenticatedFetch } from "./client";
import { parsePdfOcrStatus, parsePdfPages, vobConflictLabels, type PdfOcrStatus } from "./pdfOcr";

export type PdfCandidateSource = "form_field" | "embedded_text" | "ocr" | "visual_mark";
export type PdfCandidateConfidence = "high" | "medium" | "low";

export interface PdfIntakeCandidate {
  value: string;
  source: PdfCandidateSource;
  confidence: PdfCandidateConfidence;
  needs_review: boolean;
  ocr_pages?: number[];
}

export interface PdfIntakePreview {
  template_id: string | null;
  template_matched: boolean;
  facility: PdfIntakeCandidate | null;
  client_name: PdfIntakeCandidate | null;
  admit_date_range: PdfIntakeCandidate | null;
  date_of_birth: PdfIntakeCandidate | null;
  insurance: PdfIntakeCandidate | null;
  insurance_phone: PdfIntakeCandidate | null;
  authorization_phone: PdfIntakeCandidate | null;
  medical_member_id: PdfIntakeCandidate | null;
  medical_group_number: PdfIntakeCandidate | null;
  behavioral_health_member_id: PdfIntakeCandidate | null;
  behavioral_health_group_number: PdfIntakeCandidate | null;
  has_usable_text: boolean;
  ocr_status?: PdfOcrStatus;
  conflicts?: (keyof typeof vobConflictLabels)[];
}

const MAX_PREVIEW_RESPONSE_BYTES = 1024 * 1024;
const MAX_CANDIDATE_CHARACTERS = 4096;
const INVALID_PREVIEW = "Invalid PDF preview response.";

const candidateFields = [
  "facility", "client_name", "admit_date_range", "date_of_birth",
  "insurance", "insurance_phone", "authorization_phone", "medical_member_id",
  "medical_group_number", "behavioral_health_member_id",
  "behavioral_health_group_number",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parsePdfCandidate(value: unknown): PdfIntakeCandidate | null {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    typeof value.value !== "string" ||
    !value.value.trim() ||
    Array.from(value.value).length > MAX_CANDIDATE_CHARACTERS ||
    (value.source !== "form_field" && value.source !== "embedded_text" &&
      value.source !== "ocr" && value.source !== "visual_mark") ||
    (value.confidence !== "high" && value.confidence !== "medium" &&
      value.confidence !== "low") ||
    typeof value.needs_review !== "boolean" ||
    ((value.source === "ocr" || value.source === "visual_mark") &&
      (!value.needs_review || value.confidence !== "low"))
  ) {
    throw new Error(INVALID_PREVIEW);
  }
  const ocrPages = parsePdfPages(value.ocr_pages);
  return {
    value: value.value,
    source: value.source,
    confidence: value.confidence,
    needs_review: value.needs_review,
    ...(ocrPages !== undefined ? { ocr_pages: ocrPages } : {}),
  };
}

function parsePreview(value: unknown): PdfIntakePreview {
  if (
    !isRecord(value) ||
    typeof value.template_matched !== "boolean" ||
    typeof value.has_usable_text !== "boolean" ||
    (value.template_matched
      ? value.template_id !== "standard_vob_v1"
      : value.template_id !== null)
  ) {
    throw new Error(INVALID_PREVIEW);
  }
  const conflicts = value.conflicts;
  if (conflicts !== undefined && (
    !Array.isArray(conflicts) || conflicts.length > Object.keys(vobConflictLabels).length ||
    new Set(conflicts).size !== conflicts.length || conflicts.some((key) =>
      typeof key !== "string" || !Object.prototype.hasOwnProperty.call(vobConflictLabels, key)
    )
  )) throw new Error(INVALID_PREVIEW);
  const ocrStatus = parsePdfOcrStatus(value.ocr_status);
  const candidates = Object.fromEntries(
    candidateFields.map((field) => [field, parsePdfCandidate(value[field])])
  ) as Record<(typeof candidateFields)[number], PdfIntakeCandidate | null>;
  if (
    Object.values(candidates).some((candidate) => candidate?.source === "visual_mark") ||
    (!value.template_matched && Object.values(candidates).some((candidate) => candidate !== null))
  ) {
    throw new Error(INVALID_PREVIEW);
  }
  return {
    template_id: value.template_matched ? "standard_vob_v1" : null,
    template_matched: value.template_matched,
    has_usable_text: value.has_usable_text,
    ...(ocrStatus !== undefined ? { ocr_status: ocrStatus } : {}),
    ...(conflicts !== undefined ? { conflicts: conflicts as (keyof typeof vobConflictLabels)[] } : {}),
    ...candidates,
  };
}

async function readPreview<T>(
  response: Response,
  parse: (value: unknown) => T,
  signal?: AbortSignal
): Promise<T> {
  if (
    response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
    !response.body ||
    Number(response.headers.get("Content-Length")) > MAX_PREVIEW_RESPONSE_BYTES ||
    signal?.aborted
  ) {
    void response.body?.cancel().catch(() => undefined);
    signal?.throwIfAborted();
    throw new Error(INVALID_PREVIEW);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PREVIEW_RESPONSE_BYTES) throw new Error(INVALID_PREVIEW);
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return parse(JSON.parse(text) as unknown);
  } catch {
    cancel();
    signal?.throwIfAborted();
    throw new Error(INVALID_PREVIEW);
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export class PdfIntakeAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfIntakeAccessError";
  }
}

function getErrorMessage(status: number): string {
  switch (status) {
    case 401: return "Your session is no longer valid. Sign in again before importing a PDF.";
    case 403: return "PDF intake is not permitted for this session.";
    case 408: return "The PDF upload timed out.";
    case 413: return "The uploaded PDF exceeds the allowed file size.";
    case 415: return "The request must contain a PDF.";
    case 422: return "The PDF could not be processed. Check that it is readable, unencrypted and within extraction limits.";
    case 428: return "Governance attestation is required before importing a PDF.";
    case 503: return "PDF preview capacity is temporarily unavailable.";
    default: return "The PDF could not be processed.";
  }
}

export async function requestPdfPreview<T>(
  file: File,
  endpoint: "preview" | "assessment-preview",
  parse: (value: unknown) => T,
  signal?: AbortSignal
): Promise<T> {
  signal?.throwIfAborted();
  let response: Response;
  try {
    response = await authenticatedFetch(
      `${API_BASE_URL}/api/pdf-intake/${endpoint}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: file,
        cache: "no-store",
        redirect: "error",
        signal,
      }
    );
  } catch {
    signal?.throwIfAborted();
    throw new Error("Unable to contact the PDF intake service.");
  }
  if (!response.ok || signal?.aborted) {
    void response.body?.cancel().catch(() => undefined);
    signal?.throwIfAborted();
    const message = getErrorMessage(response.status);
    if ([401, 403, 428].includes(response.status)) {
      throw new PdfIntakeAccessError(message);
    }
    throw new Error(message);
  }
  return readPreview(response, parse, signal);
}


export function previewPdfIntake(
  file: File,
  signal?: AbortSignal
): Promise<PdfIntakePreview> {
  return requestPdfPreview(file, "preview", parsePreview, signal);
}
