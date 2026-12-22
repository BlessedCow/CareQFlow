import { API_BASE_URL, authenticatedFetch } from "./client";

export interface ClinicalAssessmentResult {
  component_key: string;
  numeric_value: number | null;
  coded_value: string | null;
}

export interface ClinicalAssessmentRecord {
  quality_issues?: string[];
  id: number;
  auth_id: number;
  auth_event_id: number | null;
  instrument: string;
  score: number | null;
  assessed_at: string;
  loc: string | null;
  source: string;
  instrument_version?: string | null;
  scoring_method?: string | null;
  results?: ClinicalAssessmentResult[];
  created_at: string;
  updated_at: string;
}

interface ClinicalAssessmentListResponse {
  assessments: ClinicalAssessmentRecord[];
}

export async function fetchClinicalAssessments(
  authId: string,
  signal?: AbortSignal
): Promise<ClinicalAssessmentRecord[]> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/auths/${encodeURIComponent(
      authId
    )}/clinical-assessments`,
    { signal }
  );

  if (!response.ok) {
    throw new Error("Unable to load clinical assessments.");
  }

  const data = (await response.json()) as ClinicalAssessmentListResponse;

  if (
    !Array.isArray(data?.assessments) ||
    data.assessments.some(
      (assessment) => !assessment || String(assessment.auth_id) !== authId
    )
  ) {
    throw new Error("Invalid clinical assessment response.");
  }

  return data.assessments;
}

export interface ClinicalAssessmentPayload {
  instrument: string;
  score: number | null;
  assessed_at: string;
  auth_event_id: number | null;
  loc: string | null;
  source: string;
  instrument_version?: string | null;
  scoring_method?: string | null;
  results?: ClinicalAssessmentResult[];
}

export class ClinicalAssessmentMutationError extends Error {
  constructor(public readonly status: number) {
    super("Clinical assessment request was rejected.");
  }
}

function assessmentUrl(authId: string, assessmentId?: number) {
  const base = `${API_BASE_URL}/api/auths/${encodeURIComponent(
    authId
  )}/clinical-assessments`;
  return assessmentId === undefined ? base : `${base}/${assessmentId}`;
}

async function requireMutationSuccess(response: Response) {
  if (!response.ok) {
    if ([400, 401, 403, 404, 409, 413, 415, 422].includes(response.status)) {
      throw new ClinicalAssessmentMutationError(response.status);
    }
    throw new Error("Unable to confirm clinical assessment operation.");
  }
}

async function writeAssessment(
  authId: string,
  method: "POST" | "PATCH",
  payload: ClinicalAssessmentPayload,
  assessmentId?: number
): Promise<ClinicalAssessmentRecord> {
  const response = await authenticatedFetch(
    assessmentUrl(authId, assessmentId),
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return readAssessmentMutation(response, authId, assessmentId);
}

async function readAssessmentMutation(
  response: Response,
  authId: string,
  assessmentId?: number
): Promise<ClinicalAssessmentRecord> {
  await requireMutationSuccess(response);
  const record = (await response.json()) as ClinicalAssessmentRecord;
  if (
    !record ||
    String(record.auth_id) !== authId ||
    !Number.isSafeInteger(record.id) ||
    record.id <= 0 ||
    (assessmentId !== undefined && record.id !== assessmentId)
  ) {
    throw new Error("Invalid clinical assessment response.");
  }
  return record;
}

export function createClinicalAssessment(
  authId: string,
  payload: ClinicalAssessmentPayload
) {
  return writeAssessment(authId, "POST", payload);
}

function encodeAssessmentPdf(file: File, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => reader.abort();
    const cleanup = () => signal?.removeEventListener("abort", abort);

    reader.onload = () => {
      cleanup();
      const result = reader.result;
      if (typeof result !== "string" || !result.includes(",")) {
        reject(new Error("Unable to read assessment PDF."));
        return;
      }
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => {
      cleanup();
      reject(new Error("Unable to read assessment PDF."));
    };
    reader.onabort = () => {
      cleanup();
      reject(new DOMException("Assessment upload cancelled.", "AbortError"));
    };

    signal?.addEventListener("abort", abort, { once: true });
    reader.readAsDataURL(file);
  });
}

export async function createClinicalAssessmentWithDocument(
  authId: string,
  payload: ClinicalAssessmentPayload,
  file: File,
  signal?: AbortSignal
): Promise<ClinicalAssessmentRecord> {
  if (
    !file.name.toLowerCase().endsWith(".pdf") ||
    (file.type !== "" && file.type !== "application/pdf") ||
    file.size === 0 ||
    file.size > 10 * 1024 * 1024
  ) {
    throw new ClinicalAssessmentMutationError(422);
  }

  const pdfBase64 = await encodeAssessmentPdf(file, signal);
  signal?.throwIfAborted();

  const response = await authenticatedFetch(
    `${assessmentUrl(authId)}/with-document`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assessment: payload,
        filename: file.name.slice(0, 160),
        pdf_base64: pdfBase64,
      }),
      cache: "no-store",
      redirect: "error",
      signal,
    }
  );

  return readAssessmentMutation(response, authId);
}

export function updateClinicalAssessment(
  authId: string,
  assessmentId: number,
  payload: ClinicalAssessmentPayload
) {
  return writeAssessment(authId, "PATCH", payload, assessmentId);
}

export async function deleteClinicalAssessment(
  authId: string,
  assessmentId: number,
  deleteDocuments = false
): Promise<void> {
  const url = assessmentUrl(authId, assessmentId);
  const response = await authenticatedFetch(
    deleteDocuments ? `${url}?delete_documents=true` : url,
    {
      method: "DELETE",
    }
  );
  await requireMutationSuccess(response);
  const result = await response.json();
  if (result?.deleted !== true || result.id !== assessmentId) {
    throw new Error("Invalid clinical assessment deletion response.");
  }
}
