import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type SubmitEvent } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  previewPdfIntake,
  type PdfIntakePreview,
} from "../../../api/pdfIntake";
import { DEFAULT_AUTH_FORM } from "../../../hooks/useAuthorizationForm";
import { AddAuthorizationForm } from "../../AddAuthorizationForm";

vi.mock("../../../api/pdfIntake", () => ({ previewPdfIntake: vi.fn() }));

const preview: PdfIntakePreview = {
  template_id: "standard_vob_v1",
  template_matched: true,
  has_usable_text: true,
  client_name: {
    value: "Extracted Patient",
    source: "embedded_text",
    confidence: "high",
    needs_review: false,
  },
  facility: null,
  date_of_birth: null,
  admit_date_range: null,
  insurance: null,
  insurance_phone: null,
  authorization_phone: null,
  medical_member_id: null,
  medical_group_number: null,
  behavioral_health_member_id: null,
  behavioral_health_group_number: null,
};

function renderForm(isCreatingAuth = false) {
  const onSubmit = vi.fn((event: SubmitEvent<HTMLFormElement>) =>
    event.preventDefault()
  );
  function Harness({ allowed }: { allowed: boolean }) {
    const [form, setForm] = useState({
      ...DEFAULT_AUTH_FORM,
      clientName: "Synthetic Patient",
      facility: "Test Facility",
      insurance: "Test Payer",
    });
    return (
      <AddAuthorizationForm
        form={form}
        darkMode={false}
        isCreatingAuth={isCreatingAuth}
        submitLabel="Save Changes"
        allowPdfIntake={allowed}
        registeredFacilities={["Test Facility"]}
        registeredInsurances={["Test Payer"]}
        registeredWebPortals={[]}
        onFieldChange={(field, value) =>
          setForm((current) => ({ ...current, [field]: value }))
        }
        onSubmit={onSubmit}
        onCancel={() => {}}
      />
    );
  }
  const view = render(<Harness allowed />);
  return { onSubmit, setAllowed: (allowed: boolean) => view.rerender(<Harness allowed={allowed} />) };
}

const selectFile = (file: File) =>
  fireEvent.change(screen.getByLabelText("PDF file"), {
    target: { files: [file] },
  });
const selectValidPdf = () =>
  selectFile(
    new File(["%PDF-1.4"], "synthetic.pdf", { type: "application/pdf" })
  );
const saveButton = () => screen.getByRole("button", { name: "Save Changes" });
const reviewButton = () => screen.getByRole("button", { name: "Review PDF" });

beforeEach(() => {
  vi.mocked(previewPdfIntake).mockReset();
});

