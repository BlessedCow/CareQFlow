import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AuthEvent } from "../../api/authEvents";
import {
  fetchClinicalAssessments,
  createClinicalAssessment,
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
import { ClinicalAssessmentForm } from "./ClinicalAssessmentForm";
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
  canManage?: boolean;
  events?: AuthEvent[];
  active?: boolean;
  pdfViewingAllowed?: boolean;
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
      kind: "correct" | "upload" | "delete-assessment";
      assessment: ClinicalAssessmentRecord;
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
  canManage = false,
  events = [],
  active = true,
  pdfViewingAllowed = true,
}: ClinicalAssessmentsSectionProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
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
  const manageRef = useRef(canManage);
  const [viewing, setViewing] = useState<AssessmentDocumentRecord | null>(null);
  const viewerFocus = useRef<HTMLElement | null>(null);

  const viewerAvailable = active && pdfViewingAllowed;

  useLayoutEffect(() => {
    if (!viewerAvailable) setViewing(null);
  }, [viewerAvailable]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    manageRef.current = canManage;
    if (!canManage) {
      setDialog(null);
      setFile(null);
    }
  }, [canManage]);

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
      setEvidence({});
      setState({ status: "ready", assessments });
      // The current API lists evidence per assessment. Load metadata sequentially.
      for (const assessment of assessments) {
        if (signal.aborted) return;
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
    state.status === "ready" &&
    !busy &&
    !requiresRefresh &&
    !viewing;
  const isLoading = state.status === "loading";
  const rowControlsDisabled =
    busy || requiresRefresh || dialog !== null || viewing !== null;

  function reload() {
    setEvidence({});
    setState({ status: "loading" });
    setVersion((previous) => previous + 1);
  }
  function closeDialog() {
    setDialog(null);
    setFile(null);
    setError(null);
  }
  function openDialog(next: Dialog) {
    if (!canWrite || dialog !== null) return;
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
    let created: ClinicalAssessmentRecord | undefined;
    try {
      created = await createClinicalAssessment(authId, payload);
      if (!mounted.current) return;
      if (selected && !manageRef.current) {
        closeDialog();
        setError(
          "Assessment saved. PDF was not uploaded because modification permission was removed."
        );
        reload();
        return;
      }
      if (selected)
        await uploadAssessmentDocument(authId, created.id, selected);
      if (!mounted.current) return;
      closeDialog();
      reload();
    } catch (cause) {
      if (!mounted.current) return;
      if (created) {
        closeDialog();
        setRequiresRefresh(true);
        setError(
          "Assessment saved, but its PDF upload could not be confirmed. Refresh assessments and check its supporting documents before uploading again. Do not create another assessment."
        );
      } else if (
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
          "The operation could not be confirmed or is no longer permitted. Refresh assessments before making another change. Check whether the change was applied before repeating it."
        );
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function openViewer(record: AssessmentDocumentRecord, trigger: HTMLElement) {
    if (!viewerAvailable || rowControlsDisabled || inFlight.current) return;
    viewerFocus.current = trigger;
    setViewing(record);
  }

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
      {isLoading && <Notice>Loading clinical assessments...</Notice>}
      {state.status === "error" && (
        <Notice tone="danger">
          Unable to load clinical assessments. Select Refresh assessments to
          retry.
        </Notice>
      )}
      {state.status === "ready" && (
        <>
          {state.assessments.length === 0 ? (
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
                      "Score",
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
                  {state.assessments.map((assessment) => {
                    const attachments = evidence[assessment.id];
                    const documents =
                      attachments?.status === "ready"
                        ? attachments.documents
                        : undefined;
                    const empty = documents?.length === 0;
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
                              disabled={!canWrite || rowControlsDisabled}
                              onClick={() =>
                                openDialog({ kind: "correct", assessment })
                              }
                            >
                              {formatValue(assessment.instrument)}
                            </button>
                          ) : (
                            formatValue(assessment.instrument)
                          )}
                        </th>
                        <td
                          className={`${cellClass} tabular-nums font-semibold`}
                        >
                          {formatValue(assessment.score)}
                        </td>
                        <td className={`${cellClass} whitespace-nowrap`}>
                          {formatAssessmentDate(assessment.assessed_at)}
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
                                    {formatFileSize(record.file_size_bytes)} ·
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
                                          !canWrite || rowControlsDisabled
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
                        </td>
                        {canManage && (
                          <td className={cellClass}>
                            <Button
                              variant="danger"
                              disabled={
                                !canWrite || rowControlsDisabled || !empty
                              }
                              aria-label={`Delete assessment #${assessment.id}`}
                              onClick={() =>
                                openDialog({
                                  kind: "delete-assessment",
                                  assessment,
                                })
                              }
                            >
                              Delete Assessment
                            </Button>
                            {documents && documents.length > 0 && (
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
              {state.assessments.length} recorded{" "}
              {state.assessments.length === 1 ? "assessment" : "assessments"}
            </p>
            {canManage && (
              <Button
                variant="primary"
                disabled={!canWrite || dialog !== null}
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
                      current.documents.length === 0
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
                This removes the recorded score and assessment information.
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
                        deleteClinicalAssessment(authId, dialog.assessment.id),
                      "delete-assessment"
                    )
                  }
                >
                  Confirm delete assessment
                </Button>
              </div>
            </div>
          )}
        </AssessmentDialog>
      )}
    </section>
  );
}
