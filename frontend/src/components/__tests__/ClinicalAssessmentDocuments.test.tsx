import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchClinicalAssessments, createClinicalAssessment, deleteClinicalAssessment,
  ClinicalAssessmentMutationError, type ClinicalAssessmentRecord,
} from "../../api/clinicalAssessments";
import {
  fetchAssessmentDocuments, uploadAssessmentDocument, deleteAssessmentDocument,
  fetchAssessmentPdf, type AssessmentDocumentRecord,
} from "../../api/assessmentDocuments";
import { ClinicalAssessmentsSection } from "../authorizations/ClinicalAssessmentsSection";

vi.mock("../../api/clinicalAssessments", async (original) => ({
  ...(await original<typeof import("../../api/clinicalAssessments")>()),
  fetchClinicalAssessments: vi.fn(), createClinicalAssessment: vi.fn(),
  updateClinicalAssessment: vi.fn(), deleteClinicalAssessment: vi.fn(),
}));
vi.mock("../../api/assessmentDocuments", () => ({
  fetchAssessmentDocuments: vi.fn(), uploadAssessmentDocument: vi.fn(),
  deleteAssessmentDocument: vi.fn(), fetchAssessmentPdf: vi.fn(),
}));
vi.mock("pdfjs-dist", () => ({ PDFWorker: { create: () => ({ destroy: vi.fn() }) } }));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url&no-inline", () => ({ default: "/assets/pdf.worker.mjs" }));
class PreviewWorker extends EventTarget {
  terminate() {}
}
afterEach(() => vi.unstubAllGlobals());
const assessment: ClinicalAssessmentRecord = {
  id: 7, auth_id: 42, instrument: "PHQ-9", score: 0, assessed_at: "2026-12-01",
  created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-01T09:00:00Z",
  loc: null, auth_event_id: null, source: "manual",
};
const record: AssessmentDocumentRecord = {
  id: 5, auth_id: 42, assessment_id: 7, original_filename: "sample.pdf",
  document_type: "clinical_assessment", content_type: "application/pdf",
  file_size_bytes: 1024, created_at: assessment.created_at, updated_at: assessment.updated_at,
};
const list = vi.mocked(fetchClinicalAssessments);
const documents = vi.mocked(fetchAssessmentDocuments);
const create = vi.mocked(createClinicalAssessment);
const upload = vi.mocked(uploadAssessmentDocument);
const removePdf = vi.mocked(deleteAssessmentDocument);
const removeAssessment = vi.mocked(deleteClinicalAssessment);
const fetchPdf = vi.mocked(fetchAssessmentPdf);
function pdf() { return new File(["%PDF-1.7"], "sample.pdf", { type: "application/pdf" }); }
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function fillAdd(file?: File) {
  fireEvent.click(screen.getByRole("button", { name: "Add Assessment" }));
  const form = within(screen.getByRole("form", { name: "Record clinical assessment" }));
  fireEvent.change(form.getByLabelText("Instrument"), { target: { value: "PHQ-9" } });
  fireEvent.change(form.getByLabelText("Score"), { target: { value: "0" } });
  fireEvent.change(form.getByLabelText("Assessed at"), { target: { value: "12012026" } });
  if (file) fireEvent.change(form.getByLabelText("Supporting PDF (optional)"), { target: { files: [file] } });
  return form;
}
function submit(form: ReturnType<typeof within>) { fireEvent.click(form.getByRole("button", { name: "Save assessment" })); }
async function openUpload() {
  fireEvent.click(await screen.findByRole("button", { name: "Upload PDF for assessment #7" }));
  return within(screen.getByRole("dialog", { name: "Upload PDF" }));
}

beforeEach(() => {
  vi.resetAllMocks();
  list.mockResolvedValue([assessment]);
  documents.mockResolvedValue([]);
  create.mockResolvedValue(assessment);
  upload.mockResolvedValue(record);
  removePdf.mockResolvedValue(undefined);
  removeAssessment.mockResolvedValue(undefined);
  fetchPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70, 45]));
});

