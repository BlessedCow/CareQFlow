import { useId, useState } from "react";

import type { PdfIntakeCandidate, PdfIntakePreview } from "../api/pdfIntake";
import { pdfOcrNotice, vobConflictLabels } from "../api/pdfOcr";
import type { NewAuthFormState } from "../hooks/useAuthorizationForm";
import { parseDateOnly } from "../utils/authSchedule";
import { validateAuthorizationForm } from "../utils/authorizationFormValidation";
import { cn } from "../utils/cn";
import { findRegisteredName } from "../utils/registeredNames";
import { RegisteredNameReview } from "./authorizations/RegisteredNameReview";
import { Button } from "./ui/Button";
import { Notice } from "./ui/Notice";
import { SectionPanel } from "./ui/SectionPanel";

type MemberIdentifierSource = "behavioral_health" | "medical" | "none";

export type PdfIntakeFormValues = Partial<
  Pick<
    NewAuthFormState,
    | "clientName"
    | "memberId"
    | "groupNumber"
    | "dateOfBirth"
    | "facility"
    | "admissionDate"
    | "insurance"
    | "phoneNumber"
  >
>;

interface PdfIntakeReviewPanelProps {
  preview: PdfIntakePreview;
  form: NewAuthFormState;
  registeredFacilities: readonly string[];
  registeredInsurances: readonly string[];
  disabled?: boolean;
  onApply: (values: PdfIntakeFormValues) => void;
  onCancel: () => void;
}

type ReviewKey =
  | "clientName"
  | "dateOfBirth"
  | "facility"
  | "admissionDate"
  | "insurance"
  | "authorizationPhone"
  | "medicalMemberId"
  | "medicalGroupNumber"
  | "behavioralHealthMemberId"
  | "behavioralHealthGroupNumber";

type ReviewValues = Record<ReviewKey, string>;

interface ReviewField {
  key: ReviewKey;
  target: keyof PdfIntakeFormValues;
  label: string;
  candidate: PdfIntakeCandidate | null;
  kind?: "date" | "admit_date" | "facility" | "insurance" | "tel";
  source?: Exclude<MemberIdentifierSource, "none">;
}

const controlClass =
  "w-full min-w-0 min-h-[var(--cqf-control-height)] rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1.5 text-[13px] text-[color:var(--cqf-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--cqf-focus)] disabled:opacity-60";

function getFields(preview: PdfIntakePreview): ReviewField[] {
  return [
    {
      key: "clientName",
      target: "clientName",
      label: "Client Name",
      candidate: preview.client_name,
    },
    {
      key: "dateOfBirth",
      target: "dateOfBirth",
      label: "Date of Birth",
      candidate: preview.date_of_birth,
      kind: "date",
    },
    {
      key: "facility",
      target: "facility",
      label: "Facility",
      candidate: preview.facility,
      kind: "facility",
    },
    {
      key: "admissionDate",
      target: "admissionDate",
      label: "Admission Date",
      candidate: preview.admit_date_range,
      kind: "admit_date",
    },
    {
      key: "insurance",
      target: "insurance",
      label: "Insurance",
      candidate: preview.insurance,
      kind: "insurance",
    },
    {
      key: "authorizationPhone",
      target: "phoneNumber",
      label: "Authorization Phone",
      candidate: preview.authorization_phone,
      kind: "tel",
    },
    {
      key: "behavioralHealthMemberId",
      target: "memberId",
      label: "Behavioral Health Member ID",
      candidate: preview.behavioral_health_member_id,
      source: "behavioral_health",
    },
    {
      key: "behavioralHealthGroupNumber",
      target: "groupNumber",
      label: "Behavioral Health Group Number",
      candidate: preview.behavioral_health_group_number,
      source: "behavioral_health",
    },
    {
      key: "medicalMemberId",
      target: "memberId",
      label: "Medical Member ID",
      candidate: preview.medical_member_id,
      source: "medical",
    },
    {
      key: "medicalGroupNumber",
      target: "groupNumber",
      label: "Medical Group Number",
      candidate: preview.medical_group_number,
      source: "medical",
    },
  ];
}

function normalizeDate(value: string): string {
  const trimmed = value.trim();
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  const normalized = slashMatch
    ? `${slashMatch[3]}-${slashMatch[1].padStart(
        2,
        "0"
      )}-${slashMatch[2].padStart(2, "0")}`
    : trimmed;
  return parseDateOnly(normalized) ? normalized : "";
}