describe("PDF intake file selection", () => {
  it.each([
    [
      "non-PDF",
      () => new File(["text"], "synthetic.txt", { type: "text/plain" }),
      "Select a PDF file.",
    ],
    [
      "empty",
      () => new File([], "synthetic.pdf", { type: "application/pdf" }),
      "The selected PDF is empty.",
    ],
    [
      "oversized",
      () =>
        new File([new Uint8Array(10 * 1024 * 1024 + 1)], "synthetic.pdf", {
          type: "application/pdf",
        }),
      "The selected PDF exceeds the 10 MiB file size limit.",
    ],
  ] as const)(
    "rejects a %s file before requesting extraction",
    (_, makeFile, message) => {
      renderForm();
      selectFile(makeFile());
      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(screen.getByLabelText("PDF file")).toHaveAccessibleDescription(
        message
      );
      expect(reviewButton()).toBeDisabled();
      expect(saveButton()).toBeEnabled();
      expect(previewPdfIntake).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Clear" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    }
  );

  it("accepts the exact size limit with an uppercase PDF extension and no MIME type", () => {
    const { onSubmit } = renderForm();
    selectFile(new File([new Uint8Array(10 * 1024 * 1024)], "synthetic.PDF"));
    expect(screen.getByText("synthetic.PDF")).toBeInTheDocument();
    expect(screen.getByText("10.00 MiB")).toBeInTheDocument();
    expect(reviewButton()).toBeEnabled();
    expect(saveButton()).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText("synthetic.PDF")).not.toBeInTheDocument();
    expect(reviewButton()).toBeDisabled();
    expect(saveButton()).toBeEnabled();
  });

  it("shows processing and review states and permits cancellation without applying values", async () => {
    let resolve!: (value: PdfIntakePreview) => void;
    vi.mocked(previewPdfIntake).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );
    renderForm();
    selectValidPdf();
    fireEvent.click(reviewButton());
    expect(
      screen.getByRole("button", { name: "Processing..." })
    ).toBeDisabled();
    expect(screen.getByLabelText("PDF file")).toBeDisabled();
    expect(saveButton()).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Cancel extraction" })
    ).toBeEnabled();
    await act(async () => resolve(preview));
    const review = await screen.findByRole("region", {
      name: "Review PDF intake",
    });
    expect(screen.getByText(/Extraction finished/)).toBeInTheDocument();
    expect(screen.getByLabelText("PDF file")).toBeDisabled();
    expect(screen.queryByText("synthetic.pdf")).not.toBeInTheDocument();
    fireEvent.click(
      within(review).getByRole("button", { name: "Cancel PDF intake" })
    );
    expect(
      screen.queryByRole("region", { name: "Review PDF intake" })
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Client Name")).toHaveValue(
      "Synthetic Patient"
    );
    expect(saveButton()).toBeEnabled();
  });

  it("cancels an active extraction and ignores its late result", async () => {
    let resolve!: (value: PdfIntakePreview) => void;

    vi.mocked(previewPdfIntake).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );

    renderForm();
    selectValidPdf();
    fireEvent.click(reviewButton());

    const signal = vi.mocked(previewPdfIntake).mock.calls[0][1];

    fireEvent.click(screen.getByRole("button", { name: "Cancel extraction" }));

    expect(signal?.aborted).toBe(true);
    expect(saveButton()).toBeEnabled();
    expect(screen.getByLabelText("PDF file")).toBeEnabled();

    await act(async () => resolve(preview));

    expect(
      screen.queryByRole("region", { name: "Review PDF intake" })
    ).not.toBeInTheDocument();

    expect(screen.getByLabelText("Client Name")).toHaveValue(
      "Synthetic Patient"
    );

    expect(saveButton()).toBeEnabled();
  });

  it("retains the selected file for retry and announces review completion without saving", async () => {
    vi.mocked(previewPdfIntake).mockRejectedValueOnce(
      new Error("PDF preview capacity is temporarily unavailable.")
    );
    vi.mocked(previewPdfIntake).mockResolvedValueOnce(preview);
    const { onSubmit } = renderForm();
    selectValidPdf();
    fireEvent.click(reviewButton());
    const retry = await screen.findByRole("button", { name: "Retry PDF" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "PDF preview capacity is temporarily unavailable."
    );
    expect(screen.getByText("synthetic.pdf")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    fireEvent.click(retry);
    const review = within(
      await screen.findByRole("region", { name: "Review PDF intake" })
    );
    expect(vi.mocked(previewPdfIntake).mock.calls[1][0]).toBe(
      vi.mocked(previewPdfIntake).mock.calls[0][0]
    );
    fireEvent.click(
      review.getByRole("button", { name: "Apply to authorization" })
    );
    expect(
      screen.getByText(/No authorization has been saved by PDF intake/)
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Client Name")).toHaveValue(
      "Extracted Patient"
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();
    selectValidPdf();
    expect(
      screen.queryByText(/No authorization has been saved by PDF intake/)
    ).not.toBeInTheDocument();
  });

  it("allows clearing a failed extraction and continuing manually", async () => {
    vi.mocked(previewPdfIntake).mockRejectedValueOnce(
      new Error("The uploaded PDF could not be read.")
    );
    renderForm();
    selectValidPdf();
    fireEvent.click(reviewButton());
    await screen.findByRole("button", { name: "Retry PDF" });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("synthetic.pdf")).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
    expect(reviewButton()).toBeDisabled();
  });

  it("disables PDF selection while saving an authorization", () => {
    renderForm(true);
    expect(screen.getByLabelText("PDF file")).toBeDisabled();
    expect(reviewButton()).toBeDisabled();
    expect(previewPdfIntake).not.toHaveBeenCalled();
  });

  it("clears active extraction on access loss while preserving the manual draft", async () => {
    let resolve!: (value: PdfIntakePreview) => void;
    vi.mocked(previewPdfIntake).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const { setAllowed } = renderForm();
    selectValidPdf();
    fireEvent.click(reviewButton());
    const signal = vi.mocked(previewPdfIntake).mock.calls[0][1];
    setAllowed(false);
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByLabelText("PDF file")).not.toBeInTheDocument();
    await act(async () => resolve(preview));
    setAllowed(true);
    expect(screen.queryByRole("region", { name: "Review PDF intake" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Client Name")).toHaveValue("Synthetic Patient");
    expect(reviewButton()).toBeDisabled();
    expect(saveButton()).toBeEnabled();
  });

  it("requires a fresh upload when access is restored during review", async () => {
    vi.mocked(previewPdfIntake).mockResolvedValueOnce(preview);
    const { setAllowed, onSubmit } = renderForm();
    selectValidPdf();
    fireEvent.click(reviewButton());
    await screen.findByRole("region", { name: "Review PDF intake" });
    setAllowed(false);
    setAllowed(true);
    expect(screen.queryByRole("region", { name: "Review PDF intake" })).not.toBeInTheDocument();
    expect(reviewButton()).toBeDisabled();
    expect(screen.getByLabelText("Client Name")).toHaveValue("Synthetic Patient");
    expect(onSubmit).not.toHaveBeenCalled();
  });

});
