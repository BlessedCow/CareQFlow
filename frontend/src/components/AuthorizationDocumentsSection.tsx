import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  deleteAuthDocument,
  downloadAuthDocument,
  fetchAuthDocuments,
  uploadAuthDocument,
  type AuthDocumentRecord,
  type AuthDocumentType,
} from "../api/authDocuments";
import { Button } from "./ui/Button";
import { Notice } from "./ui/Notice";
import { SelectField } from "./ui/SelectField";

interface AuthorizationDocumentsSectionProps {
  authId: string;
  darkMode: boolean;
  canManage: boolean;
}

const DOCUMENT_TYPE_OPTIONS: { value: AuthDocumentType; label: string }[] = [
  { value: "auth_request", label: "Auth Request" },
  { value: "approval_letter", label: "Approval Letter" },
  { value: "denial_letter", label: "Denial Letter" },
  { value: "other", label: "Other" },
];
const MAX_PDF_BYTES = 10 * 1024 * 1024;

function formatDocumentType(value: AuthDocumentType) {
  return (
    DOCUMENT_TYPE_OPTIONS.find((option) => option.value === value)?.label ??
    "Document"
  );
}

function formatFileSize(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function validateFile(file: File) {
  if (
    file.type !== "application/pdf" &&
    !file.name.toLowerCase().endsWith(".pdf")
  ) {
    return "Only PDF documents can be uploaded.";
  }
  if (file.size === 0) return "The selected PDF is empty.";
  if (file.size > MAX_PDF_BYTES)
    return "The selected PDF exceeds the 10 MiB file size limit.";
  return null;
}

type DocumentState =
  | { status: "loading" | "error" }
  | { status: "ready"; documents: AuthDocumentRecord[] };

type Operation = "upload" | "delete" | "download";

export function AuthorizationDocumentsSection(
  props: AuthorizationDocumentsSectionProps
) {
  return <DocumentWorkspace key={props.authId} {...props} />;
}

function DocumentWorkspace({
  authId,
  canManage,
}: AuthorizationDocumentsSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const operationInFlight = useRef(false);
  const downloadController = useRef<AbortController | null>(null);
  const [state, setState] = useState<DocumentState>({ status: "loading" });
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [selectedDocumentType, setSelectedDocumentType] =
    useState<AuthDocumentType>("approval_letter");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AuthDocumentRecord | null>(
    null
  );
  const [operation, setOperation] = useState<Operation | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [requiresRefresh, setRequiresRefresh] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      downloadController.current?.abort();
    };
  }, []);

  function resetFileInput() {
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  useEffect(() => {
    if (!canManage) {
      setSelectedFile(null);
      setDeleteTarget(null);
      setSelectedDocumentType("approval_letter");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }, [canManage]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });
    async function loadDocuments() {
      try {
        const documents = await fetchAuthDocuments(authId, controller.signal);
        if (active) setState({ status: "ready", documents });
      } catch {
        if (active) setState({ status: "error" });
      }
    }
    void loadDocuments();
    return () => {
      active = false;
      controller.abort();
    };
  }, [authId, refreshVersion]);

  const busy = operation !== null;
  const canWrite =
    canManage && state.status === "ready" && !busy && !requiresRefresh;
  const fileError = selectedFile ? validateFile(selectedFile) : null;

  function refreshDocuments() {
    if (operationInFlight.current || state.status === "loading") return;
    setDocumentError(null);
    setRequiresRefresh(false);
    setDeleteTarget(null);
    setState({ status: "loading" });
    setRefreshVersion((version) => version + 1);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (!canWrite) return;
    setDocumentError(null);
    setSelectedFile(event.target.files?.[0] ?? null);
  }

  async function mutate(
    kind: "upload" | "delete",
    action: () => Promise<unknown>
  ) {
    if (!canWrite || operationInFlight.current) return;
    operationInFlight.current = true;
    setOperation(kind);
    setDocumentError(null);
    try {
      await action();
      if (!mounted.current) return;
      if (kind === "upload") resetFileInput();
      setDeleteTarget(null);
      setState({ status: "loading" });
      setRefreshVersion((version) => version + 1);
    } catch {
      if (!mounted.current) return;
      if (kind === "upload") resetFileInput();
      setDeleteTarget(null);
      setRequiresRefresh(true);
      setDocumentError(
        "The document operation could not be confirmed. Refresh documents and check whether the change was applied before repeating it. The server may have rejected the file or a storage limit may have been reached."
      );
    } finally {
      operationInFlight.current = false;
      if (mounted.current) setOperation(null);
    }
  }

  async function handleDownloadDocument(record: AuthDocumentRecord) {
    if (
      state.status !== "ready" ||
      operationInFlight.current ||
      requiresRefresh ||
      deleteTarget !== null
    )
      return;
    operationInFlight.current = true;
    const controller = new AbortController();
    downloadController.current = controller;
    setOperation("download");
    setDocumentError(null);
    try {
      await downloadAuthDocument(authId, record, controller.signal);
    } catch {
      if (mounted.current && !controller.signal.aborted) {
        setDocumentError("Unable to download authorization document.");
      }
    } finally {
      downloadController.current = null;
      operationInFlight.current = false;
      if (mounted.current) setOperation(null);
    }
  }

  return (
    <section className="space-y-3" aria-label="Authorization documents">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Authorization Documents</h3>
          <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
            Store approval, denial, auth request, or other payer letters as
            encrypted PDFs.
          </p>
        </div>
        <Button
          disabled={busy || state.status === "loading"}
          onClick={refreshDocuments}
        >
          Refresh documents
        </Button>
      </div>

      {canManage && (
        <div className="space-y-2 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] p-3">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] md:items-end">
            <SelectField
              label="Document Type"
              value={selectedDocumentType}
              disabled={!canWrite || deleteTarget !== null}
              onChange={(event) =>
                setSelectedDocumentType(event.target.value as AuthDocumentType)
              }
            >
              {DOCUMENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
            <label className="block min-w-0 space-y-1">
              <span className="block text-xs font-medium text-[color:var(--cqf-text-secondary)]">
                PDF Document
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                disabled={!canWrite || deleteTarget !== null}
                onChange={handleFileChange}
                className="block w-full min-w-0 text-[13px] file:mr-2 file:rounded-[var(--cqf-radius-sm)] file:border file:border-[var(--cqf-border-strong)] file:bg-[var(--cqf-surface)] file:px-3 file:py-1.5 file:text-[color:var(--cqf-text)] focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)] disabled:opacity-50"
              />
            </label>
            <Button
              variant="primary"
              disabled={
                !canWrite ||
                !selectedFile ||
                Boolean(fileError) ||
                deleteTarget !== null
              }
              onClick={() => {
                if (
                  selectedFile &&
                  !validateFile(selectedFile) &&
                  deleteTarget === null
                ) {
                  void mutate("upload", () =>
                    uploadAuthDocument(
                      authId,
                      selectedDocumentType,
                      selectedFile
                    )
                  );
                }
              }}
            >
              {operation === "upload" ? "Uploading..." : "Upload PDF"}
            </Button>
          </div>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            PDF only. Maximum file size: 10 MiB. Server storage limits also
            apply.
          </p>
          {selectedFile && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-all text-xs">
                {selectedFile.name} · {formatFileSize(selectedFile.size)}
              </span>
              <Button disabled={busy} onClick={resetFileInput}>
                Clear selection
              </Button>
            </div>
          )}
          {fileError && <Notice tone="danger">{fileError}</Notice>}
        </div>
      )}

      {documentError && <Notice tone="danger">{documentError}</Notice>}
      {canManage && deleteTarget && (
        <div
          role="group"
          aria-label="Confirm document deletion"
          className="space-y-2 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-danger)] p-3"
        >
          <p className="break-words text-sm">
            Delete {deleteTarget.original_filename} from this authorization?
            This removes the stored document.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              disabled={!canWrite}
              onClick={() => {
                void mutate("delete", () =>
                  deleteAuthDocument(authId, deleteTarget.id)
                );
              }}
            >
              Confirm delete document
            </Button>
            <Button disabled={busy} onClick={() => setDeleteTarget(null)}>
              Cancel deletion
            </Button>
          </div>
        </div>
      )}

      {state.status === "loading" && (
        <Notice>Loading authorization documents...</Notice>
      )}
      {state.status === "error" && (
        <Notice tone="danger">
          Unable to load authorization documents. Select Refresh documents to
          retry.
        </Notice>
      )}
      {state.status === "ready" &&
        (state.documents.length === 0 ? (
          <p className="rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] p-3 text-sm text-[color:var(--cqf-text-secondary)]">
            No authorization documents uploaded yet.
          </p>
        ) : (
          <>
            <p className="text-xs text-[color:var(--cqf-text-secondary)]">
              {state.documents.length}{" "}
              {state.documents.length === 1 ? "document" : "documents"}
            </p>
            <ul className="divide-y divide-[var(--cqf-border)] rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)]">
              {state.documents.map((record) => (
                <li
                  key={record.id}
                  className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="break-all text-[13px] font-semibold">
                      {record.original_filename}
                    </p>
                    <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
                      {formatDocumentType(record.document_type)} ·{" "}
                      {formatFileSize(record.file_size_bytes)} · Uploaded{" "}
                      {formatDateTime(record.created_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      aria-label={`Download ${record.original_filename}`}
                      disabled={
                        busy || requiresRefresh || deleteTarget !== null
                      }
                      onClick={() => {
                        void handleDownloadDocument(record);
                      }}
                    >
                      Download
                    </Button>
                    {canManage && (
                      <Button
                        variant="danger"
                        aria-label={`Delete ${record.original_filename}`}
                        disabled={!canWrite || deleteTarget !== null}
                        onClick={() => setDeleteTarget(record)}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {operation === "download" && (
              <Notice>Downloading document...</Notice>
            )}
            {operation === "delete" && <Notice>Deleting document...</Notice>}
          </>
        ))}
    </section>
  );
}
