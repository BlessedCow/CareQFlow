import { API_BASE_URL, authenticatedFetch } from "./client";

export interface AssessmentDocumentRecord {
  id: number;
  auth_id: number;
  assessment_id: number;
  document_type: "clinical_assessment";
  original_filename: string;
  content_type: string;
  file_size_bytes: number;
  created_at: string;
  updated_at: string;
}

interface AssessmentDocumentListResponse {
  documents: AssessmentDocumentRecord[];
}

function documentUrl(authId: string, assessmentId: number, suffix = "") {
  return `${API_BASE_URL}/api/auths/${encodeURIComponent(
    authId
  )}/clinical-assessments/${assessmentId}/documents${suffix}`;
}

function getErrorMessage(action: string, response: Response) {
  return `Failed to ${action}: ${response.status}`;
}

export async function fetchAssessmentDocuments(
  authId: string,
  assessmentId: number,
  signal?: AbortSignal
): Promise<AssessmentDocumentRecord[]> {
  const response = await authenticatedFetch(documentUrl(authId, assessmentId), {
    signal,
  });

  if (!response.ok) {
    throw new Error(getErrorMessage("load assessment documents", response));
  }

  const data = (await response.json()) as AssessmentDocumentListResponse;
  if (
    !Array.isArray(data?.documents) ||
    data.documents.some(
      (record) =>
        !record ||
        String(record.auth_id) !== authId ||
        record.assessment_id !== assessmentId ||
        record.document_type !== "clinical_assessment" ||
        !Number.isSafeInteger(record.id) ||
        record.id <= 0
    )
  ) {
    throw new Error("Invalid assessment document response.");
  }
  return data.documents;
}

export async function uploadAssessmentDocument(
  authId: string,
  assessmentId: number,
  file: File
): Promise<AssessmentDocumentRecord> {
  const params = new URLSearchParams({
    filename: file.name,
  });

  const response = await authenticatedFetch(
    `${documentUrl(authId, assessmentId)}?${params.toString()}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
      },
      body: file,
    }
  );

  if (!response.ok) {
    throw new Error(getErrorMessage("upload assessment document", response));
  }

  const record = (await response.json()) as AssessmentDocumentRecord;
  if (
    !record ||
    String(record.auth_id) !== authId ||
    record.assessment_id !== assessmentId ||
    record.document_type !== "clinical_assessment" ||
    !Number.isSafeInteger(record.id) ||
    record.id <= 0
  ) {
    throw new Error("Invalid assessment document response.");
  }
  return record;
}

export async function deleteAssessmentDocument(
  authId: string,
  assessmentId: number,
  documentId: number
): Promise<void> {
  const response = await authenticatedFetch(
    documentUrl(authId, assessmentId, `/${documentId}`),
    {
      method: "DELETE",
    }
  );

  if (!response.ok) {
    throw new Error(getErrorMessage("delete assessment document", response));
  }
  const result = await response.json();
  if (result?.deleted !== true || result.id !== documentId) {
    throw new Error("Invalid assessment document deletion response.");
  }
}

export async function downloadAssessmentDocument(
  authId: string,
  assessmentId: number,
  documentRecord: AssessmentDocumentRecord,
  signal?: AbortSignal
): Promise<void> {
  if (
    String(documentRecord.auth_id) !== authId ||
    documentRecord.assessment_id !== assessmentId ||
    documentRecord.document_type !== "clinical_assessment" ||
    !Number.isSafeInteger(documentRecord.id) ||
    documentRecord.id <= 0
  ) {
    throw new Error("Invalid assessment document reference.");
  }
  signal?.throwIfAborted();
  const response = await authenticatedFetch(
    documentUrl(authId, assessmentId, `/${documentRecord.id}/pdf`),
    { signal }
  );

  if (!response.ok) {
    throw new Error(getErrorMessage("download assessment document", response));
  }

  if (
    response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/pdf"
  ) {
    throw new Error("Invalid assessment PDF response.");
  }

  const blob = await response.blob();
  signal?.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  const link = window.document.createElement("a");

  try {
    link.href = objectUrl;
    link.download =
      documentRecord.original_filename || "assessment-document.pdf";
    link.rel = "noopener noreferrer";
    window.document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }
}

const MAX_ASSESSMENT_PDF_BYTES = 10 * 1024 * 1024;

export async function fetchAssessmentPdf(
  authId: string,
  assessmentId: number,
  documentRecord: AssessmentDocumentRecord,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (
    String(documentRecord.auth_id) !== authId ||
    documentRecord.assessment_id !== assessmentId ||
    documentRecord.document_type !== "clinical_assessment" ||
    !Number.isSafeInteger(documentRecord.id) ||
    documentRecord.id <= 0
  ) {
    throw new Error("Invalid assessment document reference.");
  }
  const size = documentRecord.file_size_bytes;
  if (!Number.isSafeInteger(size) || size < 5 || size > MAX_ASSESSMENT_PDF_BYTES) {
    throw new Error("Invalid assessment PDF size.");
  }
  signal?.throwIfAborted();
  const response = await authenticatedFetch(
    documentUrl(authId, assessmentId, `/${documentRecord.id}/pdf`),
    { signal, cache: "no-store", redirect: "error" }
  );

  if (
    !response.ok ||
    response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
      "application/pdf" ||
    !response.body ||
    signal?.aborted
  ) {
    await response.body?.cancel().catch(() => undefined);
    signal?.throwIfAborted();
    throw new Error("Unable to retrieve assessment PDF.");
  }

  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let offset = 0;
  const cancelRead = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", cancelRead, { once: true });
  try {
    signal?.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (value.byteLength > size - offset) {
        throw new Error("Invalid assessment PDF size.");
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== size) {
      throw new Error("Invalid assessment PDF size.");
    }
    if (
      bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 ||
      bytes[3] !== 0x46 || bytes[4] !== 0x2d
    ) {
      throw new Error("Invalid assessment PDF header.");
    }
    return bytes;
  } catch (error) {
    bytes.fill(0);
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancelRead);
    reader.releaseLock();
  }
}
