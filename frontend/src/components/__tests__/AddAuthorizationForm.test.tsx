import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type SubmitEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AUTH_FORM,
  type NewAuthFormState,
} from "../../hooks/useAuthorizationForm";
import { AddAuthorizationForm } from "../AddAuthorizationForm";

function renderForm(
  overrides: Partial<NewAuthFormState> = {},
  options: { allowPdfIntake?: boolean; isCreatingAuth?: boolean; registeredInsurances?: string[] } = {}
) {
  const onSubmit = vi.fn((event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
  });
  const onCancel = vi.fn();

  function Harness() {
    const [form, setForm] = useState({
      ...DEFAULT_AUTH_FORM,
      clientName: "Synthetic Patient",
      facility: "Test Facility",
      insurance: "Test Payer",
      webPortal: "Test Portal",
      ...overrides,
    });

    return (
      <AddAuthorizationForm
        form={form}
        darkMode={false}
        isCreatingAuth={options.isCreatingAuth ?? false}
        submitLabel="Save Changes"
        allowPdfIntake={options.allowPdfIntake ?? false}
        registeredFacilities={["Test Facility"]}
        registeredInsurances={options.registeredInsurances ?? ["Test Payer", "Other Payer"]}
        registeredWebPortals={["Test Portal"]}
        onFieldChange={(field, value) => {
          setForm((current) => ({ ...current, [field]: value }));
        }}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );
  }

  render(<Harness />);
  return { onSubmit, onCancel };
}

