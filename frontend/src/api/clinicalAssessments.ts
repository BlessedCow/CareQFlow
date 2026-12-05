import { API_BASE_URL, authenticatedFetch } from "./client";

export interface ClinicalAssessmentRecord {
  id: number;
  auth_id: number;
  auth_event_id: number | null;
  instrument: string;
  score: number;
  assessed_at: string;
  loc: string | null;
  source: string;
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
  score: number;
  assessed_at: string;
  auth_event_id: number | null;
  loc: string | null;
  source: string;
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
    if ([400, 401, 403, 404, 409, 422].includes(response.status)) {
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

export function updateClinicalAssessment(
  authId: string,
  assessmentId: number,
  payload: ClinicalAssessmentPayload
) {
  return writeAssessment(authId, "PATCH", payload, assessmentId);
}

export async function deleteClinicalAssessment(
  authId: string,
  assessmentId: number
): Promise<void> {
  const response = await authenticatedFetch(
    assessmentUrl(authId, assessmentId),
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
