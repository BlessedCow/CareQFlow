import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthEvent } from "../../api/authEvents";
import {
  fetchClinicalAssessments,
  createClinicalAssessment,
  updateClinicalAssessment,
  deleteClinicalAssessment,
  ClinicalAssessmentMutationError,
  type ClinicalAssessmentRecord,
} from "../../api/clinicalAssessments";
import {
  fetchAssessmentDocuments,
  uploadAssessmentDocument,
} from "../../api/assessmentDocuments";
import { ClinicalAssessmentsSection } from "../authorizations/ClinicalAssessmentsSection";

vi.mock("../../api/clinicalAssessments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/clinicalAssessments")>()),
  fetchClinicalAssessments: vi.fn(),
  createClinicalAssessment: vi.fn(),
  updateClinicalAssessment: vi.fn(),
  deleteClinicalAssessment: vi.fn(),
}));

vi.mock("../../api/clinicalAssessmentCatalog", () => ({
  fetchClinicalAssessmentCatalog: vi.fn(async () => []),
}));

vi.mock("../../api/assessmentDocuments", () => ({
  fetchAssessmentDocuments: vi.fn(),
  uploadAssessmentDocument: vi.fn(),
  downloadAssessmentDocument: vi.fn(),
  deleteAssessmentDocument: vi.fn(),
}));

const record: ClinicalAssessmentRecord = {
  id: 1,
  auth_id: 42,
  auth_event_id: 12,
  instrument: "PHQ-9",
  score: 0,
  assessed_at: "2026-12-01",
  loc: "RTC",
  source: "manual",
  created_at: "2026-12-01T09:00:00+00:00",
  updated_at: "2026-12-01T09:00:00+00:00",
};
const event: AuthEvent = {
  id: 12,
  authId: 42,
  eventType: "Initial Authorization",
  eventDate: "2026-12-01",
  eventTime: "09:00",
  outcome: "Approved",
  notes: "",
  requestedDays: 14,
  approvedDays: 14,
  authStartDate: "",
  authEndDate: "",
  reviewDueDate: "",
  createdAt: "",
  updatedAt: "",
};
const mockList = vi.mocked(fetchClinicalAssessments);
const mockCreate = vi.mocked(createClinicalAssessment);
const mockUpdate = vi.mocked(updateClinicalAssessment);
const mockDelete = vi.mocked(deleteClinicalAssessment);

function openEditor() {
  fireEvent.click(screen.getByRole("button", { name: "Add Assessment" }));
  return within(
    screen.getByRole("form", { name: "Record clinical assessment" })
  );
}
function fillEditor() {
  const form = openEditor();
  fireEvent.change(form.getByLabelText("Instrument"), {
    target: { value: "PHQ-9" },
  });
  fireEvent.change(form.getByLabelText("Score"), { target: { value: "0" } });
  fireEvent.change(form.getByLabelText("Assessed at"), {
    target: { value: "12012026" },
  });
  return form;
}