describe("AddAuthorizationForm", () => {
  it("groups existing fields into named sections and submits the form", () => {
    const { onSubmit } = renderForm();
    const patient = within(
      screen.getByRole("region", { name: "Patient information" })
    );
    const insurance = within(
      screen.getByRole("region", { name: "Insurance information" })
    );
    const treatment = within(
      screen.getByRole("region", { name: "Treatment and authorization" })
    );
    expect(patient.getByLabelText("Client Name")).toHaveValue(
      "Synthetic Patient"
    );
    expect(insurance.getByLabelText("Insurance")).toHaveValue("Test Payer");
    expect(treatment.getByLabelText("Facility")).toHaveValue("Test Facility");
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("keeps LOC and authorization type controls out of stretched implicit labels", () => {
    renderForm();
    for (const name of ["LOC", "Auth Type"]) {
      const select = screen.getByRole("combobox", { name });
      expect(select.closest("label")).toBeNull();
      expect(select).toHaveAccessibleName(name);
    }
  });

  it("associates validation errors with their fields and permits correction", () => {
    const { onSubmit } = renderForm({ clientName: "" });
    const name = screen.getByLabelText("Client Name");
    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Patient name is required.");
    fireEvent.change(name, { target: { value: "Synthetic Patient" } });
    expect(name).toHaveAttribute("aria-invalid", "false");
    expect(name).not.toHaveAttribute("aria-describedby");
    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("blocks fractional and negative day counts with accessible errors", () => {
    const { onSubmit } = renderForm({
      requestedDays: "1.5",
      approvedDays: "-1",
    });
    const form = screen.getByRole("form", { name: "Authorization form" });
    const requested = screen.getByLabelText("Days Requested");
    const approved = screen.getByLabelText("Days Approved");
    fireEvent.submit(form);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(requested).toHaveAttribute("aria-invalid", "true");
    expect(approved).toHaveAccessibleDescription(/non-negative whole number/);
    fireEvent.change(requested, { target: { value: "5" } });
    fireEvent.change(approved, { target: { value: "0" } });
    fireEvent.submit(form);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("preserves conditional submission controls and their draft values", () => {
    renderForm();
    const method = screen.getByLabelText("Submission Method");
    expect(screen.getByLabelText("Portal")).toHaveValue("Test Portal");
    fireEvent.change(method, { target: { value: "Live Call" } });
    expect(screen.queryByLabelText("Portal")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Phone Number"), {
      target: { value: "5551234567" },
    });
    expect(screen.getByLabelText("Phone Number")).toHaveValue("555-123-4567");
    fireEvent.change(method, { target: { value: "Fax" } });
    expect(screen.getByLabelText("Fax Number")).toBeInTheDocument();
    expect(screen.queryByLabelText("Phone Number")).not.toBeInTheDocument();
    fireEvent.change(method, { target: { value: "Voicemail" } });
    expect(screen.getByLabelText("Phone Number")).toHaveValue("555-123-4567");
  });

  it("preserves care manager notes when collapsed and reopened", () => {
    renderForm({ hasCareManager: true, careManagerContactType: "Phone" });
    fireEvent.change(screen.getByLabelText("Care Manager Notes"), {
      target: { value: "Synthetic follow-up note" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Hide Notes" }));
    expect(
      screen.queryByLabelText("Care Manager Notes")
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show Notes" }));
    expect(screen.getByLabelText("Care Manager Notes")).toHaveValue(
      "Synthetic follow-up note"
    );
  });

  it("retains PDF intake visibility and saving state", () => {
    const { onCancel } = renderForm(
      {},
      { allowPdfIntake: true, isCreatingAuth: true }
    );
    expect(screen.getByLabelText("PDF file")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review PDF" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("preserves existing values absent from current selection options", () => {
    const { onSubmit } = renderForm({
      facility: "Previous Facility",
      insurance: "Previous Payer",
      webPortal: "Previous Portal",
      authType: "Concurrent",
      status: "Appealed",
      loc: "OP",
    });

    expect(screen.getByLabelText("Facility")).toHaveValue("Previous Facility");

    expect(screen.getByLabelText("Insurance")).toHaveValue("Previous Payer");

    expect(screen.getByLabelText("Portal")).toHaveValue("Previous Portal");

    expect(screen.getByLabelText("Auth Type")).toHaveValue("Concurrent");

    expect(screen.getByLabelText("Status")).toHaveValue("Appealed");

    expect(screen.getByLabelText("LOC")).toHaveValue("OP");

    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("does not visually select values for empty dropdown fields", () => {
    renderForm({
      facility: "",
      insurance: "",
      webPortal: "",
      hasCareManager: true,
      careManagerContactType: "",
    });

    expect(screen.getByLabelText("Facility")).toHaveValue("");
    expect(screen.getByLabelText("Insurance")).toHaveValue("");
    expect(screen.getByLabelText("Portal")).toHaveValue("");

    expect(screen.getByLabelText("Preferred Contact Method")).toHaveValue("");

    expect(
      screen.queryByLabelText("Care Manager Phone")
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Preferred Contact Method"), {
      target: { value: "Phone" },
    });

    expect(screen.getByLabelText("Care Manager Phone")).toBeInTheDocument();
  });

  it("displays existing fax numbers as independent editable fields", () => {
    renderForm({
      submissionMethod: "Fax",
      faxNumber: "555-111-2222",
      faxNumbers: "555-333-4444",
    });

    const primary = screen.getByLabelText("Fax Number");
    const additional = screen.getByLabelText("Additional Fax Numbers");

    expect(primary).toHaveValue("555-111-2222");
    expect(additional).toHaveValue("555-333-4444");

    fireEvent.change(primary, {
      target: { value: "5559998888" },
    });

    expect(primary).toHaveValue("555-999-8888");
    expect(additional).toHaveValue("555-333-4444");
  });

  it("preserves editable legacy care manager details across checkbox changes", () => {
    renderForm({
      hasCareManager: true,
      legacyCareManagerDetails: "Original contact information",
    });

    const checkbox = screen.getByRole("checkbox", {
      name: "Add Care Team / Care Manager details",
    });

    expect(
      screen.queryByLabelText("Care Manager Name")
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Saved Care Manager Details"), {
      target: { value: "Updated contact information" },
    });

    fireEvent.click(checkbox);

    expect(
      screen.queryByLabelText("Saved Care Manager Details")
    ).not.toBeInTheDocument();

    fireEvent.click(checkbox);

    expect(screen.getByLabelText("Saved Care Manager Details")).toHaveValue(
      "Updated contact information"
    );
  });

  it("requires payer review before saving existing coverage and contact information", () => {
    const { onSubmit } = renderForm({
      insurancePlan: "Test PPO",
      memberId: "SYNTHETIC-001",
      phoneNumber: "555-111-2222",
      phoneExtension: "42",
      faxNumber: "555-333-4444",
      faxNumbers: "555-777-8888",
    });

    fireEvent.change(screen.getByLabelText("Insurance"), {
      target: { value: "Other Payer" },
    });

    expect(screen.getByText(/Insurance changed. Review/)).toBeInTheDocument();

    expect(screen.getByLabelText("Phone Number")).toHaveValue("555-111-2222");

    expect(screen.getByLabelText("Extension")).toHaveValue("42");

    expect(screen.getByLabelText("Fax Number")).toHaveValue("555-333-4444");

    expect(screen.getByLabelText("Additional Fax Numbers")).toHaveValue(
      "555-777-8888"
    );

    expect(screen.getByLabelText("Portal")).toHaveValue("Test Portal");

    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();

    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));

    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirm payer details reviewed",
      })
    );

    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("clears payer contacts without deleting coverage or care manager details", () => {
    renderForm({
      insurancePlan: "Test PPO",
      memberId: "SYNTHETIC-001",
      groupNumber: "TEST-GROUP",
      authNumber: "TEST-REFERENCE",
      phoneNumber: "555-111-2222",
      phoneExtension: "42",
      faxNumber: "555-333-4444",
      faxNumbers: "555-777-8888",
      hasCareManager: true,
      careManagerName: "Synthetic Contact",
      careManagerNotes: "Retain existing notes",
    });

    fireEvent.change(screen.getByLabelText("Insurance"), {
      target: { value: "Other Payer" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Clear payer contact fields",
      })
    );

    for (const label of [
      "Phone Number",
      "Extension",
      "Fax Number",
      "Additional Fax Numbers",
      "Portal",
    ]) {
      expect(screen.getByLabelText(label)).toHaveValue("");
    }

    expect(screen.getByLabelText("Insurance Plan")).toHaveValue("Test PPO");

    expect(screen.getByLabelText("Member ID")).toHaveValue("SYNTHETIC-001");

    expect(screen.getByLabelText("Group Number")).toHaveValue("TEST-GROUP");

    expect(screen.getByLabelText("Payer Auth / Reference Number")).toHaveValue(
      "TEST-REFERENCE"
    );

    expect(screen.getByLabelText("Care Manager Name")).toHaveValue(
      "Synthetic Contact"
    );

    expect(screen.getByLabelText("Care Manager Notes")).toHaveValue(
      "Retain existing notes"
    );

    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  });

  it("allows reviewing hidden contact fields without changing the submission method", () => {
    renderForm({
      submissionMethod: "Web Portal",
      phoneNumber: "555-111-2222",
      faxNumber: "555-333-4444",
    });

    expect(screen.queryByLabelText("Phone Number")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Show all contact fields",
      })
    );

    expect(screen.getByLabelText("Phone Number")).toHaveValue("555-111-2222");

    expect(screen.getByLabelText("Fax Number")).toHaveValue("555-333-4444");

    expect(screen.getByLabelText("Submission Method")).toHaveValue(
      "Web Portal"
    );

    expect(screen.queryByLabelText("Portal Link")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Show submission method fields",
      })
    );

    expect(screen.queryByLabelText("Phone Number")).not.toBeInTheDocument();
  });

  it("requires a decision before saving a custom facility name", () => {
    const { onSubmit } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Enter another facility" }));
    fireEvent.change(screen.getByLabelText("Custom facility name"), {
      target: { value: "Test Facilty" },
    });
    expect(screen.getByLabelText("Facility")).toHaveValue("Test Facility");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, use Test Facility" }));
    expect(screen.getByLabelText("Facility")).toHaveValue("Test Facility");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("keeps a rejected spelling suggestion without registering it", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Enter another facility" }));
    fireEvent.change(screen.getByLabelText("Custom facility name"), {
      target: { value: "Test Facilty" },
    });
    fireEvent.click(screen.getByRole("button", { name: "No, keep facility" }));
    expect(screen.getByLabelText("Facility")).toHaveValue("Test Facilty");
    expect(screen.getByText("Current facility is not registered in Settings.")).toBeInTheDocument();
  });

  it("suggests a registered insurance abbreviation and still requires payer review", () => {
    const registered = "Example BCBS of PA";
    renderForm({}, { registeredInsurances: ["Test Payer", registered] });
    fireEvent.click(screen.getByRole("button", { name: "Enter another insurance" }));
    fireEvent.change(screen.getByLabelText("Custom insurance name"), {
      target: { value: "Example Blue Cross Blue Shield PA" },
    });
    fireEvent.click(screen.getByRole("button", { name: `Yes, use ${registered}` }));
    expect(screen.getByLabelText("Insurance")).toHaveValue(registered);
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Confirm payer details reviewed" })).toHaveClass("border-transparent");
  });

  it("requires payer review after explicitly choosing a new insurance name", () => {
    const { onSubmit } = renderForm({ memberId: "SYNTHETIC-001" });
    fireEvent.click(screen.getByRole("button", { name: "Enter another insurance" }));
    fireEvent.change(screen.getByLabelText("Custom insurance name"), {
      target: { value: "New Coverage" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use unregistered insurance" }));
    expect(screen.getByLabelText("Insurance")).toHaveValue("New Coverage");
    expect(screen.getByLabelText("Member ID")).toHaveValue("SYNTHETIC-001");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Authorization form" }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("discards an unfinished custom name when canceled", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Enter another facility" }));
    fireEvent.change(screen.getByLabelText("Custom facility name"), {
      target: { value: "Other Facility" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel facility entry" }));
    expect(screen.queryByLabelText("Custom facility name")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Facility")).toHaveValue("Test Facility");
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("preserves international and longer telephone numbers", () => {
    renderForm({
      submissionMethod: "Live Call",
      hasCareManager: true,
      careManagerContactType: "Phone",
    });

    const phone = screen.getByLabelText("Phone Number");

    fireEvent.change(phone, {
      target: { value: "+44 20 1234 5678" },
    });

    expect(phone).toHaveValue("+44 20 1234 5678");
    expect(phone).not.toHaveAttribute("maxlength");

    fireEvent.change(phone, {
      target: { value: "15551234567" },
    });

    expect(phone).toHaveValue("15551234567");

    fireEvent.change(phone, {
      target: { value: "5551234567" },
    });

    expect(phone).toHaveValue("555-123-4567");

    const careManagerPhone = screen.getByLabelText("Care Manager Phone");

    fireEvent.change(careManagerPhone, {
      target: { value: "+61 2 1234 5678" },
    });

    expect(careManagerPhone).toHaveValue("+61 2 1234 5678");
    expect(careManagerPhone).not.toHaveAttribute("maxlength");
  });
});
