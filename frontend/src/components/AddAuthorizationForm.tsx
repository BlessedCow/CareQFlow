import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type SubmitEvent,
} from "react";
import {
  PdfIntakeReviewPanel,
  type PdfIntakeFormValues,
} from "./PdfIntakeReviewPanel";
import { parseInsurancePhone } from "../utils/authorizationContacts";
import { usePdfIntakePreview } from "../hooks/usePdfIntakePreview";
import type { NewAuthFormState } from "../hooks/useAuthorizationForm";
import {
  hasAuthorizationFormErrors,
  validateAuthorizationForm,
  type AuthorizationFormErrors,
} from "../utils/authorizationFormValidation";
import { Button } from "./ui/Button";
import { ProgrammingDaysControl } from "./authorizations/ProgrammingDaysControl";
import { Notice } from "./ui/Notice";
import { RegisteredNameReview } from "./authorizations/RegisteredNameReview";
import { findRegisteredName } from "../utils/registeredNames";
import { SectionPanel } from "./ui/SectionPanel";

const formControlClass =
  "w-full min-w-0 min-h-[var(--cqf-control-height)] rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1.5 text-[13px] text-[color:var(--cqf-text)] placeholder:text-[color:var(--cqf-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--cqf-focus)] aria-invalid:border-[var(--cqf-danger)] disabled:opacity-50 disabled:cursor-not-allowed";

const MAX_PDF_INTAKE_BYTES = 10 * 1024 * 1024;

function validatePdfSelection(file: File): string | null {
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    return "Select a PDF file.";
  }

  if (file.size === 0) {
    return "The selected PDF is empty.";
  }

  if (file.size > MAX_PDF_INTAKE_BYTES) {
    return "The selected PDF exceeds the 10 MiB file size limit.";
  }

  return null;
}

function formatPdfSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatPhoneNumber(value: string) {
  if (!/^[0-9-]*$/.test(value)) {
    return value;
  }

  const digitsOnly = value.replace(/-/g, "");

  if (digitsOnly.length > 10) {
    return value;
  }

  if (digitsOnly.length <= 3) {
    return digitsOnly;
  }

  if (digitsOnly.length <= 6) {
    return `${digitsOnly.slice(0, 3)}-${digitsOnly.slice(3)}`;
  }

  return `${digitsOnly.slice(0, 3)}-${digitsOnly.slice(
    3,
    6
  )}-${digitsOnly.slice(6)}`;
}

