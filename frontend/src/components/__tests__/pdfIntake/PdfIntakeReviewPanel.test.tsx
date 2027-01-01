import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  previewPdfIntake,
  type PdfIntakeCandidate,
  type PdfIntakePreview,
} from "../../../api/pdfIntake";
import {
  DEFAULT_AUTH_FORM,
  useAuthorizationForm,
  type NewAuthFormState,
} from "../../../hooks/useAuthorizationForm";
import { PdfIntakeReviewPanel } from "../../PdfIntakeReviewPanel";
import { AddAuthorizationForm } from "../../AddAuthorizationForm";

vi.mock("../../../api/pdfIntake", () => ({ previewPdfIntake: vi.fn() }));

function candidate(value: string, needsReview = false): PdfIntakeCandidate {
  return {
    value,
    source: "embedded_text",
    confidence: needsReview ? "low" : "high",
    needs_review: needsReview,
  };
}

const preview: PdfIntakePreview = {
  template_id: "standard_vob_v1",
  template_matched: true,
  has_usable_text: true,
  client_name: candidate("Extracted Patient"),
  date_of_birth: candidate("2/29/2000"),
  facility: candidate(" test facility "),
  admit_date_range: candidate("3/6/2026 - 3/8/2026"),
  insurance: candidate("Other Payer", true),
  insurance_phone: candidate("555-999-0000"),
  authorization_phone: candidate("555-111-2222 ext. 9"),
  medical_member_id: candidate("MED-001"),
  medical_group_number: candidate("MED-GROUP"),
  behavioral_health_member_id: candidate("BH-001"),
  behavioral_health_group_number: candidate("BH-GROUP"),
};

const currentForm: NewAuthFormState = {
  ...DEFAULT_AUTH_FORM,
  clientName: "Existing Patient",
  memberId: "EXISTING-ID",
  groupNumber: "EXISTING-GROUP",
  insurance: "Test Payer",
  facility: "Test Facility",
  phoneNumber: "555-333-4444",
  phoneExtension: "42",
};
const facilities = ["Test Facility"];
const insurances = ["Test Payer", "Other Payer"];
function renderReview(overrides: Partial<PdfIntakePreview> = {}, registeredInsurances = insurances) {
  const onApply = vi.fn();
  const onCancel = vi.fn();
  const props = {
    preview: { ...preview, ...overrides },
    form: currentForm,
    registeredFacilities: facilities,
    registeredInsurances,
    onApply,
    onCancel,
  };
  return {
    ...render(<PdfIntakeReviewPanel {...props} />),
    props,
    onApply,
    onCancel,
  };
}

const applyButton = () =>
  screen.getByRole("button", { name: "Apply to authorization" });
