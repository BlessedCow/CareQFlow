import { API_BASE_URL, authenticatedFetch } from "./client";

export type AuthDocumentType =
  | "auth_request"
  | "approval_letter"
  | "denial_letter"
  | "other";

export interface AuthDocumentRecord {
  id: number;
  auth_id: number;
  document_type: AuthDocumentType;
  original_filename: string;
  content_type: string;
  file_size_bytes: number;
  created_at: string;
  updated_at: string;
}

interface AuthDocumentListResponse {
  documents: AuthDocumentRecord[];
}

function documentUrl(authId: string, suffix = "") {
  return `${API_BASE_URL}/api/auths/${encodeURIComponent(
    authId
  )}/documents${suffix}`;
}

function getErrorMessage(action: string, response: Response) {
  return `Failed to ${action}: ${response.status}`;
}

export async function fetchAuthDocuments(
  authId: string,
  signal?: AbortSignal
): Promise<AuthDocumentRecord[]> {
  const response = await authenticatedFetch(documentUrl(authId), { signal });

  if (!response.ok) {
    throw new Error(getErrorMessage("load authorization documents", response));
  }

  const data = (await response.json()) as AuthDocumentListResponse;
  if (
    !Array.isArray(data?.documents) ||
    data.documents.some(
      (record) =>
        !record ||
        String(record.auth_id) !== authId ||
        !Number.isSafeInteger(record.id) ||
        record.id <= 0
    )
  ) {
    throw new Error("Invalid authorization document response.");
  }
  return data.documents;
}

export async function uploadAuthDocument(
  authId: string,
  documentType: AuthDocumentType,
  file: File
): Promise<AuthDocumentRecord> {
  const params = new URLSearchParams({
    document_type: documentType,
    filename: file.name,
  });

  const response = await authenticatedFetch(
    `${documentUrl(authId)}?${params.toString()}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
      },
      body: file,
    }
  );

  if (!response.ok) {
    throw new Error(getErrorMessage("upload authorization document", response));
  }

  const record = (await response.json()) as AuthDocumentRecord;
  if (
    !record ||
    String(record.auth_id) !== authId ||
    !Number.isSafeInteger(record.id) ||
    record.id <= 0
  ) {
    throw new Error("Invalid authorization document response.");
  }
  return record;
}

export async function deleteAuthDocument(
  authId: string,
  documentId: number
): Promise<void> {
  const response = await authenticatedFetch(
    documentUrl(authId, `/${documentId}`),
    {
      method: "DELETE",
    }
  );

  if (!response.ok) {
    throw new Error(getErrorMessage("delete authorization document", response));
  }
  const result = await response.json();
  if (result?.deleted !== true || result.id !== documentId) {
    throw new Error("Invalid authorization document deletion response.");
  }
}

export async function downloadAuthDocument(
  authId: string,
  documentRecord: AuthDocumentRecord,
  signal?: AbortSignal
): Promise<void> {
  if (String(documentRecord.auth_id) !== authId) {
    throw new Error("Invalid authorization document reference.");
  }
  signal?.throwIfAborted();
  const response = await authenticatedFetch(
    documentUrl(authId, `/${documentRecord.id}/pdf`),
    { signal }
  );

  if (!response.ok) {
    throw new Error(
      getErrorMessage("download authorization document", response)
    );
  }

  if (
    response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/pdf"
  ) {
    throw new Error("Invalid authorization PDF response.");
  }

  const blob = await response.blob();
  signal?.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  const link = window.document.createElement("a");

  try {
    link.href = objectUrl;
    link.download =
      documentRecord.original_filename || "authorization-document.pdf";
    link.rel = "noopener noreferrer";
    window.document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }
}