function renderSelectOptions(
  currentValue: string,
  options: readonly string[],
  emptyLabel?: string
) {
  const available = [...new Set(options)];

  return (
    <>
      {(emptyLabel !== undefined || !currentValue) && (
        <option value="">{emptyLabel ?? "Not specified"}</option>
      )}

      {currentValue && !available.includes(currentValue) && (
        <option value={currentValue}>{currentValue} (current value)</option>
      )}

      {available.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </>
  );
}

interface AddAuthorizationFormProps {
  form: NewAuthFormState;
  darkMode: boolean;
  isCreatingAuth: boolean;
  submitLabel: string;
  allowPdfIntake: boolean;
  registeredFacilities: string[];
  registeredInsurances: string[];
  registeredWebPortals: string[];
  onFieldChange: (
    field: keyof NewAuthFormState,
    value: string | boolean
  ) => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}

export function AddAuthorizationForm({
  form,
  isCreatingAuth,
  submitLabel,
  allowPdfIntake,
  registeredFacilities,
  registeredInsurances,
  registeredWebPortals,
  onFieldChange,
  onSubmit,
  onCancel,
}: AddAuthorizationFormProps) {
  const formId = useId();
  const [showAuthNotes, setShowAuthNotes] = useState(true);
  const pdfFileInputRef = useRef<HTMLInputElement>(null);
  const [pdfSelectionError, setPdfSelectionError] = useState<string | null>(
    null
  );
  const [pdfReviewFinished, setPdfReviewFinished] = useState(false);
  const [formErrors, setFormErrors] = useState<AuthorizationFormErrors>({});
  const [showAllContacts, setShowAllContacts] = useState(false);
  const [customNames, setCustomNames] = useState<
    Partial<Record<"facility" | "insurance", string>>
  >({});
  const hasPendingName =
    customNames.facility !== undefined || customNames.insurance !== undefined;

  const allContactsVisible = showAllContacts || form.payerReviewRequired;

  const {
    selectedPdfFile,
    pdfIntakePreview,
    isLoadingPdfPreview,
    pdfIntakeError,
    selectPdf,
    requestPreview,
    clearPdfIntake,
  } = usePdfIntakePreview(allowPdfIntake && !isCreatingAuth);

  useLayoutEffect(() => {
    if (!allowPdfIntake || isCreatingAuth) {
      setPdfSelectionError(null);
      setPdfReviewFinished(false);
      if (pdfFileInputRef.current) pdfFileInputRef.current.value = "";
    }
  }, [allowPdfIntake, isCreatingAuth]);

  const pdfReviewActive =
    allowPdfIntake &&
    (selectedPdfFile !== null ||
      isLoadingPdfPreview ||
      pdfIntakePreview !== null);

  const pdfSelectionDisabled =
    isCreatingAuth || isLoadingPdfPreview || pdfIntakePreview !== null;

  const hasAuthNotes = form.careManagerNotes.trim().length > 0;

  const resetPdfFileInput = () => {
    if (pdfFileInputRef.current) {
      pdfFileInputRef.current.value = "";
    }
  };

  const handleFieldChange = (
    field: keyof NewAuthFormState,
    value: string | boolean
  ) => {
    if (
      field === "insurance" &&
      value !== form.insurance &&
      [
        form.insurancePlan,
        form.memberId,
        form.groupNumber,
        form.authNumber,
        form.phoneNumber,
        form.phoneExtension,
        form.faxNumber,
        form.faxNumbers,
        form.webPortal,
      ].some((detail) => detail.trim() !== "")
    ) {
      onFieldChange("payerReviewRequired", true);
    }

    onFieldChange(field, value);
    if (field === "facility" || field === "insurance") {
      setCustomNames((current) =>
        current[field] === undefined
          ? current
          : { ...current, [field]: undefined }
      );
    }

    if (formErrors[field]) {
      setFormErrors((currentErrors) => {
        const nextErrors = { ...currentErrors };
        delete nextErrors[field];
        return nextErrors;
      });
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    if (
      isCreatingAuth ||
      form.payerReviewRequired ||
      pdfReviewActive ||
      hasPendingName
    ) {
      event.preventDefault();
      return;
    }

    const errors = validateAuthorizationForm(form);

    if (hasAuthorizationFormErrors(errors)) {
      event.preventDefault();
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    onSubmit(event);
  };
  const handlePdfSelection = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    resetPdfFileInput();

    if (!allowPdfIntake || pdfSelectionDisabled || !file) return;

    setPdfReviewFinished(false);

    const error = validatePdfSelection(file);
    setPdfSelectionError(error);
    selectPdf(error ? null : file);
  };

  const handleCancelPdfIntake = () => {
    clearPdfIntake();
    setPdfSelectionError(null);
    setPdfReviewFinished(false);
    resetPdfFileInput();
  };

  const handleApplyPdfValues = (values: PdfIntakeFormValues) => {
    if (!allowPdfIntake || isCreatingAuth || !pdfIntakePreview) return;

    if (values.clientName?.trim()) {
      handleFieldChange("clientName", values.clientName.trim());
    }

    if (values.memberId?.trim()) {
      handleFieldChange("memberId", values.memberId.trim());
    }

    if (values.groupNumber?.trim()) {
      handleFieldChange("groupNumber", values.groupNumber.trim());
    }

    if (values.dateOfBirth?.trim()) {
      handleFieldChange("dateOfBirth", values.dateOfBirth.trim());
    }

    if (values.admissionDate?.trim()) {
      handleFieldChange("admissionDate", values.admissionDate.trim());
    }

    if (values.phoneNumber?.trim()) {
      const { phoneNumber, phoneExtension } = parseInsurancePhone(
        values.phoneNumber.trim()
      );

      handleFieldChange("phoneNumber", formatPhoneNumber(phoneNumber));
      handleFieldChange("phoneExtension", phoneExtension);
    }

    for (const field of ["facility", "insurance"] as const) {
      const value = values[field]?.trim();
      if (!value) continue;
      const options =
        field === "facility" ? registeredFacilities : registeredInsurances;
      const name = findRegisteredName(value, options) ?? value;
      handleFieldChange(field, name);
      if (
        field === "insurance" &&
        name !== form.insurance &&
        (values.memberId?.trim() ||
          values.groupNumber?.trim() ||
          values.phoneNumber?.trim())
      ) {
        onFieldChange("payerReviewRequired", true);
      }
    }

    setPdfReviewFinished(true);
    clearPdfIntake();
    resetPdfFileInput();
  };
  const renderCustomName = (field: "facility" | "insurance") => {
    const label = field === "facility" ? "Facility" : "Insurance";
    const options =
      field === "facility" ? registeredFacilities : registeredInsurances;
    const draft = customNames[field];
    const disabled = isCreatingAuth || pdfReviewActive;
    const close = () =>
      setCustomNames((current) => ({ ...current, [field]: undefined }));
    return (
      <div className="space-y-2">
        {form[field].trim() && !findRegisteredName(form[field], options) && (
          <p className="break-words text-xs text-[color:var(--cqf-warning)]">
            Current {field} is not registered in Settings.
          </p>
        )}
        {draft === undefined ? (
          <Button
            disabled={disabled}
            onClick={() =>
              setCustomNames((current) => ({ ...current, [field]: "" }))
            }
          >
            Enter another {field}
          </Button>
        ) : (
          <>
            <label className="block space-y-1 text-xs">
              Custom {field} name
              <input
                type="text"
                value={draft}
                disabled={disabled}
                onChange={(event) => {
                  const value = event.target.value;
                  setCustomNames((current) => ({ ...current, [field]: value }));
                }}
                className={formControlClass}
              />
            </label>
            <RegisteredNameReview
              label={label}
              value={draft}
              options={options}
              disabled={disabled}
              onChoose={(value) => handleFieldChange(field, value)}
            />
            <Button disabled={disabled} onClick={close}>
              Cancel {field} entry
            </Button>
          </>
        )}
      </div>
    );
  };
  return (
    <form
      data-walkthrough="authorization-form"
      aria-label="Authorization form"
      onSubmit={handleSubmit}
      noValidate
      className="mb-5 space-y-3 text-[color:var(--cqf-text)]"
    >
      {allowPdfIntake && (
        <div data-walkthrough="pdf-intake">
          <SectionPanel
            title="Import from PDF"
            description="Extract values from a supported verification of benefits (VOB) PDF. High-confidence values are prefilled for review before copying them into the authorization draft."
          >
            <div className="space-y-3">
              <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                PDF files up to 10 MiB. Encrypted PDFs are not supported. The
                original PDF is not attached to the authorization.
              </p>

              <div className="flex flex-wrap items-end gap-2">
                <label className="block min-w-0 space-y-1 text-[13px]">
                  <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                    PDF file
                  </span>
                  <input
                    ref={pdfFileInputRef}
                    type="file"
                    accept=".pdf,application/pdf"
                    disabled={pdfSelectionDisabled}
                    onChange={handlePdfSelection}
                    aria-invalid={!!pdfSelectionError}
                    aria-describedby={
                      pdfSelectionError ? `${formId}-pdf-error` : undefined
                    }
                    className={`${formControlClass} block file:mr-3 file:border-0 file:bg-transparent file:font-medium`}
                  />
                </label>

                <Button
                  variant="primary"
                  disabled={!selectedPdfFile || pdfSelectionDisabled}
                  onClick={() => void requestPreview()}
                >
                  {isLoadingPdfPreview
                    ? "Processing..."
                    : pdfIntakeError && selectedPdfFile
                    ? "Retry PDF"
                    : "Review PDF"}
                </Button>

                {(selectedPdfFile || pdfIntakeError || pdfSelectionError) && (
                  <Button
                    disabled={isCreatingAuth}
                    onClick={handleCancelPdfIntake}
                  >
                    {isLoadingPdfPreview ? "Cancel extraction" : "Clear"}
                  </Button>
                )}
              </div>

              {selectedPdfFile && (
                <div className="min-w-0 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)] p-3 text-[13px]">
                  <p className="break-all font-medium">
                    {selectedPdfFile.name}
                  </p>
                  <p className="text-xs text-[color:var(--cqf-text-secondary)]">
                    {formatPdfSize(selectedPdfFile.size)}
                  </p>
                </div>
              )}

              {pdfSelectionError && (
                <div id={`${formId}-pdf-error`}>
                  <Notice tone="danger">{pdfSelectionError}</Notice>
                </div>
              )}

              {isLoadingPdfPreview ? (
                <Notice tone="info">
                  Processing PDF. Extracted values have not been applied.
                </Notice>
              ) : pdfIntakeError ? (
                <Notice tone="danger">
                  {pdfIntakeError}{" "}
                  {selectedPdfFile
                    ? "Retry the PDF or clear it to continue manually."
                    : "Clear this message to continue manually."}
                </Notice>
              ) : pdfIntakePreview ? (
                <Notice tone="info">
                  Extraction finished. Review the proposed values below.
                </Notice>
              ) : selectedPdfFile ? (
                <Notice tone="info">
                  PDF selected. Choose Review PDF to request extraction.
                </Notice>
              ) : pdfReviewFinished ? (
                <Notice tone="success">
                  PDF review finished. Review the authorization draft before
                  saving. No authorization has been saved by PDF intake.
                </Notice>
              ) : null}
            </div>
          </SectionPanel>
        </div>
      )}
      {allowPdfIntake && pdfIntakePreview && (
        <PdfIntakeReviewPanel
          preview={pdfIntakePreview}
          form={form}
          registeredFacilities={registeredFacilities}
          registeredInsurances={registeredInsurances}
          disabled={isCreatingAuth}
          onApply={handleApplyPdfValues}
          onCancel={handleCancelPdfIntake}
        />
      )}
      <p className="text-xs text-[color:var(--cqf-text-secondary)]">
        Client name, facility, level of care, status and authorization type are
        required.
      </p>
      <SectionPanel title="Patient information" className="border-2 border-[var(--cqf-border-strong)]">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label
            data-walkthrough="auth-client-name"
            className="block min-w-0 space-y-1 text-[13px] lg:col-span-2"
          >
            <span
              id={`${formId}-clientName-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Client Name
            </span>

            <input
              required
              aria-labelledby={`${formId}-clientName-label`}
              aria-invalid={!!formErrors.clientName}
              aria-describedby={
                formErrors.clientName ? `${formId}-clientName-error` : undefined
              }
              type="text"
              value={form.clientName}
              onChange={(event) =>
                handleFieldChange("clientName", event.target.value)
              }
              className={formControlClass}
            />

            {formErrors.clientName && (
              <p
                id={`${formId}-clientName-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.clientName}
              </p>
            )}
          </label>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span
              id={`${formId}-dateOfBirth-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Date of Birth
            </span>
            <input
              aria-labelledby={`${formId}-dateOfBirth-label`}
              aria-invalid={!!formErrors.dateOfBirth}
              aria-describedby={
                formErrors.dateOfBirth
                  ? `${formId}-dateOfBirth-error`
                  : undefined
              }
              type="date"
              value={form.dateOfBirth}
              onChange={(event) =>
                handleFieldChange("dateOfBirth", event.target.value)
              }
              className={formControlClass}
            />
            {formErrors.dateOfBirth && (
              <p
                id={`${formId}-dateOfBirth-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.dateOfBirth}
              </p>
            )}
          </label>
        </div>
      </SectionPanel>
      <SectionPanel title="Insurance information" className="border-2 border-[var(--cqf-border-strong)]">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div data-walkthrough="auth-insurance" className="min-w-0 space-y-2">
            <label className="block min-w-0 space-y-1 text-[13px]">
              <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                Insurance
              </span>
              <select
                value={form.insurance}
                onChange={(event) =>
                  handleFieldChange("insurance", event.target.value)
                }
                className={formControlClass}
              >
                {renderSelectOptions(
                  form.insurance,
                  registeredInsurances,
                  "Select insurance"
                )}
              </select>
            </label>
            {renderCustomName("insurance")}
          </div>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span className="font-medium text-[color:var(--cqf-text-secondary)]">
              Insurance Plan
            </span>
            <input
              type="text"
              value={form.insurancePlan}
              onChange={(event) =>
                onFieldChange("insurancePlan", event.target.value)
              }
              placeholder="PPO, HMO, plan name, or product"
              className={formControlClass}
            />
          </label>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span className="font-medium text-[color:var(--cqf-text-secondary)]">
              Member ID
            </span>
            <input
              type="text"
              value={form.memberId}
              onChange={(event) =>
                onFieldChange("memberId", event.target.value)
              }
              className={formControlClass}
            />
          </label>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span className="font-medium text-[color:var(--cqf-text-secondary)]">
              Group Number
            </span>
            <input
              type="text"
              value={form.groupNumber}
              onChange={(event) =>
                onFieldChange("groupNumber", event.target.value)
              }
              className={formControlClass}
            />
          </label>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span className="font-medium text-[color:var(--cqf-text-secondary)]">
              Payer Auth / Reference Number
            </span>
            <input
              type="text"
              value={form.authNumber}
              onChange={(event) =>
                onFieldChange("authNumber", event.target.value)
              }
              placeholder="Any payer auth, case, or reference number"
              className={formControlClass}
            />
          </label>
        </div>
      </SectionPanel>
      <SectionPanel title="Treatment and authorization" className="border-2 border-[var(--cqf-border-strong)]">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div data-walkthrough="auth-facility" className="min-w-0 space-y-2">
            <label className="block min-w-0 space-y-1 text-[13px]">
              <span
                id={`${formId}-facility-label`}
                className="font-medium text-[color:var(--cqf-text-secondary)]"
              >
                Facility
              </span>
              <select
                required
                aria-labelledby={`${formId}-facility-label`}
                aria-invalid={!!formErrors.facility}
                aria-describedby={
                  formErrors.facility ? `${formId}-facility-error` : undefined
                }
                value={form.facility}
                onChange={(event) =>
                  handleFieldChange("facility", event.target.value)
                }
                className={formControlClass}
              >
                {renderSelectOptions(
                  form.facility,
                  registeredFacilities,
                  "Select facility"
                )}
              </select>
              {formErrors.facility && (
                <p
                  id={`${formId}-facility-error`}
                  role="alert"
                  className="text-xs text-[color:var(--cqf-danger)]"
                >
                  {formErrors.facility}
                </p>
              )}
            </label>
            {renderCustomName("facility")}
          </div>

          <div
            data-walkthrough="auth-loc"
            className="block min-w-0 space-y-1 text-[13px]"
          >
            <span
              id={`${formId}-loc-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              LOC
            </span>
            <select
              required
              aria-labelledby={`${formId}-loc-label`}
              aria-invalid={!!formErrors.loc}
              aria-describedby={
                formErrors.loc ? `${formId}-loc-error` : undefined
              }
              value={form.loc}
              onChange={(event) => handleFieldChange("loc", event.target.value)}
              className={formControlClass}
            >
              {renderSelectOptions(form.loc, ["DTX", "RTC", "PHP", "IOP"])}
            </select>
            {formErrors.loc && (
              <p
                id={`${formId}-loc-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.loc}
              </p>
            )}
          </div>

          <div
            data-walkthrough="auth-type"
            className="block min-w-0 space-y-1 text-[13px]"
          >
            <span
              id={`${formId}-authType-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Auth Type
            </span>
            <select
              required
              aria-labelledby={`${formId}-authType-label`}
              aria-invalid={!!formErrors.authType}
              aria-describedby={
                formErrors.authType ? `${formId}-authType-error` : undefined
              }
              value={form.authType}
              onChange={(event) =>
                handleFieldChange("authType", event.target.value)
              }
              className={formControlClass}
            >
              {renderSelectOptions(form.authType, [
                "Initial",
                "LOC Change",
                "Retro",
              ])}
            </select>
            {formErrors.authType && (
              <p
                id={`${formId}-authType-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.authType}
              </p>
            )}
          </div>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span
              id={`${formId}-status-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Status
            </span>
            <select
              required
              aria-labelledby={`${formId}-status-label`}
              aria-invalid={!!formErrors.status}
              aria-describedby={
                formErrors.status ? `${formId}-status-error` : undefined
              }
              value={form.status}
              onChange={(event) =>
                handleFieldChange("status", event.target.value)
              }
              className={formControlClass}
            >
              {renderSelectOptions(form.status, [
                "Pending",
                "Approved",
                "Denied",
                "Needs Review",
                "Completed",
                "Discharged",
              ])}
            </select>
            {formErrors.status && (
              <p
                id={`${formId}-status-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.status}
              </p>
            )}
          </label>

          <ProgrammingDaysControl
            value={form.programmingDays}
            disabled={isCreatingAuth}
            onChange={(value) => handleFieldChange("programmingDays", value)}
          />

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span
              id={`${formId}-requestedDays-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Days Requested
            </span>
            <input
              aria-labelledby={`${formId}-requestedDays-label`}
              aria-invalid={!!formErrors.requestedDays}
              aria-describedby={
                formErrors.requestedDays
                  ? `${formId}-requestedDays-error`
                  : undefined
              }
              type="number"
              min="0"
              step="1"
              value={form.requestedDays}
              onChange={(event) =>
                handleFieldChange("requestedDays", event.target.value)
              }
              className={formControlClass}
            />
            {formErrors.requestedDays && (
              <p
                id={`${formId}-requestedDays-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.requestedDays}
              </p>
            )}
          </label>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span
              id={`${formId}-approvedDays-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Days Approved
            </span>
            <input
              aria-labelledby={`${formId}-approvedDays-label`}
              aria-invalid={!!formErrors.approvedDays}
              aria-describedby={
                formErrors.approvedDays
                  ? `${formId}-approvedDays-error`
                  : undefined
              }
              type="number"
              min="0"
              step="1"
              value={form.approvedDays}
              onChange={(event) =>
                handleFieldChange("approvedDays", event.target.value)
              }
              className={formControlClass}
            />
            {formErrors.approvedDays && (
              <p
                id={`${formId}-approvedDays-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.approvedDays}
              </p>
            )}
          </label>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span
              id={`${formId}-admissionDate-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Admission Date
            </span>
            <input
              aria-labelledby={`${formId}-admissionDate-label`}
              aria-invalid={!!formErrors.admissionDate}
              aria-describedby={
                formErrors.admissionDate
                  ? `${formId}-admissionDate-error`
                  : undefined
              }
              type="date"
              value={form.admissionDate}
              onChange={(event) =>
                handleFieldChange("admissionDate", event.target.value)
              }
              className={formControlClass}
            />
            {formErrors.admissionDate && (
              <p
                id={`${formId}-admissionDate-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.admissionDate}
              </p>
            )}
          </label>

          <div className="min-w-0 space-y-1">
            <label className="block min-w-0 space-y-1 text-[13px]">
              <span
                id={`${formId}-startDate-label`}
                className="font-medium text-[color:var(--cqf-text-secondary)]"
              >
                Auth Start Date
              </span>
              <input
                aria-labelledby={`${formId}-startDate-label`}
                aria-invalid={!!formErrors.startDate}
                aria-describedby={
                  formErrors.startDate ? `${formId}-startDate-error` : undefined
                }
                type="date"
                value={form.startDate}
                disabled={form.linkStartToAdmission}
                onChange={(event) =>
                  handleFieldChange("startDate", event.target.value)
                }
                className={formControlClass}
              />
              {formErrors.startDate && (
                <p
                  id={`${formId}-startDate-error`}
                  role="alert"
                  className="text-xs text-[color:var(--cqf-danger)]"
                >
                  {formErrors.startDate}
                </p>
              )}
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={form.linkStartToAdmission}
                onChange={event => handleFieldChange("linkStartToAdmission", event.target.checked)} />
              Same as admission date
            </label>
          </div>

          <label className="block min-w-0 space-y-1 text-[13px]">
            <span
              id={`${formId}-endDate-label`}
              className="font-medium text-[color:var(--cqf-text-secondary)]"
            >
              Auth End Date
            </span>
            <input
              aria-labelledby={`${formId}-endDate-label`}
              aria-invalid={!!formErrors.endDate}
              aria-describedby={
                formErrors.endDate ? `${formId}-endDate-error` : undefined
              }
              type="date"
              value={form.endDate}
              onChange={(event) =>
                handleFieldChange("endDate", event.target.value)
              }
              className={formControlClass}
            />
            {formErrors.endDate && (
              <p
                id={`${formId}-endDate-error`}
                role="alert"
                className="text-xs text-[color:var(--cqf-danger)]"
              >
                {formErrors.endDate}
              </p>
            )}
          </label>

          <div className="min-w-0 space-y-1">
            <label className="block min-w-0 space-y-1 text-[13px]">
              <span
                id={`${formId}-reviewDueDate-label`}
                className="font-medium text-[color:var(--cqf-text-secondary)]"
              >
                Review Due Date
              </span>
              <input
                aria-labelledby={`${formId}-reviewDueDate-label`}
                aria-invalid={!!formErrors.reviewDueDate}
                aria-describedby={
                  formErrors.reviewDueDate
                    ? `${formId}-reviewDueDate-error`
                    : undefined
                }
                type="date"
                value={form.reviewDueDate}
                disabled={form.linkReviewToEnd}
                onChange={(event) =>
                  handleFieldChange("reviewDueDate", event.target.value)
                }
                className={formControlClass}
              />
              {formErrors.reviewDueDate && (
                <p
                  id={`${formId}-reviewDueDate-error`}
                  role="alert"
                  className="text-xs text-[color:var(--cqf-danger)]"
                >
                  {formErrors.reviewDueDate}
                </p>
              )}
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={form.linkReviewToEnd}
                onChange={event => handleFieldChange("linkReviewToEnd", event.target.checked)} />
              Same as auth end date
            </label>
          </div>
        </div>
      </SectionPanel>
      <SectionPanel title="Submission details" className="border-2 border-[var(--cqf-border-strong)]">
        <div className="mb-3 space-y-2">
          {form.payerReviewRequired && (
            <Notice tone="warning">
              Insurance changed. Review the plan, member ID, group number, payer
              reference and contact details before saving. Existing values have
              been retained for you to correct or confirm.
            </Notice>
          )}

          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            Contact details are retained when the submission method changes.
            Show all fields to review or clear unused details.
          </p>

          {!form.payerReviewRequired && (
            <Button
              aria-expanded={allContactsVisible}
              onClick={() => setShowAllContacts((current) => !current)}
            >
              {allContactsVisible
                ? "Show submission method fields"
                : "Show all contact fields"}
            </Button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label
            data-walkthrough="auth-submission-method"
            className="block min-w-0 space-y-1 text-[13px]"
          >
            <span className="font-medium text-[color:var(--cqf-text-secondary)]">
              Submission Method
            </span>
            <select
              value={form.submissionMethod}
              onChange={(event) =>
                onFieldChange("submissionMethod", event.target.value)
              }
              className={formControlClass}
            >
              {renderSelectOptions(form.submissionMethod, [
                "Web Portal",
                "Live Call",
                "Voicemail",
                "Fax",
              ])}
            </select>
          </label>

          {(allContactsVisible ||
            form.submissionMethod === "Live Call" ||
            form.submissionMethod === "Voicemail") && (
            <>
              <label className="block min-w-0 space-y-1 text-[13px]">
                <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                  Phone Number
                </span>
                <input
                  type="tel"
                  value={form.phoneNumber}
                  onChange={(event) =>
                    onFieldChange(
                      "phoneNumber",
                      formatPhoneNumber(event.target.value)
                    )
                  }
                  placeholder="123-456-7890"
                  className={formControlClass}
                />
              </label>

              <label className="block min-w-0 space-y-1 text-[13px]">
                <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                  Extension
                </span>
                <input
                  type="text"
                  value={form.phoneExtension}
                  onChange={(event) =>
                    onFieldChange("phoneExtension", event.target.value)
                  }
                  className={formControlClass}
                />
              </label>
            </>
          )}

          {(allContactsVisible || form.submissionMethod === "Fax") && (
            <label className="block min-w-0 space-y-1 text-[13px]">
              <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                Fax Number
              </span>
              <input
                type="tel"
                value={form.faxNumber}
                onChange={(event) =>
                  onFieldChange(
                    "faxNumber",
                    formatPhoneNumber(event.target.value)
                  )
                }
                placeholder="123-456-7890"
                className={formControlClass}
              />
            </label>
          )}

          {(allContactsVisible || form.submissionMethod === "Fax") && (
            <label className="block min-w-0 space-y-1 text-[13px]">
              <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                Additional Fax Numbers
              </span>
              <input
                type="text"
                value={form.faxNumbers}
                onChange={(event) =>
                  onFieldChange("faxNumbers", event.target.value)
                }
                className={formControlClass}
              />
            </label>
          )}

          {(allContactsVisible || form.submissionMethod === "Web Portal") && (
            <>
              <label className="block min-w-0 space-y-1 text-[13px]">
                <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                  Portal
                </span>
                <select
                  value={form.webPortal}
                  onChange={(event) =>
                    onFieldChange("webPortal", event.target.value)
                  }
                  className={formControlClass}
                >
                  {renderSelectOptions(
                    form.webPortal,
                    [...registeredWebPortals, "Other"],
                    "Select portal"
                  )}
                </select>
              </label>
            </>
          )}
        </div>

        {form.payerReviewRequired && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              disabled={isCreatingAuth}
              onClick={() => {
                for (const field of [
                  "phoneNumber",
                  "phoneExtension",
                  "faxNumber",
                  "faxNumbers",
                  "webPortal",
                ] as const) {
                  onFieldChange(field, "");
                }
              }}
            >
              Clear payer contact fields
            </Button>

            <Button
              variant="primary"
              disabled={isCreatingAuth}
              onClick={() => onFieldChange("payerReviewRequired", false)}
            >
              Confirm payer details reviewed
            </Button>
          </div>
        )}
      </SectionPanel>
      <SectionPanel title="Care team" className="border-2 border-[var(--cqf-border-strong)]">
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.hasCareManager}
              onChange={(event) =>
                onFieldChange("hasCareManager", event.target.checked)
              }
              className="h-4 w-4"
            />
            <span className="font-medium text-[color:var(--cqf-text-secondary)]">
              Add Care Team / Care Manager details
            </span>
          </label>

          <p className="text-xs text-[color:var(--cqf-text-muted)]">
            Turning off care manager details hides the fields but retains saved
            contact information.
          </p>

          {form.hasCareManager && form.legacyCareManagerDetails !== null && (
            <div className="space-y-2">
              <Notice tone="info">
                These saved care manager details use an older text format. Edit
                them here to preserve the original information.
              </Notice>

              <label className="block space-y-1 text-[13px]">
                <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                  Saved Care Manager Details
                </span>

                <textarea
                  value={form.legacyCareManagerDetails}
                  onChange={(event) =>
                    onFieldChange(
                      "legacyCareManagerDetails",
                      event.target.value
                    )
                  }
                  rows={5}
                  className={formControlClass}
                />
              </label>
            </div>
          )}

          {form.hasCareManager && form.legacyCareManagerDetails === null && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block min-w-0 space-y-1 text-[13px]">
                <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                  Care Manager Name
                </span>
                <input
                  type="text"
                  value={form.careManagerName}
                  onChange={(event) =>
                    onFieldChange("careManagerName", event.target.value)
                  }
                  className={formControlClass}
                />
              </label>

              <label className="block min-w-0 space-y-1 text-[13px]">
                <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                  Preferred Contact Method
                </span>
                <select
                  value={form.careManagerContactType}
                  onChange={(event) =>
                    onFieldChange("careManagerContactType", event.target.value)
                  }
                  className={formControlClass}
                >
                  {renderSelectOptions(
                    form.careManagerContactType,
                    ["Phone", "Fax"],
                    "Select contact method"
                  )}
                </select>
              </label>

              {(form.careManagerContactType === "Phone" ||
                !!form.careManagerPhone) && (
                <label className="block min-w-0 space-y-1 text-[13px]">
                  <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                    Care Manager Phone
                  </span>
                  <input
                    type="tel"
                    value={form.careManagerPhone}
                    onChange={(event) =>
                      onFieldChange(
                        "careManagerPhone",
                        formatPhoneNumber(event.target.value)
                      )
                    }
                    placeholder="123-456-7890"
                    className={formControlClass}
                  />
                </label>
              )}

              {(form.careManagerContactType === "Fax" ||
                !!form.careManagerFax) && (
                <label className="block min-w-0 space-y-1 text-[13px]">
                  <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                    Care Manager Fax
                  </span>
                  <input
                    type="tel"
                    value={form.careManagerFax}
                    onChange={(event) =>
                      onFieldChange(
                        "careManagerFax",
                        formatPhoneNumber(event.target.value)
                      )
                    }
                    placeholder="123-456-7890"
                    className={formControlClass}
                  />
                </label>
              )}

              <div className="space-y-2 text-[13px] sm:col-span-2 lg:col-span-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-[color:var(--cqf-text-secondary)]">
                    Care Manager Notes
                  </span>

                  <Button
                    aria-expanded={showAuthNotes}
                    onClick={() =>
                      setShowAuthNotes((currentValue) => !currentValue)
                    }
                  >
                    {showAuthNotes
                      ? "Hide Notes"
                      : hasAuthNotes
                      ? "Show Notes"
                      : "Add Notes"}
                  </Button>
                </div>

                {showAuthNotes && (
                  <textarea
                    aria-label="Care Manager Notes"
                    value={form.careManagerNotes}
                    onChange={(event) =>
                      onFieldChange("careManagerNotes", event.target.value)
                    }
                    placeholder="Example: Leave clinicals as voicemail, fax continued stay review, ask for reviewer extension..."
                    rows={3}
                    className={formControlClass}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </SectionPanel>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--cqf-border)] py-3">
        {pdfReviewActive && (
          <p className="mr-auto text-xs text-[color:var(--cqf-text-secondary)]">
            Finish or cancel PDF intake before saving.
          </p>
        )}

        {hasPendingName && !pdfReviewActive && (
          <p className="mr-auto text-xs text-[color:var(--cqf-text-secondary)]">
            Finish or cancel custom name entry before saving.
          </p>
        )}
        <Button onClick={onCancel}>Cancel</Button>

        <Button
          type="submit"
          data-walkthrough="auth-submit"
          variant="primary"
          disabled={
            isCreatingAuth ||
            form.payerReviewRequired ||
            pdfReviewActive ||
            hasPendingName
          }
        >
          {isCreatingAuth ? "Saving..." : submitLabel}
        </Button>
      </div>
    </form>
  );
}