const keep = (label: string) => fireEvent.click(screen.getByRole("button", { name: `Keep current ${label}` }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("PDF intake review", () => {
  it("prefills extracted fields and applies directly without extra confirmation", () => {
    const { onApply } = renderReview();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByLabelText("Client Name")).toHaveValue("Extracted Patient");
    expect(screen.getByLabelText("Insurance")).toHaveValue("Other Payer");
    expect(screen.getByLabelText("Admission Date")).toHaveValue("2026-03-06");
    expect(screen.getByText("Current: Existing Patient")).toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledOnce();
    expect(onApply).toHaveBeenCalledWith({ clientName: "Extracted Patient", dateOfBirth: "2000-02-29", facility: "Test Facility", admissionDate: "2026-03-06", insurance: "Other Payer", phoneNumber: "555-111-2222 ext. 9" });
  });

  it("labels OCR suggestions and leaves conflicting fields blank", () => {
    renderReview({
      client_name: { ...candidate("Scanned Patient", true), source: "ocr", ocr_pages: [2] },
      facility: null,
      conflicts: ["facility"],
      ocr_status: "limited",
    });
    expect(screen.getByLabelText("Client Name")).toHaveValue("Scanned Patient");
    expect(screen.getByText(/confidence from local OCR/)).toBeVisible();
    expect(screen.getByText(/OCR processed only the first eligible pages/)).toBeVisible();
    expect(screen.getByText(/Conflicting PDF and OCR values were withheld for: facility/)).toBeVisible();
    expect(screen.getByLabelText("Facility")).toHaveValue("");
  });

  it("applies edited values and preserves skipped fields", () => {
    const { onApply } = renderReview();
    change("Client Name", "Corrected Patient");
    expect(applyButton()).toBeEnabled();
    keep("Client Name");
    expect(applyButton()).toBeEnabled();
    change("Insurance", "Other Payer");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({ dateOfBirth: "2000-02-29", facility: "Test Facility", admissionDate: "2026-03-06", insurance: "Other Payer", phoneNumber: "555-111-2222 ext. 9" });
  });

  it("groups behavioral health on the left and medical on the right and imports one source only", () => {
    const { onApply } = renderReview();
    const bh = screen.getByRole("group", { name: "Behavioral health identifiers" });
    const med = screen.getByRole("group", { name: "Medical identifiers" });
    expect(bh.nextElementSibling).toBe(med);
    expect(within(bh).getByLabelText("Behavioral Health Member ID")).toHaveValue("BH-001");
    expect(within(bh).getByLabelText("Behavioral Health Group Number")).toHaveValue("BH-GROUP");
    expect(within(med).getByLabelText("Medical Member ID")).toBeDisabled();
    expect(within(med).getByLabelText("Medical Group Number")).toHaveValue("MED-GROUP");
    fireEvent.click(within(bh).getByRole("button", { name: "Use behavioral health identifiers" }));
    fireEvent.click(within(med).getByRole("button", { name: "Use medical identifiers" }));
    expect(applyButton()).toBeEnabled();
    expect(within(bh).getByLabelText("Behavioral Health Member ID")).toBeDisabled();
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ memberId: "MED-001", groupNumber: "MED-GROUP" }));
  });

  it("automatically selects the only complete identifier source when there is no competing coverage", () => {
    const { onApply } = renderReview({ medical_member_id: null, medical_group_number: null });
    expect(screen.getByRole("button", { name: "Use behavioral health identifiers" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ memberId: "BH-001", groupNumber: "BH-GROUP" }));
  });

  it("never offers unmatched or empty values as selectable registered options", () => {
    const { onApply } = renderReview({ facility: candidate("Unknown Facility"), insurance: candidate("Unknown Payer") });
    const facility = screen.getByLabelText("Facility") as HTMLSelectElement;
    const insurance = screen.getByLabelText("Insurance") as HTMLSelectElement;
    for (const select of [facility, insurance]) {
      expect(select).toHaveValue("");
      expect(select.options[0]).toBeDisabled();
      expect(select.options[0]).toHaveAttribute("hidden");
      expect(Array.from(select.options).filter((option) => !option.disabled).every((option) => !!option.value)).toBe(true);
    }
    expect(screen.queryByRole("option", { name: /Unmatched|Select registered option/ })).not.toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    change("Facility", "Test Facility");
    expect(Array.from(facility.options).every((option) => !!option.value)).toBe(true);
    keep("Insurance");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({ clientName: "Extracted Patient", dateOfBirth: "2000-02-29", facility: "Test Facility", admissionDate: "2026-03-06", phoneNumber: "555-111-2222 ext. 9" });
  });

  it("requires explicit acceptance of an unregistered name and preserves its value", () => {
    const { onApply } = renderReview({ facility: candidate("Unknown Facility") });
    expect(applyButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Use unregistered facility" }));
    expect(screen.getByLabelText("Facility")).toHaveValue("Unknown Facility");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ facility: "Unknown Facility" }));
  });

  it("replaces a misspelling only when the suggested registered name is accepted", () => {
    const { onApply } = renderReview({ facility: candidate("Test Facilty") });
    expect(applyButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, use Test Facility" }));
    expect(screen.getByLabelText("Facility")).toHaveValue("Test Facility");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ facility: "Test Facility" }));
  });

  it("requires confirmation before replacing an insurance abbreviation with its registered name", () => {
    const registered = "Example Blue Cross Blue Shield PA";
    const { onApply } = renderReview({ insurance: candidate("Example BCBS of PA") }, [registered]);
    expect(applyButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: `Yes, use ${registered}` }));
    expect(screen.getByLabelText("Insurance")).toHaveValue(registered);
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ insurance: registered }));
  });

  it("retains an insurance name when its suggested correction is rejected", () => {
    const { onApply } = renderReview({ insurance: candidate("Other Payre") });
    expect(applyButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "No, keep insurance" }));
    expect(screen.getByLabelText("Insurance")).toHaveValue("Other Payre");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ insurance: "Other Payre" }));
  });

  it("clears an unregistered-name confirmation when the preview changes", () => {
    const { props, rerender } = renderReview({ facility: candidate("Unknown Facility") });
    fireEvent.click(screen.getByRole("button", { name: "Use unregistered facility" }));
    expect(applyButton()).toBeEnabled();
    rerender(<PdfIntakeReviewPanel {...props} preview={{ ...props.preview }} />);
    expect(applyButton()).toBeDisabled();
    expect(screen.getByLabelText("Facility")).toHaveValue("");
  });

  it("prefills the first valid high-confidence admission date and permits correction", () => {
    const { onApply } = renderReview();
    expect(screen.getByLabelText("Facility")).toHaveValue("Test Facility");
    expect(screen.getByLabelText("Date of Birth")).toHaveValue("2000-02-29");
    expect(screen.getByLabelText("Admission Date")).toHaveValue("2026-03-06");
    change("Admission Date", "2026-03-07");
    expect(screen.getByLabelText("Admission Date")).toHaveValue("2026-03-07");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ admissionDate: "2026-03-07", facility: "Test Facility", dateOfBirth: "2000-02-29" }));
  });

  it("prefills a single high-confidence date and allows the user to skip it", () => {
    const { onApply } = renderReview({ admit_date_range: candidate("12/04/2026") });
    const date = screen.getByLabelText("Admission Date");
    expect(date).toHaveValue("2026-12-04");
    const card = date.closest("div")!;
    expect(card).not.toHaveClass("bg-[var(--cqf-warning-surface)]");
    expect(within(card).getByText("High confidence", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(/Admission and authorization start dates may differ/)).not.toBeInTheDocument();
    keep("Admission Date");
    fireEvent.click(applyButton());
    expect(onApply.mock.calls[0][0]).not.toHaveProperty("admissionDate");
  });

  it.each([
    { ...candidate("12/04/2026"), confidence: "medium" as const },
    { ...candidate("12/04/2026"), needs_review: true },
  ])("leaves uncertain authorization start dates for manual entry", (admit_date_range) => {
    renderReview({ admit_date_range });
    const date = screen.getByLabelText("Admission Date");
    expect(date).toHaveValue("");
    expect(date.closest("div")).toHaveClass("bg-[var(--cqf-warning-surface)]");
  });

  it("prefills and highlights low-confidence and conflicting values", () => {
    renderReview({ date_of_birth: null, client_name: candidate("Uncertain Patient", true), insurance: { ...candidate("Other Payer"), confidence: "medium", needs_review: true } });
    expect(screen.getByLabelText("Client Name")).toHaveValue("Uncertain Patient");
    expect(screen.getByLabelText("Date of Birth")).toHaveValue("");
    expect(screen.getByLabelText("Insurance")).toHaveValue("Other Payer");
    const card = screen.getByLabelText("Client Name").closest("div");
    expect(card).toHaveClass("bg-[var(--cqf-warning-surface)]");
    expect(within(card!).getByText("Needs review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Use extracted|Review changes/ })).not.toBeInTheDocument();
  });

  it("retains invalid extracted dates for review and blocks invalid proposed dates", () => {
    const { onApply } = renderReview({ date_of_birth: candidate("2/29/2025"), admit_date_range: candidate("2026-02-30 - 2026-03-06") });
    expect(screen.getByText("Extracted: 2/29/2025")).toBeInTheDocument();
    expect(screen.getByLabelText("Date of Birth")).toHaveValue("");
    expect(screen.getByLabelText("Admission Date")).toHaveValue("");
    change("Date of Birth", "2999-01-01");
    expect(screen.getByText("Date of birth cannot be in the future.")).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    change("Date of Birth", "2000-02-29");
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ dateOfBirth: "2000-02-29" }));
  });

  it("resets proposals when a different preview arrives", () => {
    const { rerender, props } = renderReview();
    rerender(<PdfIntakeReviewPanel {...props} preview={{ ...preview, client_name: candidate("New Patient") }} />);
    expect(screen.getByLabelText("Client Name")).toHaveValue("New Patient");
    expect(applyButton()).toBeEnabled();
  });

  it("shows updated current draft values without clearing proposals", () => {
    const { rerender, props } = renderReview();
    rerender(<PdfIntakeReviewPanel {...props} form={{ ...currentForm, clientName: "Revised Existing Patient" }} />);
    expect(screen.getByText("Current: Revised Existing Patient")).toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
    expect(screen.getByLabelText("Client Name")).toHaveValue("Extracted Patient");
  });

  it("supports manual review of unsupported templates and cancels without applying", () => {
    const { onApply, onCancel } = renderReview({ template_matched: false, has_usable_text: false, client_name: null });
    expect(screen.getByText(/did not match a supported template/)).toBeInTheDocument();
    expect(screen.getByText(/did not contain enough embedded text/)).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    change("Client Name", "Manually Verified Patient");
    fireEvent.click(screen.getByRole("button", { name: "Cancel PDF intake" }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe("PDF intake authorization integration", () => {
  it.each(["Other Payer", "Other Payre"])("preserves skipped fields and requires payer review when importing %s", async (payer) => {
    vi.mocked(previewPdfIntake).mockResolvedValueOnce({ ...preview, insurance: candidate(payer) });
    const onSubmit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault()
    );
    function Harness() {
      const { newAuthForm, handleNewAuthFieldChange } = useAuthorizationForm();
      return (
        <>
          <button
            type="button"
            onClick={() => {
              handleNewAuthFieldChange("clientName", "Existing Patient");
              handleNewAuthFieldChange("facility", "Test Facility");
              handleNewAuthFieldChange("insurance", "Test Payer");
              handleNewAuthFieldChange("memberId", "EXISTING-ID");
              handleNewAuthFieldChange("phoneNumber", "555-333-4444");
              handleNewAuthFieldChange("phoneExtension", "42");
            }}
          >
            Prepare synthetic draft
          </button>
          <AddAuthorizationForm
            form={newAuthForm}
            darkMode={false}
            isCreatingAuth={false}
            submitLabel="Save Changes"
            allowPdfIntake
            registeredFacilities={facilities}
            registeredInsurances={insurances}
            registeredWebPortals={[]}
            onFieldChange={handleNewAuthFieldChange}
            onSubmit={onSubmit}
            onCancel={() => {}}
          />
        </>
      );
    }
    render(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare synthetic draft" })
    );
    fireEvent.change(screen.getByLabelText("PDF file"), {
      target: {
        files: [
          new File(["%PDF-1.4"], "synthetic.pdf", { type: "application/pdf" }),
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review PDF" }));
    const review = within(
      await screen.findByRole("region", { name: "Review PDF intake" })
    );
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(review.getByRole("button", { name: "Keep current Client Name" }));
    if (payer === "Other Payer") {
      fireEvent.change(review.getByLabelText("Insurance"), { target: { value: payer } });
    } else {
      fireEvent.click(review.getByRole("button", { name: "No, keep insurance" }));
    }
    fireEvent.click(
      review.getByRole("button", { name: "Apply to authorization" })
    );
    expect(
      screen.queryByRole("region", { name: "Review PDF intake" })
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Client Name")).toHaveValue(
      "Existing Patient"
    );
    expect(screen.getByLabelText("Member ID")).toHaveValue("EXISTING-ID");
    expect(screen.getByLabelText("Insurance")).toHaveValue(payer);
    expect(screen.getByLabelText("Phone Number")).toHaveValue("555-111-2222");
    expect(screen.getByLabelText("Extension")).toHaveValue("9");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