function initialValue(field: ReviewField): string {
  const raw = field.candidate?.value ?? "";
  if (field.kind === "date") return normalizeDate(raw);
  if (field.kind === "admit_date") {
    const first =
      raw.match(/\b(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\b/)?.[0] ?? "";
    return normalizeDate(first);
  }
  return raw;
}

function getInitialValues(preview: PdfIntakePreview): ReviewValues {
  return Object.fromEntries(
    getFields(preview).map((field) => [
      field.key,
      preview.template_matched &&
      (field.kind !== "admit_date" ||
        (field.candidate?.confidence === "high" &&
          !field.candidate.needs_review))
        ? initialValue(field)
        : "",
    ])
  ) as ReviewValues;
}

function initialIdentifierSource(
  preview: PdfIntakePreview
): MemberIdentifierSource {
  if (!preview.template_matched) return "none";
  const hasValue = (candidate: PdfIntakeCandidate | null) =>
    !!candidate?.value.trim();
  const bh = [
    preview.behavioral_health_member_id,
    preview.behavioral_health_group_number,
  ];
  const medical = [preview.medical_member_id, preview.medical_group_number];
  if (bh.every(hasValue) && !medical.some(hasValue)) return "behavioral_health";
  if (medical.every(hasValue) && !bh.some(hasValue)) return "medical";
  return "none";
}

function CandidateSourceLabel({
  candidate,
}: {
  candidate: PdfIntakeCandidate | null;
}) {
  if (!candidate) {
    return (
      <span className="text-xs text-[color:var(--cqf-text-muted)]">
        Not extracted
      </span>
    );
  }
  return (
    <span
      className={cn(
        "text-xs",
        candidate.needs_review || candidate.confidence !== "high"
          ? "text-[color:var(--cqf-warning)]"
          : "text-[color:var(--cqf-text-secondary)]"
      )}
    >
      {candidate.confidence[0].toUpperCase() + candidate.confidence.slice(1)}{" "}
      confidence from{" "}
      {candidate.source === "form_field"
        ? "fillable field"
        : candidate.source === "ocr"
        ? "local OCR"
        : "embedded text"}
      {candidate.ocr_pages?.length
        ? ` (OCR p. ${candidate.ocr_pages.join(", ")})`
        : ""}
      {candidate.needs_review ? ". Review required." : ""}
    </span>
  );
}

export function PdfIntakeReviewPanel({
  preview,
  form,
  registeredFacilities,
  registeredInsurances,
  disabled = false,
  onApply,
  onCancel,
}: PdfIntakeReviewPanelProps) {
  const id = useId();
  const [values, setValues] = useState(() => getInitialValues(preview));
  const [identifierSource, setIdentifierSource] =
    useState<MemberIdentifierSource>(() => initialIdentifierSource(preview));

  const [previousPreview, setPreviousPreview] = useState(preview);
  const [acceptedNames, setAcceptedNames] = useState<
    Partial<Record<ReviewKey, string>>
  >({});

  if (previousPreview !== preview) {
    setPreviousPreview(preview);
    setValues(getInitialValues(preview));
    setIdentifierSource(initialIdentifierSource(preview));
    setAcceptedNames({});
  }

  const fields = getFields(preview);
  const optionsFor = (field: ReviewField) =>
    field.kind === "facility"
      ? registeredFacilities
      : field.kind === "insurance"
      ? registeredInsurances
      : null;
  const proposedValue = (field: ReviewField): string => {
    const options = optionsFor(field);
    return options
      ? findRegisteredName(values[field.key], options) ??
          (acceptedNames[field.key] === values[field.key].trim()
            ? values[field.key].trim()
            : "")
      : values[field.key].trim();
  };
  const currentValue = (field: ReviewField) =>
    field.target === "phoneNumber" && form.phoneExtension
      ? `${form.phoneNumber} ext. ${form.phoneExtension}`
      : form[field.target];
  const errorFor = (field: ReviewField): string | undefined => {
    if (!values[field.key].trim()) return undefined;
    const value = proposedValue(field);
    if (!value && optionsFor(field))
      return "Choose a registered value, confirm the unregistered name, or keep the current draft value.";
    if (field.target === "dateOfBirth") {
      return validateAuthorizationForm({ ...form, dateOfBirth: value })
        .dateOfBirth;
    }
    if (field.target === "admissionDate" && !parseDateOnly(value))
      return "Enter a valid calendar date.";
    return undefined;
  };
  const activeFields = fields.filter(
    (field) => !field.source || field.source === identifierSource
  );
  const importFields = activeFields.filter((field) => values[field.key].trim());
  const hasErrors = importFields.some((field) => !!errorFor(field));
  const canApply = !disabled && importFields.length > 0 && !hasErrors;
  const skippedFields = activeFields.filter(
    (field) => !values[field.key].trim()
  );
  const changeIdentifierSource = (source: MemberIdentifierSource) => {
    setIdentifierSource(source);
  };

  const renderField = (field: ReviewField) => {
    const active = !field.source || field.source === identifierSource;
    const value = values[field.key];
    const options = optionsFor(field);
    const matched = options ? findRegisteredName(value, options) : undefined;
    const accepted =
      !!options &&
      !matched &&
      !!value.trim() &&
      acceptedNames[field.key] === value.trim();
    const error = active ? errorFor(field) : undefined;
    const current = currentValue(field);
    const proposed = proposedValue(field);
    const replaces = !!(current && proposed && current !== proposed);
    const needsReview =
      !proposed ||
      accepted ||
      !!error ||
      replaces ||
      !preview.template_matched ||
      !field.candidate ||
      field.candidate.needs_review ||
      field.candidate.confidence !== "high";
    const fieldId = `${id}-${field.key}`;
    const update = (next: string) => {
      setValues((previous) => ({ ...previous, [field.key]: next }));
      setAcceptedNames((previous) => ({ ...previous, [field.key]: undefined }));
    };
    return (
      <div
        key={field.key}
        className={cn(
          "min-w-0 space-y-2 rounded-[var(--cqf-radius-sm)] border p-3",
          needsReview
            ? "border-[var(--cqf-warning)] bg-[var(--cqf-warning-surface)]"
            : "border-[var(--cqf-border)] bg-[var(--cqf-surface-subtle)]"
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={fieldId} className="text-[13px] font-semibold">
            {field.label}
          </label>
          <span
            className={cn(
              "text-xs font-medium",
              needsReview
                ? "text-[color:var(--cqf-warning)]"
                : "text-[color:var(--cqf-success)]"
            )}
          >
            {needsReview ? "Needs review" : "High confidence"}
          </span>
        </div>
        {current && (
          <p className="break-words text-xs text-[color:var(--cqf-text-secondary)]">
            Current: {current}
          </p>
        )}
        <p className="break-words text-xs text-[color:var(--cqf-text-secondary)]">
          Extracted: {field.candidate?.value || "Not extracted"}
        </p>
        <CandidateSourceLabel candidate={field.candidate} />
        {options ? (
          <select
            id={fieldId}
            value={matched ?? (accepted ? value.trim() : "")}
            disabled={disabled || !active}
            aria-invalid={!!error}
            aria-describedby={`${fieldId}-hint${
              error ? ` ${fieldId}-error` : ""
            }`}
            onChange={(event) => update(event.target.value)}
            className={controlClass}
          >
            {!matched && !accepted && (
              <option value="" disabled hidden>
                {field.kind === "facility"
                  ? "Choose facility"
                  : "Choose insurance"}
              </option>
            )}
            {accepted && (
              <option value={value.trim()}>
                {value.trim()} (unregistered)
              </option>
            )}
            {[...new Set(options)]
              .filter((option) => option.trim())
              .map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
          </select>
        ) : (
          <input
            id={fieldId}
            type={
              field.kind === "date" || field.kind === "admit_date"
                ? "date"
                : field.kind === "tel"
                ? "tel"
                : "text"
            }
            value={value}
            disabled={disabled || !active}
            onChange={(event) => update(event.target.value)}
            aria-invalid={!!error}
            aria-describedby={`${fieldId}-hint${
              error ? ` ${fieldId}-error` : ""
            }`}
            className={controlClass}
          />
        )}
        <p
          id={`${fieldId}-hint`}
          className="text-xs text-[color:var(--cqf-text-secondary)]"
        >
          {!active
            ? "Choose this identifier source to import its values."
            : !value.trim()
            ? "Blank: keep the current draft value."
            : replaces
            ? "Will replace the current value."
            : proposed
            ? "Will be copied to the draft."
            : "Resolve the registered option before importing."}
        </p>
        {active && value.trim() && (
          <div className="flex flex-wrap gap-2">
            {value.trim() && (
              <Button
                disabled={disabled}
                onClick={() => update("")}
                aria-label={`Keep current ${field.label}`}
              >
                {current ? "Keep current" : "Leave blank"}
              </Button>
            )}
          </div>
        )}
        {field.kind === "tel" && (
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            Applying a phone number replaces the existing number and extension.
          </p>
        )}
        {options && value.trim() && !matched && !accepted && (
          <RegisteredNameReview
            label={field.kind === "facility" ? "Facility" : "Insurance"}
            value={value}
            options={options}
            disabled={disabled || !active}
            onChoose={(name) => {
              update(name);
              if (!findRegisteredName(name, options)) {
                setAcceptedNames((previous) => ({
                  ...previous,
                  [field.key]: name,
                }));
              }
            }}
          />
        )}
        {accepted && (
          <p className="text-xs text-[color:var(--cqf-warning)]">
            Unregistered name confirmed for this draft only. Admin review is
            requested when the authorization is saved.
          </p>
        )}
        {error && (
          <p
            id={`${fieldId}-error`}
            role="alert"
            className="text-xs text-[color:var(--cqf-danger)]"
          >
            {error}
          </p>
        )}
      </div>
    );
  };

  return (
    <SectionPanel
      title="Review PDF intake"
      description="Extracted values are prefilled for supported templates. Review and edit the values before applying them to the authorization draft."
    >
      <div className="space-y-4">
        <p className="text-xs text-[color:var(--cqf-text-secondary)]">
          Template:{" "}
          {preview.template_matched
            ? preview.template_id ?? "Supported template"
            : "Not matched"}
        </p>
        {!preview.template_matched && (
          <Notice tone="warning">
            This PDF did not match a supported template. Enter verified values
            manually if needed.
          </Notice>
        )}
        {!preview.has_usable_text &&
          preview.ocr_status !== "completed" &&
          preview.ocr_status !== "limited" && (
            <Notice tone="warning">
              The PDF did not contain enough embedded text for text-based
              extraction.
            </Notice>
          )}
        {pdfOcrNotice(preview.ocr_status) && (
          <Notice tone="warning">{pdfOcrNotice(preview.ocr_status)}</Notice>
        )}
        {!!preview.conflicts?.length && (
          <Notice tone="warning">
            Conflicting PDF and OCR values were withheld for:{" "}
            {preview.conflicts.map((key) => vobConflictLabels[key]).join(", ")}.
            Verify these fields manually.
          </Notice>
        )}
        <Notice tone="info">
          Yellow fields need attention. Review all prefilled values as well.
          Blank proposals keep existing draft values; use Keep current or Leave
          blank to skip a prefilled field.
        </Notice>
        <div className="grid gap-3 md:grid-cols-2">
          {fields.filter((field) => !field.source).map(renderField)}
        </div>
        {preview.insurance_phone && (
          <div className="break-words text-xs text-[color:var(--cqf-text-secondary)]">
            General insurance phone (reference only):{" "}
            {preview.insurance_phone.value}.{" "}
            <CandidateSourceLabel candidate={preview.insurance_phone} />
          </div>
        )}
        <fieldset className="min-w-0 space-y-3 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] p-3">
          <legend className="px-1 text-sm font-semibold">
            Member and group identifiers
          </legend>
          <p className="text-xs text-[color:var(--cqf-text-secondary)]">
            Choose one coverage source to import its filled identifiers. If an
            identifier is blank, verify any retained identifier belongs to the
            same coverage.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {(
              [
                ["behavioral_health", "Behavioral health"],
                ["medical", "Medical"],
              ] as const
            ).map(([source, label]) => (
              <div
                key={source}
                role="group"
                aria-label={`${label} identifiers`}
                className={cn(
                  "min-w-0 space-y-3 rounded-[var(--cqf-radius-sm)] border p-3",
                  identifierSource === source
                    ? "border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)]"
                    : "border-[var(--cqf-border)]"
                )}
              >
                <h3 className="text-sm font-semibold">{label} identifiers</h3>
                <Button
                  variant={
                    identifierSource === source ? "primary" : "secondary"
                  }
                  aria-pressed={identifierSource === source}
                  disabled={disabled}
                  onClick={() => changeIdentifierSource(source)}
                >
                  Use {label.toLowerCase()} identifiers
                </Button>
                {fields
                  .filter((field) => field.source === source)
                  .map(renderField)}
              </div>
            ))}
          </div>
          <Button
            aria-pressed={identifierSource === "none"}
            disabled={disabled}
            onClick={() => changeIdentifierSource("none")}
          >
            Keep current identifiers
          </Button>
          {identifierSource === "none" &&
            fields.some((field) => field.source && field.candidate) && (
              <Notice tone="warning">
                Choose behavioral health or medical identifiers to import them.
                Otherwise the current identifiers will be kept.
              </Notice>
            )}
        </fieldset>
        <div className="space-y-2 border-t border-[var(--cqf-border)] pt-3">
          <p
            role="status"
            className="text-[13px] text-[color:var(--cqf-text-secondary)]"
          >
            {importFields.length} proposed fields to import.{" "}
            {identifierSource === "none"
              ? "Current member and group identifiers will be kept."
              : "Only the chosen identifier source will be imported."}
          </p>
          {skippedFields.length > 0 && (
            <p className="text-xs text-[color:var(--cqf-text-secondary)]">
              Unchanged: {skippedFields.map((field) => field.label).join(", ")}.
            </p>
          )}
          <Notice tone="warning">
            Review the proposed values and any replacements above. Applying
            copies these values into the draft; it does not save an
            authorization.
          </Notice>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={onCancel}>Cancel PDF intake</Button>
            <Button
              variant="primary"
              disabled={!canApply}
              onClick={() => {
                if (!canApply) return;
                const payload: PdfIntakeFormValues = {};
                for (const field of importFields)
                  payload[field.target] = proposedValue(field);
                onApply(payload);
              }}
            >
              Apply to authorization
            </Button>
          </div>
        </div>
      </div>
    </SectionPanel>
  );
}