describe("Clinical assessment management", () => {
  beforeEach(() => {
    vi.mocked(fetchAssessmentDocuments).mockReset().mockResolvedValue([]);
    vi.mocked(uploadAssessmentDocument).mockReset();
    mockList.mockReset().mockResolvedValue([]);
    mockCreate.mockReset().mockResolvedValue(record);
    mockUpdate.mockReset().mockResolvedValue(record);
    mockDelete.mockReset().mockResolvedValue(undefined);
  });

  it("uses the document metadata returned with assessment history without extra requests", async () => {
    mockList.mockResolvedValue([{ ...record, documents: [] }, { ...record, id: 2, documents: [] }]);
    render(<ClinicalAssessmentsSection authId="42" canManage events={[]} />);
    await screen.findByRole("table");
    expect(fetchAssessmentDocuments).not.toHaveBeenCalled();
  });

  it("records zero and links only events belonging to the authorization, then refreshes", async () => {
    mockList.mockResolvedValueOnce([]).mockResolvedValueOnce([record]);
    render(
      <ClinicalAssessmentsSection
        authId="42"
        canManage
        events={[event, { ...event, id: 99, authId: 99 }]}
      />
    );
    await screen.findByText(
      "No clinical assessments recorded for this authorization."
    );
    const form = fillEditor();
    expect(form.getByLabelText("Assessed at")).toHaveValue("12/01/2026");
    expect(form.getByLabelText("Assessed at")).toHaveAttribute(
      "placeholder",
      "__/__/____"
    );
    expect(form.queryByLabelText("Source")).not.toBeInTheDocument();
    expect(
      form.queryByRole("option", { name: /Event #99/ })
    ).not.toBeInTheDocument();
    fireEvent.change(form.getByLabelText("Timeline event (optional)"), {
      target: { value: "12" },
    });
    fireEvent.change(form.getByLabelText("Level of care (optional)"), {
      target: { value: "RTC" },
    });
    fireEvent.click(form.getByRole("button", { name: "Save assessment" }));
    expect(mockCreate).toHaveBeenCalledWith("42", {
      instrument: "PHQ-9",
      score: 0,
      assessed_at: "2026-12-01",
      loc: "RTC",
      source: "manual",
      auth_event_id: 12,
    });
    expect(await screen.findByRole("row", { name: /PHQ-9/ })).toBeVisible();
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it("edits an assessment and preserves its original timestamp while clearing optional fields", async () => {
    const original = {
      ...record,
      assessed_at: "2026-12-01T09:30:15-08:00",
      source: "imported",
    };
    mockList.mockResolvedValue([original]);
    render(
      <ClinicalAssessmentsSection authId="42" canManage events={[event]} />
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Correct details for assessment #1/,
      })
    );
    const form = within(
      screen.getByRole("form", { name: "Edit clinical assessment" })
    );
    expect(form.getByLabelText("Assessed at")).toHaveValue("12/01/2026");
    expect(form.queryByLabelText("Source")).not.toBeInTheDocument();
    expect(form.getByLabelText("Score")).toHaveValue(0);
    fireEvent.change(form.getByLabelText("Score"), {
      target: { value: "2.5" },
    });
    fireEvent.change(form.getByLabelText("Level of care (optional)"), {
      target: { value: "" },
    });
    fireEvent.change(form.getByLabelText("Timeline event (optional)"), {
      target: { value: "" },
    });
    fireEvent.click(form.getByRole("button", { name: "Save assessment" }));
    expect(mockUpdate).toHaveBeenCalledWith("42", 1, {
      instrument: "PHQ-9",
      score: 2.5,
      assessed_at: original.assessed_at,
      loc: null,
      source: "imported",
      auth_event_id: null,
    });
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it("requires deletion confirmation and does not delete when cancelled", async () => {
    mockList.mockResolvedValueOnce([record]).mockResolvedValueOnce([]);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText("No documentation attached");
    fireEvent.click(
      screen.getByRole("button", { name: "Delete assessment #1" })
    );
    expect(mockDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel deletion" }));
    expect(mockDelete).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Delete assessment #1" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm delete assessment" })
    );
    expect(mockDelete).toHaveBeenCalledExactlyOnceWith("42", 1);
    expect(
      await screen.findByText(
        "No clinical assessments recorded for this authorization."
      )
    ).toBeVisible();
  });

  it("retains a draft after a validation rejection and permits cancellation", async () => {
    mockCreate.mockRejectedValueOnce(new ClinicalAssessmentMutationError(400));
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(
      "No clinical assessments recorded for this authorization."
    );
    const form = fillEditor();
    fireEvent.click(form.getByRole("button", { name: "Save assessment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The assessment was rejected."
    );
    expect(form.getByLabelText("Instrument")).toHaveValue("PHQ-9");
    expect(form.getByRole("button", { name: "Save assessment" })).toBeEnabled();
    fireEvent.click(form.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it("blocks further writes after an uncertain outcome until the list is refreshed", async () => {
    mockCreate.mockRejectedValueOnce(new Error("Network failure"));
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(
      "No clinical assessments recorded for this authorization."
    );
    fireEvent.click(
      fillEditor().getByRole("button", { name: "Save assessment" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Refresh assessments before making another change."
    );
    expect(
      screen.getByRole("button", { name: "Add Assessment" })
    ).toBeDisabled();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh assessments" })
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add Assessment" })
      ).toBeEnabled()
    );
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("disables other actions during a write and ignores completion after switching records", async () => {
    let resolveWrite!: (value: ClinicalAssessmentRecord) => void;
    const pendingWrite = new Promise<ClinicalAssessmentRecord>((resolve) => {
      resolveWrite = resolve;
    });
    mockCreate.mockReturnValueOnce(pendingWrite);
    const { rerender } = render(
      <ClinicalAssessmentsSection authId="42" canManage />
    );
    await screen.findByText(
      "No clinical assessments recorded for this authorization."
    );
    const form = fillEditor();
    fireEvent.click(form.getByRole("button", { name: "Save assessment" }));
    expect(form.getByRole("button", { name: "Saving..." })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Refresh assessments" })
    ).toBeDisabled();
    fireEvent.submit(screen.getByRole("form"));
    expect(mockCreate).toHaveBeenCalledTimes(1);
    rerender(<ClinicalAssessmentsSection authId="43" canManage />);
    await screen.findByText(
      "No clinical assessments recorded for this authorization."
    );
    await act(async () => {
      resolveWrite(record);
      await pendingWrite;
    });
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(mockList).toHaveBeenLastCalledWith("43", expect.any(AbortSignal));
  });

  it("shows assessment checks in read-only history", async () => {
    mockList.mockResolvedValue([{ ...record, quality_issues: ["Possible duplicate assessment"] }]);
    render(<ClinicalAssessmentsSection authId="42" canManage={false} />);
    fireEvent.click(await screen.findByText("Data quality checks (1)"));
    expect(screen.getByText("Possible duplicate assessment")).toBeVisible();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("removes modification controls and an open draft when management permission is removed", async () => {
    mockList.mockResolvedValue([record]);
    const { rerender } = render(
      <ClinicalAssessmentsSection authId="42" canManage />
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Correct details for assessment #1/,
      })
    );
    expect(screen.getByRole("form")).toBeVisible();
    rerender(<ClinicalAssessmentsSection authId="42" canManage={false} />);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add Assessment" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete assessment|Upload PDF/ })
    ).not.toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole("row", { name: /PHQ-9/ })).toBeVisible();
  });

  it("rejects impossible dates and accepts a valid leap day", async () => {
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    await screen.findByText(
      "No clinical assessments recorded for this authorization."
    );
    const form = fillEditor();
    const date = form.getByLabelText("Assessed at");
    for (const invalid of [
      "02/29/2025",
      "04/31/2026",
      "13/01/2026",
      "01/01/0000",
      "12/01/202",
    ]) {
      fireEvent.change(date, { target: { value: invalid } });
      fireEvent.click(form.getByRole("button", { name: "Save assessment" }));
      expect(form.getByRole("alert")).toHaveTextContent(
        "Enter a valid assessment date in MM/DD/YYYY format."
      );
      expect(mockCreate).not.toHaveBeenCalled();
    }
    fireEvent.change(date, { target: { value: "02292024" } });
    expect(date).toHaveValue("02/29/2024");
    fireEvent.click(form.getByRole("button", { name: "Save assessment" }));
    expect(mockCreate).toHaveBeenCalledWith(
      "42",
      expect.objectContaining({ assessed_at: "2024-02-29" })
    );
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it("records a corrected assessment date without inventing a time", async () => {
    mockList.mockResolvedValue([
      { ...record, assessed_at: "2026-12-01T09:30:15-08:00" },
    ]);
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Correct details for assessment #1/,
      })
    );
    const form = within(
      screen.getByRole("form", { name: "Edit clinical assessment" })
    );
    fireEvent.change(form.getByLabelText("Assessed at"), {
      target: { value: "12/02/2026" },
    });
    fireEvent.click(form.getByRole("button", { name: "Save assessment" }));
    expect(mockUpdate).toHaveBeenCalledWith(
      "42",
      1,
      expect.objectContaining({ assessed_at: "2026-12-02" })
    );
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it("opens the Add Assessment dialog and restores focus after Escape", async () => {
    render(<ClinicalAssessmentsSection authId="42" canManage />);
    const add = await screen.findByRole("button", { name: "Add Assessment" });
    add.focus();
    fireEvent.click(add);
    const dialog = screen.getByRole("dialog", { name: "Add Assessment" });
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(add).toHaveFocus();
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