describe("Clinical assessment document workflow", () => {
  it("loads metadata for each assessment and preserves existing multiple attachments", async () => {
    list.mockResolvedValue([assessment, { ...assessment, id: 8, instrument: "GAD-7" }]);
    documents.mockImplementation(async (_auth, id) => id === 7 ? [record, { ...record, id: 6, original_filename: "second.pdf" }] : []);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    expect(await screen.findByText("second.pdf")).toBeVisible();
    expect(screen.getAllByText(/1.0 KB/)).toHaveLength(2);
    expect(await screen.findByRole("button", { name: "Upload PDF for assessment #8" })).toBeEnabled();
    expect(documents).toHaveBeenCalledWith("42", 7, expect.any(AbortSignal));
    expect(documents).toHaveBeenCalledWith("42", 8, expect.any(AbortSignal));
    expect(screen.queryByRole("button", { name: "Upload PDF for assessment #7" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete assessment #7" })).toBeDisabled();
    expect(fetchPdf).not.toHaveBeenCalled();
  });
  it("creates an assessment before uploading its selected PDF and reloads the list", async () => {
    list.mockResolvedValueOnce([]);
    documents.mockResolvedValue([record]);
    const pending = deferred<ClinicalAssessmentRecord>();
    create.mockReturnValueOnce(pending.promise);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(/No clinical assessments recorded/);
    const file = pdf();
    const form = fillAdd(file);
    submit(form);
    expect(create).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByRole("form"));
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(assessment); });
    expect(await screen.findByText("sample.pdf")).toBeVisible();
    expect(upload).toHaveBeenCalledExactlyOnceWith("42", 7, file);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("reports partial success and requires a refresh without creating a duplicate", async () => {
    list.mockResolvedValueOnce([]);
    upload.mockRejectedValueOnce(new Error("Network failure"));
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(/No clinical assessments recorded/);
    submit(fillAdd(pdf()));
    expect(await screen.findByRole("alert")).toHaveTextContent("Assessment saved, but its PDF upload could not be confirmed");
    expect(screen.getByRole("button", { name: "Add Assessment" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assessments" }));
    expect(await screen.findByRole("button", { name: "Upload PDF for assessment #7" })).toBeEnabled();
    expect(create).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["non-PDF", () => new File(["text"], "sample.txt", { type: "text/plain" })],
    ["empty PDF", () => new File([], "sample.pdf", { type: "application/pdf" })],
    ["oversized PDF", () => new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.pdf", { type: "application/pdf" })],
  ] as const)("rejects %s before creating an assessment", async (_label, makeFile) => {
    list.mockResolvedValue([]);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(/No clinical assessments recorded/);
    submit(fillAdd(makeFile()));
    expect(screen.getByRole("alert")).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });
  it("uploads a PDF to an existing assessment only once", async () => {
    documents.mockResolvedValueOnce([]).mockResolvedValue([record]);
    const pending = deferred<AssessmentDocumentRecord>();
    upload.mockReturnValueOnce(pending.promise);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    const dialog = await openUpload();
    const file = pdf();
    fireEvent.change(dialog.getByLabelText("Supporting PDF"), { target: { files: [file] } });
    fireEvent.click(dialog.getByRole("button", { name: "Upload PDF" }));
    expect(dialog.getByRole("button", { name: "Uploading..." })).toBeDisabled();
    expect(upload).toHaveBeenCalledExactlyOnceWith("42", 7, file);
    await act(async () => { pending.resolve(record); });
    expect(await screen.findByText("sample.pdf")).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  });
  it("deletes only the selected PDF after confirmation, then permits re-upload or assessment deletion", async () => {
    documents.mockResolvedValueOnce([record]).mockResolvedValue([]);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete PDF sample.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel deletion" }));
    expect(removePdf).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete PDF sample.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete PDF" }));
    expect(removePdf).toHaveBeenCalledExactlyOnceWith("42", 7, 5);
    expect(await screen.findByRole("button", { name: "Upload PDF for assessment #7" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete assessment #7" })).toBeEnabled();
    expect(removeAssessment).not.toHaveBeenCalled();
    expect(screen.getByRole("row", { name: /PHQ-9/ })).toBeVisible();
  });
  it("shows metadata failure rather than an empty result and blocks assessment deletion until refresh", async () => {
    documents.mockRejectedValueOnce(new Error("Unavailable"));
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    expect(await screen.findByText("Documents unavailable. Refresh assessments.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete assessment #7" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Upload PDF/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assessments" }));
    expect(await screen.findByRole("button", { name: "Upload PDF for assessment #7" })).toBeEnabled();
  });
  it("explains a concurrent attachment conflict when deleting an assessment", async () => {
    removeAssessment.mockRejectedValueOnce(new ClinicalAssessmentMutationError(409));
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText("No documentation attached");
    fireEvent.click(screen.getByRole("button", { name: "Delete assessment #7" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete assessment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Remove any supporting documents first");
    expect(removeAssessment).toHaveBeenCalledTimes(1);
  });
  it("blocks more writes until refreshing after an unconfirmed PDF deletion", async () => {
    documents.mockResolvedValue([record]);
    removePdf.mockRejectedValueOnce(new Error("Unavailable"));
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete PDF sample.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refresh assessments before making another change");
    expect(screen.getByRole("button", { name: "Delete PDF sample.pdf" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh assessments" }));
    expect(await screen.findByRole("button", { name: "Delete PDF sample.pdf" })).toBeEnabled();
  });
  it("allows read-only viewing and cancels PDF retrieval when leaving the record", async () => {
    vi.stubGlobal("Worker", PreviewWorker);
    documents.mockResolvedValue([record]);
    const pending = deferred<Uint8Array>();
    fetchPdf.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<ClinicalAssessmentsSection authId="42" />);
    fireEvent.click(await screen.findByRole("button", { name: "View PDF sample.pdf" }));
    expect(screen.getByRole("dialog", { name: "View supporting PDF" })).toBeVisible();
    await waitFor(() => expect(fetchPdf).toHaveBeenCalledWith("42", 7, record, expect.any(AbortSignal)));
    const signal = fetchPdf.mock.calls[0][3];
    expect(screen.queryByRole("button", { name: /Delete|Add Assessment|Upload PDF|Download PDF/ })).not.toBeInTheDocument();
    list.mockResolvedValue([]);
    rerender(<ClinicalAssessmentsSection authId="43" />);
    expect(signal?.aborted).toBe(true);
    const late = new Uint8Array([37, 80, 68, 70, 45]);
    await act(async () => { pending.resolve(late); });
    expect(late.every((value) => value === 0)).toBe(true);
    expect(await screen.findByText(/No clinical assessments recorded/)).toBeVisible();
  });
  it("closes a pending PDF preview when the assessment tab becomes inactive", async () => {
    vi.stubGlobal("Worker", PreviewWorker);
    documents.mockResolvedValue([record]);
    const pending = deferred<Uint8Array>();
    fetchPdf.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<ClinicalAssessmentsSection authId="42" active />);
    fireEvent.click(await screen.findByRole("button", { name: "View PDF sample.pdf" }));
    await waitFor(() => expect(fetchPdf).toHaveBeenCalledTimes(1));
    const signal = fetchPdf.mock.calls[0][3];
    rerender(<ClinicalAssessmentsSection authId="42" active={false} />);
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const late = new Uint8Array([37, 80, 68, 70, 45]);
    await act(async () => { pending.resolve(late); });
    expect(late.every((value) => value === 0)).toBe(true);
    rerender(<ClinicalAssessmentsSection authId="42" active />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View PDF sample.pdf" })).toBeEnabled();
  });
  it("ignores late evidence metadata from a previous authorization", async () => {
    const pending = deferred<AssessmentDocumentRecord[]>();
    documents.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText("Checking documents...");
    const signal = documents.mock.calls[0][2];
    list.mockResolvedValue([]);
    rerender(<ClinicalAssessmentsSection authId="43" canManage />);
    expect(signal?.aborted).toBe(true);
    await act(async () => { pending.resolve([record]); });
    expect(await screen.findByText(/No clinical assessments recorded/)).toBeVisible();
    expect(screen.queryByText("sample.pdf")).not.toBeInTheDocument();
  });
  it("does not start a second write if management permission is removed during assessment creation", async () => {
    list.mockResolvedValueOnce([]);
    const pending = deferred<ClinicalAssessmentRecord>();
    create.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(/No clinical assessments recorded/);
    submit(fillAdd(pdf()));
    rerender(<ClinicalAssessmentsSection authId="42" canManage={false} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => { pending.resolve(assessment); });
    expect(upload).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("PDF was not uploaded");
  });
  it("keeps the selected file and draft when assessment creation is rejected", async () => {
    list.mockResolvedValue([]);
    create.mockRejectedValueOnce(new ClinicalAssessmentMutationError(422));
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(/No clinical assessments recorded/);
    const form = fillAdd(pdf());
    submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("The assessment was rejected");
    expect(form.getByLabelText("Instrument")).toHaveValue("PHQ-9");
    expect(upload).not.toHaveBeenCalled();
    expect(form.getByRole("button", { name: "Save assessment" })).toBeEnabled();
  });
  it("does not upload the PDF after navigating away during assessment creation", async () => {
    list.mockResolvedValue([]);
    const pending = deferred<ClinicalAssessmentRecord>();
    create.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(/No clinical assessments recorded/);
    submit(fillAdd(pdf()));
    rerender(<ClinicalAssessmentsSection authId="43" canManage />);
    await act(async () => { pending.resolve(assessment); });
    expect(upload).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("clears a selected PDF and saves the assessment without an attachment", async () => {
    list.mockResolvedValueOnce([]);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(/No clinical assessments recorded/);
    const form = fillAdd(pdf());
    fireEvent.click(form.getByRole("button", { name: "Clear selected PDF" }));
    submit(form);
    expect(await screen.findByText("No documentation attached")).toBeVisible();
    expect(create).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
  });
  it("closes PDF retrieval on a session warning and requires an explicit reopen after renewal", async () => {
    vi.stubGlobal("Worker", PreviewWorker);
    documents.mockResolvedValue([record]);
    const pending = deferred<Uint8Array>();
    fetchPdf.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<ClinicalAssessmentsSection authId="42" />);
    fireEvent.click(await screen.findByRole("button", { name: "View PDF sample.pdf" }));
    await waitFor(() => expect(fetchPdf).toHaveBeenCalledTimes(1));
    const signal = fetchPdf.mock.calls[0][3];
    rerender(<ClinicalAssessmentsSection authId="42" pdfViewingAllowed={false} />);
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View PDF sample.pdf" })).toBeDisabled();
    const late = new Uint8Array([37, 80, 68, 70, 45]);
    await act(async () => { pending.resolve(late); });
    expect(late.every((value) => value === 0)).toBe(true);
    rerender(<ClinicalAssessmentsSection authId="42" pdfViewingAllowed />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View PDF sample.pdf" })).toBeEnabled();
    expect(fetchPdf).toHaveBeenCalledTimes(1);
  });
});
