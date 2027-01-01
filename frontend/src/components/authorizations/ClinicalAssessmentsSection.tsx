import { AssessmentTrends, filterHistory, type HistoryFilters } from "./AssessmentTrends";
import { DataQualityIssues } from "./DataQualityIssues";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AuthEvent } from "../../api/authEvents";
import {
  fetchClinicalAssessments,
  createClinicalAssessment,
  createClinicalAssessmentWithDocument,
  updateClinicalAssessment,
  deleteClinicalAssessment,
  ClinicalAssessmentMutationError,
  type ClinicalAssessmentPayload,
  type ClinicalAssessmentRecord,
} from "../../api/clinicalAssessments";
import {
  fetchAssessmentDocuments,
  uploadAssessmentDocument,
  deleteAssessmentDocument,
  type AssessmentDocumentRecord,
} from "../../api/assessmentDocuments";
import {
  fetchClinicalAssessmentCatalog,
  type ClinicalAssessmentInstrument,
} from "../../api/clinicalAssessmentCatalog";
import { ClinicalAssessmentForm } from "./ClinicalAssessmentForm";
import {
  daysBeforeAdmission,
  getAssessmentDateError,
  isPreAdmissionAssessment,
} from "./assessmentDateValidation";
import { AssessmentResultDisplay } from "./AssessmentResultDisplay";
import { AssessmentPdfViewer } from "./AssessmentPdfViewer";
import { AssessmentDialog } from "./AssessmentDialog";
import { validateAssessmentPdf } from "./assessmentPdf";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import {
  formatDateOnly,
  formatDateTime,
  formatValue,
} from "./recordFormatting";

interface ClinicalAssessmentsSectionProps {
  authId: string;
  showTrends?: boolean;
  historyFilters?: HistoryFilters;
  onHistoryFiltersChange?: (filters: HistoryFilters) => void;
  admissionDate?: string;
  dateOfBirth?: string;
  canManage?: boolean;
  events?: AuthEvent[];
  active?: boolean;
  pdfViewingAllowed?: boolean;
  onRecordsChanged?: () => void;
}

type Evidence =
  | { status: "error" }
  | { status: "ready"; documents: AssessmentDocumentRecord[] };
type LoadState =
  | { status: "loading" | "error" }
  | { status: "ready"; assessments: ClinicalAssessmentRecord[] };
type Dialog =
  | { kind: "add" }
  | {
      kind: "correct" | "upload";
      assessment: ClinicalAssessmentRecord;
    }
  | {
      kind: "delete-assessment";
      assessment: ClinicalAssessmentRecord;
      deleteDocuments?: boolean;
    }
  | { kind: "delete-pdf"; document: AssessmentDocumentRecord };

const headerClass =
  "border-b border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] px-3 py-2 text-left text-xs font-semibold text-[color:var(--cqf-text-secondary)]";
const cellClass = "px-3 py-2 align-top text-[13px] break-words";

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatAssessmentDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? formatDateOnly(value)
    : formatDateTime(value);
}

export function ClinicalAssessmentsSection(
  props: ClinicalAssessmentsSectionProps
) {
  return <AssessmentWorkspace key={props.authId} {...props} />;
}

function AssessmentWorkspace({
  authId,
  admissionDate,
  dateOfBirth,
  showTrends = false,
  historyFilters,
  onHistoryFiltersChange,
  canManage = false,
  events = [],
  active = true,
  pdfViewingAllowed = true,
  onRecordsChanged,
}: ClinicalAssessmentsSectionProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [catalog, setCatalog] = useState<ClinicalAssessmentInstrument[] | null>(
    null
  );
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [evidence, setEvidence] = useState<Record<number, Evidence>>({});
  const [version, setVersion] = useState(0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requiresRefresh, setRequiresRefresh] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const uploadController = useRef<AbortController | null>(null);
  const manageRef = useRef(canManage);
  const [viewing, setViewing] = useState<AssessmentDocumentRecord | null>(null);
  const viewerFocus = useRef<HTMLElement | null>(null);

  const viewerAvailable = active && pdfViewingAllowed;

  useLayoutEffect(() => {
    if (!viewerAvailable) {
      setViewing(null);
      setDialog(null);
      setFile(null);
      uploadController.current?.abort();
    }
  }, [viewerAvailable]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      uploadController.current?.abort();
    };
  }, []);
  useLayoutEffect(() => {
    manageRef.current = canManage;
    if (!canManage) {
      uploadController.current?.abort();
      setDialog(null);
      setFile(null);
    }
  }, [canManage]);

  useEffect(() => {
    const controller = new AbortController();

    setCatalog(null);
    setCatalogFailed(false);

    void fetchClinicalAssessmentCatalog(controller.signal)
      .then((instruments) => {
        if (controller.signal.aborted) return;
        setCatalog(instruments);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setCatalogFailed(true);
      });

    return () => controller.abort();
  }, [version]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      let assessments: ClinicalAssessmentRecord[];
      try {
        assessments = await fetchClinicalAssessments(authId, signal);
      } catch {
        if (!signal.aborted) setState({ status: "error" });
        return;
      }
      if (signal.aborted) return;
      setEvidence(Object.fromEntries(assessments.filter(row => row.documents != null).map(row => [
        row.id, { status: "ready", documents: row.documents ?? [] },
      ])));
      setState({ status: "ready", assessments });
      for (const assessment of assessments) {
        if (signal.aborted) return;
        if (assessment.documents != null) continue;
        let next: Evidence;
        try {
          const documents = await fetchAssessmentDocuments(
            authId,
            assessment.id,
            signal
          );
          next = { status: "ready", documents };
        } catch {
          next = { status: "error" };
        }
        if (signal.aborted) return;
        setEvidence((previous) => ({ ...previous, [assessment.id]: next }));
      }
    }
    void load();
    return () => controller.abort();
  }, [authId, version]);

  const availableEvents = events.filter(
    (event) => String(event.authId) === authId
  );
  const canWrite =
    canManage &&
    active &&
    pdfViewingAllowed &&
    state.status === "ready" &&
    !busy &&
    !requiresRefresh &&
    !viewing;
  const isLoading = state.status === "loading";
  const rowControlsDisabled =
    busy || requiresRefresh || dialog !== null || viewing !== null;

  function hasEvidence(assessmentId: number): boolean {
    const current = evidence[assessmentId];
    return current?.status === "ready" && current.documents.length > 0;
  }

  function reload() {
    setEvidence({});
    setState({ status: "loading" });
    setVersion((previous) => previous + 1);
    onRecordsChanged?.();
  }
  function closeDialog() {
    setDialog(null);
    setFile(null);
    setError(null);
  }
  function openDialog(next: Dialog) {
    if (!canWrite || dialog !== null) return;

    if (
      (next.kind === "add" || next.kind === "correct") &&
      catalog === null
    ) {
      return;
    }
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setFile(null);
    setError(null);
    setDialog(next);
  }
  function refresh() {
    if (inFlight.current || dialog !== null || viewing !== null || isLoading)
      return;
    setError(null);
    setRequiresRefresh(false);
    reload();
  }

  async function write(
    operation: () => Promise<unknown>,
    kind: Dialog["kind"]
  ) {
    if (!canWrite || !manageRef.current || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await operation();
      if (!mounted.current) return;
      closeDialog();
      reload();
    } catch (cause) {
      if (!mounted.current) return;
      if (
        (kind === "add" || kind === "correct") &&
        cause instanceof ClinicalAssessmentMutationError &&
        [400, 422].includes(cause.status)
      ) {
        setError(
          "The assessment was rejected. Check the entered values, including the date and timeline event."
        );
      } else {
        closeDialog();
        setRequiresRefresh(true);
        setError(
          kind === "delete-assessment" &&
            cause instanceof ClinicalAssessmentMutationError &&
            cause.status === 409
            ? "The assessment cannot be deleted. Remove any supporting documents first and check that the authorization is still editable. Refresh assessments before making another change."
            : "The operation could not be confirmed or is no longer permitted. Refresh assessments before making another change. Check whether the change was applied before repeating it."
        );
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function saveAssessment(
    payload: ClinicalAssessmentPayload,
    selected: File | null
  ) {
    if (!dialog || (dialog.kind !== "add" && dialog.kind !== "correct")) return;
    if (dialog.kind === "correct") {
      const id = dialog.assessment.id;
      await write(
        () => updateClinicalAssessment(authId, id, payload),
        "correct"
      );
      return;
    }
    if (!canWrite || !manageRef.current || inFlight.current) return;
    if (selected && validateAssessmentPdf(selected)) {
      setError(validateAssessmentPdf(selected));
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const controller = selected ? new AbortController() : null;
    uploadController.current = controller;

    try {
      if (selected) {
        await createClinicalAssessmentWithDocument(
          authId, payload, selected, controller?.signal
        );
      } else {
        await createClinicalAssessment(authId, payload);
      }
      if (!mounted.current) return;
      closeDialog();
      reload();
    } catch (cause) {
      if (!mounted.current) return;
      if (
        !controller?.signal.aborted &&
        cause instanceof ClinicalAssessmentMutationError &&
        [400, 413, 415, 422].includes(cause.status)
      ) {
        setError(
          cause.status === 413
            ? "The assessment was not saved because a document size or storage limit was exceeded."
            : "The assessment was rejected. Check the entered values and supporting PDF."
        );
      } else {
        closeDialog();
        setRequiresRefresh(true);
        setError(
          "The operation could not be confirmed or is no longer permitted. Refresh assessments before making another change. Check whether the change was applied before repeating it."
        );
      }
    } finally {
      uploadController.current = null;
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function openViewer(record: AssessmentDocumentRecord, trigger: HTMLElement) {
    if (!viewerAvailable || rowControlsDisabled || inFlight.current) return;
    viewerFocus.current = trigger;
    setViewing(record);
  }

  const [localFilters, setLocalFilters] = useState<HistoryFilters>({ instrument: "", from: "", through: "" });
  const filters = historyFilters ?? localFilters;
  const setFilters = onHistoryFiltersChange ?? setLocalFilters;
  const records = state.status === "ready" ? state.assessments : [];
  const visible = useMemo(
    () => showTrends ? filterHistory(records, catalog ?? [], filters) : records,
    [showTrends, records, catalog, filters]
  );

  const fileError = file ? validateAssessmentPdf(file) : null;
  return (
    <section className="space-y-3" aria-label="Clinical assessment history">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Clinical Assessments</h3>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            Recorded scores and supporting evidence. An attachment does not
            verify a score.
          </p>
        </div>
        <Button
          disabled={busy || isLoading || dialog !== null || viewing !== null}
          onClick={refresh}
        >
          Refresh assessments
        </Button>
      </div>
      {error && !dialog && <Notice tone="danger">{error}</Notice>}

      {!admissionDate && (
        <Notice tone="warning">
          No admission date is recorded for this authorization.
          Assessment dates cannot be checked against the admission date
          until it is provided.
        </Notice>
      )}

      {catalogFailed && (
        <Notice tone="warning">
          Assessment instrument definitions are unavailable.
          Existing results and documents remain accessible.
          Select Refresh assessments before recording or correcting results.
        </Notice>
      )}

      {isLoading && <Notice>Loading clinical assessments...</Notice>}
      {state.status === "error" && (
        <Notice tone="danger">
          Unable to load clinical assessments. Select Refresh assessments to
          retry.
        </Notice>
      )}
      {state.status === "ready" && (
        <>
          {showTrends && records.length > 0 && (
            <AssessmentTrends
              records={records}
              visible={visible}
              catalog={catalog ?? []}
              filters={filters}
              onChange={setFilters}
            />
          )}
          {records.length > 0 && !visible.length ? (
            <Notice>No assessments match these filters.</Notice>
          ) : records.length === 0 ? (
            <p className="text-sm text-[color:var(--cqf-text-secondary)]">
              No clinical assessments recorded for this authorization.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)]">
              <table
                aria-label="Recorded clinical assessments"
                className="w-full border-collapse"
              >
                <thead>
                  <tr>
                    {[
                      "Instrument",
                      "Results",
                      "Assessed at",
                      "Entered at",
                      "Level of care",
                      "Timeline event",
                      "Supporting documents",
                      ...(canManage ? ["Assessment actions"] : []),
                    ].map((label) => (
                      <th key={label} scope="col" className={headerClass}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--cqf-border)]">
                  {visible.map((assessment) => {
                    const attachments = evidence[assessment.id];
                    const documents =
                      attachments?.status === "ready"
                        ? attachments.documents
                        : undefined;
                    const empty = documents?.length === 0;
                    const preAdmission = isPreAdmissionAssessment(
                      assessment.assessed_at,
                      admissionDate
                    );
                    const dateError = getAssessmentDateError(
                      assessment.assessed_at,
                      admissionDate,
                      documents === undefined || documents.length > 0
                    );
                    const historicalDays = daysBeforeAdmission(assessment.assessed_at, admissionDate);
                    const protectedPdf = preAdmission && documents?.length === 1;
                    const deleteTogether = preAdmission && !!documents?.length;

                    return (
                      <tr key={assessment.id}>
                        <th
                          scope="row"
                          className={`${cellClass} text-left font-medium`}
                        >
                          {canManage ? (
                            <button
                              type="button"
                              className="text-left font-medium text-[color:var(--cqf-accent)] underline underline-offset-2 disabled:opacity-50"
                              aria-label={`Correct details for assessment #${assessment.id}: ${assessment.instrument}`}
                              title="Correct assessment details"
                              disabled={
                                !canWrite ||
                                rowControlsDisabled ||
                                catalog === null
                              }
                              onClick={() =>
                                openDialog({ kind: "correct", assessment })
                              }
                            >
                              {formatValue(assessment.instrument)}
                            </button>
                          ) : (
                            <span>{formatValue(assessment.instrument)}</span>
                          )}
                          <span className="block text-xs font-normal text-[color:var(--cqf-text-secondary)]">
                            Assessment #{assessment.id}
                          </span>
                          {showTrends && (
                            <span className="block text-xs font-normal">
                              Source: {formatValue(assessment.source)} · Updated {formatDateTime(assessment.updated_at)}
                            </span>
                          )}
                          <DataQualityIssues issues={assessment.quality_issues} />
                        </th>
                        <td className={cellClass}>
                          <AssessmentResultDisplay
                            assessment={assessment}
                            catalog={catalog ?? []}
                          />
                        </td>
                        <td className={`${cellClass} whitespace-nowrap`}>
                          {formatAssessmentDate(assessment.assessed_at)}
                          {preAdmission && !dateError && (
                            <div className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
                              <span className="block">Pre-admission assessment</span>
                              {historicalDays !== null && <span>{historicalDays.toLocaleString()} days before admission</span>}
                            </div>
                          )}
                          {dateError && historicalDays !== null && (
                            <div className="text-xs">{historicalDays.toLocaleString()} days before admission</div>
                          )}
                          {dateError && (
                            <div className="mt-1 max-w-48 whitespace-normal text-xs text-[color:var(--cqf-warning)]">
                              {dateError}
                            </div>
                          )}
                        </td>
                        <td className={`${cellClass} whitespace-nowrap`}>
                          {formatDateTime(assessment.created_at)}
                        </td>
                        <td className={cellClass}>
                          {formatValue(assessment.loc)}
                        </td>
                        <td className={cellClass}>
                          {assessment.auth_event_id == null
                            ? "Not linked"
                            : `Event #${assessment.auth_event_id}`}
                          {availableEvents
                            .filter(
                              (event) => event.id === assessment.auth_event_id
                            )
                            .map((event) => (
                              <span
                                key={event.id}
                                className="block text-xs text-[color:var(--cqf-text-secondary)]"
                              >
                                {formatDateOnly(event.eventDate)} —{" "}
                                {event.eventType}
                              </span>
                            ))}
                        </td>
                        <td className={cellClass}>
                          {attachments?.status === "error" ? (
                            <span className="text-[color:var(--cqf-danger)]">
                              Documents unavailable. Refresh assessments.
                            </span>
                          ) : !documents ? (
                            <span className="text-[color:var(--cqf-text-secondary)]">
                              Checking documents...
                            </span>
                          ) : empty ? (
                            <div className="space-y-1">
                              <p className="text-[color:var(--cqf-warning)]">
                                No documentation attached
                              </p>
                              {canManage && (
                                <Button
                                  disabled={!canWrite || rowControlsDisabled}
                                  aria-label={`Upload PDF for assessment #${assessment.id}`}
                                  onClick={() =>
                                    openDialog({ kind: "upload", assessment })
                                  }
                                >
                                  Upload PDF
                                </Button>
                              )}
                            </div>
                          ) : (
                            <ul className="space-y-2">
                              {documents.map((record) => (
                                <li key={record.id} className="space-y-1">
                                  <p className="break-all">
                                    {record.original_filename}
                                  </p>
                                  <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                                    PDF #{record.id} · {formatFileSize(record.file_size_bytes)} ·
                                    Uploaded {formatDateTime(record.created_at)}
                                  </p>
                                  <div className="flex flex-wrap gap-1">
                                    <Button
                                      disabled={
                                        rowControlsDisabled || !viewerAvailable
                                      }
                                      aria-label={`View PDF ${record.original_filename}`}
                                      onClick={(event) =>
                                        openViewer(record, event.currentTarget)
                                      }
                                    >
                                      View
                                    </Button>
                                    {canManage && (
                                      <Button
                                        variant="danger"
                                        disabled={
                                          !canWrite || rowControlsDisabled || protectedPdf
                                        }
                                        aria-label={`Delete PDF ${record.original_filename}`}
                                        onClick={() =>
                                          openDialog({
                                            kind: "delete-pdf",
                                            document: record,
                                          })
                                        }
                                      >
                                        Delete PDF
                                      </Button>
                                    )}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                          {canManage && preAdmission && !!documents?.length && (
                            <div className="mt-2 space-y-1">
                              {protectedPdf && (
                                <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                                  At least one supporting PDF is required.
                                </p>
                              )}
                              <Button
                                disabled={!canWrite || rowControlsDisabled}
                                aria-label={`Upload PDF for assessment #${assessment.id}`}
                                onClick={() => openDialog({ kind: "upload", assessment })}
                              >
                                Upload additional PDF
                              </Button>
                            </div>
                          )}
                        </td>
                        {canManage && (
                          <td className={cellClass}>
                            <Button
                              variant="danger"
                              disabled={
                                !canWrite || rowControlsDisabled || (!empty && !deleteTogether)
                              }
                              aria-label={`Delete assessment #${assessment.id}`}
                              onClick={() =>
                                openDialog({
                                  kind: "delete-assessment",
                                  assessment,
                                  deleteDocuments: deleteTogether,
                                })
                              }
                            >
                              {deleteTogether ? "Delete Assessment and PDFs" : "Delete Assessment"}
                            </Button>
                            {!deleteTogether && documents && documents.length > 0 && (
                              <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">
                                Remove supporting PDFs first.
                              </p>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[color:var(--cqf-text-secondary)]">
              {showTrends && `${visible.length} of `}{state.assessments.length} recorded{" "}
              {state.assessments.length === 1 ? "assessment" : "assessments"}
            </p>
            {canManage && (
              <Button
              variant="primary"
              disabled={
                !canWrite ||
                dialog !== null ||
                catalog === null
              }
              onClick={() => openDialog({ kind: "add" })}
              >
                <span aria-hidden="true">+</span> Add Assessment
              </Button>
            )}
          </div>
        </>
      )}
      {viewerAvailable && viewing && (
        <AssessmentPdfViewer
          key={viewing.id}
          authId={authId}
          record={viewing}
          onClose={() => setViewing(null)}
          returnFocus={viewerFocus.current}
        />
      )}
      {canManage && dialog && (
        <AssessmentDialog
          title={
            dialog.kind === "add"
              ? "Add Assessment"
              : dialog.kind === "correct"
              ? "Correct assessment details"
              : dialog.kind === "upload"
              ? "Upload PDF"
              : dialog.kind === "delete-pdf"
              ? "Delete PDF"
              : "Delete Assessment"
          }
          busy={busy}
          onClose={closeDialog}
          returnFocus={returnFocus.current}
        >
          {error && <Notice tone="danger">{error}</Notice>}
          {(dialog.kind === "add" || dialog.kind === "correct") && (
            <ClinicalAssessmentForm
              assessment={
                dialog.kind === "correct" ? dialog.assessment : undefined
              }
              catalog={catalog ?? []}
              admissionDate={admissionDate}
              dateOfBirth={dateOfBirth}
              hasSupportingPdf={
                dialog.kind === "correct" &&
                hasEvidence(dialog.assessment.id)
              }
              events={availableEvents}
              busy={busy}
              onSave={(payload, selected) =>
                void saveAssessment(payload, selected)
              }
              onCancel={closeDialog}
            />
          )}
          {dialog.kind === "upload" && (
            <div className="space-y-3">
              <p className="text-sm">
                Attach a supporting PDF to {dialog.assessment.instrument} (#
                {dialog.assessment.id}). Maximum 10 MiB.
              </p>
              <label className="block space-y-1 text-sm">
                Supporting PDF
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  disabled={busy}
                  className="block w-full text-sm"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
              </label>
              {fileError && <Notice tone="danger">{fileError}</Notice>}
              <div className="flex justify-end gap-2">
                <Button disabled={busy} onClick={closeDialog}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  disabled={!canWrite || !file || !!fileError}
                  onClick={() => {
                    const current = evidence[dialog.assessment.id];
                    if (
                      file &&
                      !validateAssessmentPdf(file) &&
                      current?.status === "ready" &&
                      (current.documents.length === 0 ||
                        isPreAdmissionAssessment(dialog.assessment.assessed_at, admissionDate))
                    ) {
                      void write(
                        () =>
                          uploadAssessmentDocument(
                            authId,
                            dialog.assessment.id,
                            file
                          ),
                        "upload"
                      );
                    }
                  }}
                >
                  {busy ? "Uploading..." : "Upload PDF"}
                </Button>
              </div>
            </div>
          )}
          {dialog.kind === "delete-pdf" && (
            <div className="space-y-3">
              <p className="break-words text-sm">
                Permanently delete {dialog.document.original_filename}? The
                assessment and its score will remain.
              </p>
              <div className="flex justify-end gap-2">
                <Button disabled={busy} onClick={closeDialog}>
                  Cancel deletion
                </Button>
                <Button
                  variant="danger"
                  disabled={!canWrite}
                  onClick={() =>
                    void write(
                      () =>
                        deleteAssessmentDocument(
                          authId,
                          dialog.document.assessment_id,
                          dialog.document.id
                        ),
                      "delete-pdf"
                    )
                  }
                >
                  Confirm delete PDF
                </Button>
              </div>
            </div>
          )}
          {dialog.kind === "delete-assessment" && (
            <div className="space-y-3">
              <p className="text-sm">
                Permanently delete the {dialog.assessment.instrument} assessment
                dated {formatAssessmentDate(dialog.assessment.assessed_at)}?
                This removes all recorded results and assessment information.
                {dialog.deleteDocuments && " All supporting PDFs will also be permanently deleted."}
              </p>
              <div className="flex justify-end gap-2">
                <Button disabled={busy} onClick={closeDialog}>
                  Cancel deletion
                </Button>
                <Button
                  variant="danger"
                  disabled={!canWrite}
                  onClick={() =>
                    void write(
                      () =>
                        dialog.deleteDocuments
                          ? deleteClinicalAssessment(authId, dialog.assessment.id, true)
                          : deleteClinicalAssessment(authId, dialog.assessment.id),
                      "delete-assessment"
                    )
                  }
                >
                  {dialog.deleteDocuments
                    ? "Confirm delete assessment and PDFs"
                    : "Confirm delete assessment"}
                </Button>
              </div>
            </div>
          )}
        </AssessmentDialog>
      )}
    </section>
  );
}
