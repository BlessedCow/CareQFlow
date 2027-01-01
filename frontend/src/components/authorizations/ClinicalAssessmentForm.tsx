import { useId, useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import type { AuthEvent } from "../../api/authEvents";
import { AssessmentPreviewSources } from "./AssessmentPreviewSources";
import { pdfOcrNotice } from "../../api/pdfOcr";
import { conflictLabels, previewAssessmentPdf, type AssessmentPdfPreview } from "../../api/assessmentPdfIntake";
import { PdfIntakeAccessError } from "../../api/pdfIntake";
import type {
  ClinicalAssessmentInstrument,
} from "../../api/clinicalAssessmentCatalog";
import type {
  ClinicalAssessmentPayload,
  ClinicalAssessmentRecord,
  ClinicalAssessmentResult,
} from "../../api/clinicalAssessments";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import { SelectField } from "../ui/SelectField";
import { AssessmentResultDisplay } from "./AssessmentResultDisplay";
import { validateAssessmentPdf } from "./assessmentPdf";
import {
  getAssessmentDateError,
  isPreAdmissionAssessment,
} from "./assessmentDateValidation";
import {
  findAssessmentInstrument,
  formatAssessmentCode,
  getOptionalComponentTotalError,
  isSupportedAssessmentRecord,
  isValidAssessmentComponent,
  isValidAssessmentScore,
} from "./assessmentPresentation";

interface ClinicalAssessmentFormProps {
  assessment?: ClinicalAssessmentRecord;
  admissionDate?: string;
  dateOfBirth?: string;
  hasSupportingPdf?: boolean;
  catalog: ClinicalAssessmentInstrument[];
  events: AuthEvent[];
  busy: boolean;
  onSave: (payload: ClinicalAssessmentPayload, file: File | null) => void;
  onCancel: () => void;
}

const inputClass =
  "block w-full min-h-[var(--cqf-control-height)] rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)] disabled:opacity-50";

const labelClass =
  "mb-1 block text-xs font-medium text-[color:var(--cqf-text-secondary)]";

const helpClass =
  "mt-1 text-xs text-[color:var(--cqf-text-secondary)]";

function formatDateInput(value: string): string {
  const digits = value.replace(/[^0-9]/g, "").slice(0, 8);

  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)]
    .filter(Boolean)
    .join("/");
}

function dateInputFromIso(value?: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[Tt ])/.exec(value ?? "");

  return match ? `${match[2]}/${match[3]}/${match[1]}` : "";
}

function timeInputFromIso(value?: string): string {
  const match = /^\d{4}-\d{2}-\d{2}[Tt ](\d{2}:\d{2})/.exec(value ?? "");
  return match?.[1] ?? "";
}

function isoDateFromInput(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);

  if (!match) return null;

  const [, month, day, year] = match;
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);

  if (y < 1 || m < 1 || m > 12 || d < 1) return null;

  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

  const days = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  if (d > days[m - 1]) return null;

  return `${year}-${month}-${day}`;
}

function parseNumericInput(value: string): number | null {
  if (!value.trim()) return null;

  const score = Number(value);

  return Number.isFinite(score) ? score : null;
}

export function ClinicalAssessmentForm({
  assessment,
  admissionDate,
  dateOfBirth,
  hasSupportingPdf = false,
  catalog,
  events,
  busy,
  onSave,
  onCancel,
}: ClinicalAssessmentFormProps) {
  const id = useId();

  const [draft, setDraft] = useState({
    instrument: assessment?.instrument ?? "",
    score: assessment?.score == null ? "" : String(assessment.score),
    assessed_at: dateInputFromIso(assessment?.assessed_at),
    assessed_time: timeInputFromIso(assessment?.assessed_at),
    loc: assessment?.loc ?? "",
    auth_event_id:
      assessment?.auth_event_id == null
        ? ""
        : String(assessment.auth_event_id),
    instrument_version: assessment?.instrument_version ?? "",
    scoring_method: assessment?.scoring_method ?? "",
    resultValues: Object.fromEntries(
      (assessment?.results ?? []).map((result) => [
        result.component_key,
        String(result.numeric_value ?? result.coded_value ?? ""),
      ])
    ) as Record<string, string>,
  });

  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const previewController = useRef<AbortController | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewMessage, setPreviewMessage] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [appliedPreview, setAppliedPreview] = useState<{ assessedAt?: string; preview: AssessmentPdfPreview } | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

  useLayoutEffect(() => () => {
    previewController.current?.abort();
    previewController.current = null;
  }, []);
  const [error, setError] = useState<{
    field: string;
    message: string;
  } | null>(null);

  function fieldProps(field: string) {
    return {
      id: `${id}-${field}`,
      "aria-invalid": error?.field === field || undefined,
      "aria-describedby":
        error?.field === field ? `${id}-${field}-error` : undefined,
    };
  }

  function fieldMessage(field: string) {
    return error?.field === field ? (
      <p
        id={`${id}-${field}-error`}
        className="mt-1 text-xs text-[color:var(--cqf-danger)]"
      >
        {error.message}
      </p>
    ) : null;
  }

  function reject(field: string, message: string) {
    setError({ field, message });
    const target = document.getElementById(`${id}-${field}`);
    const details = target?.closest("details");
    if (details) {
      details.open = true;
      setDetailsOpen(true);
    }
    target?.focus();
  }

  const selectedFileError = file ? validateAssessmentPdf(file) : null;
  const draftDate = isoDateFromInput(draft.assessed_at);
  const requiresPdf =
    draftDate !== null && isPreAdmissionAssessment(draftDate, admissionDate);

  const definition = findAssessmentInstrument(
    catalog,
    draft.instrument
  );

  const originalDefinition = assessment
    ? findAssessmentInstrument(catalog, assessment.instrument)
    : undefined;

  const preserveHistoricalResults =
    assessment !== undefined &&
    !isSupportedAssessmentRecord(assessment, originalDefinition);

  const structured = Boolean(definition?.result_formats.length);
  const optionalComponents = definition?.optional_components ?? [];

  const resultFormat = definition?.result_formats.find(
    (candidate) =>
      candidate.scoring_method === draft.scoring_method
  );

  const linkedEventMissing =
    draft.auth_event_id !== "" &&
    !events.some(
      (event) => String(event.id) === draft.auth_event_id
    );

  function changeInstrument(value: string) {
    const nextDefinition = findAssessmentInstrument(catalog, value);

    setDraft((previous) => {
      const previousDefinition = findAssessmentInstrument(
        catalog,
        previous.instrument
      );

      const previousInstrument =
        previousDefinition?.instrument ??
        previous.instrument.trim().toLowerCase();

      const nextInstrument =
        nextDefinition?.instrument ??
        value.trim().toLowerCase();

      if (previousInstrument === nextInstrument) {
        return { ...previous, instrument: value };
      }

      return {
        ...previous,
        instrument: value,
        score: "",
        instrument_version: "",
        scoring_method:
          nextDefinition?.result_formats.length === 1
            ? nextDefinition.result_formats[0].scoring_method
            : "",
        resultValues: {},
      };
    });

    if (definition?.instrument !== nextDefinition?.instrument) setDetailsOpen(false);
    setError(null);
  }

  function changeComponent(key: string, value: string) {
    setDraft((previous) => ({
      ...previous,
      resultValues: {
        ...previous.resultValues,
        [key]: value,
      },
    }));
  }

  function cancelPreview() {
    previewController.current?.abort();
    previewController.current = null;
    setPreviewBusy(false);
  }

  function changeFile(nextFile: File | null) {
    cancelPreview();
    setFile(nextFile);
    setPreviewMessage(null);
    setPreviewError(null);
    setError(null);
    if (appliedPreview) {
      setDraft((previous) => ({
        ...previous,
        instrument: "",
        score: "",
        assessed_at: "",
        assessed_time: "",
        instrument_version: "",
        scoring_method: "",
        resultValues: {},
      }));
    }
    setAppliedPreview(null);
    setReviewed(false);
    setDetailsOpen(false);
  }

  async function extractDetails() {
    if (!file || selectedFileError || busy || previewController.current || appliedPreview) return;

    const controller = new AbortController();
    previewController.current = controller;
    setPreviewBusy(true);
    setPreviewMessage(null);
    setPreviewError(null);
    setError(null);

    try {
      const preview = await previewAssessmentPdf(file, controller.signal);
      if (controller.signal.aborted || previewController.current !== controller) return;

      const importedDefinition = preview.instrument
        ? findAssessmentInstrument(catalog, preview.instrument.value)
        : undefined;

      if (preview.ambiguous || !importedDefinition) {
        setPreviewMessage(
          (preview.ambiguous
            ? "Conflicting assessment information was found. " +
              (preview.conflicts?.length
                ? `Check ${preview.conflicts.map((key) => conflictLabels[key]).join(", ")}. ` : "") +
              "Enter the correct values manually."
            : "No supported assessment was identified. Enter the values manually.") +
          (pdfOcrNotice(preview.ocr_status) ? ` ${pdfOcrNotice(preview.ocr_status)}` : "")
        );
        return;
      }

      const timestamp = preview.assessed_at?.value;
      const date = dateInputFromIso(timestamp);
      const validTimestamp = timestamp && isoDateFromInput(date) &&
        /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(timestamp)
        ? timestamp : undefined;
      const version = preview.instrument_version?.value ?? "";
      const format = importedDefinition.result_formats.find(
        (candidate) => candidate.scoring_method === preview.scoring_method?.value
      );
      const resultValues: Record<string, string> = {};
      for (const result of preview.results) {
        const component = (format?.components ?? importedDefinition.optional_components ?? []).find(
          (candidate) => candidate.component_key === result.component_key
        );
        if (!component) continue;
        const value = result.candidate.value;
        if (isValidAssessmentComponent({
          component_key: result.component_key,
          numeric_value: component.coded_values.length ? null : parseNumericInput(value),
          coded_value: component.coded_values.length ? value : null,
        }, component)) {
          resultValues[component.component_key] = component.coded_values.length ? value : String(Number(value));
        }
      }
      const numericScore = parseNumericInput(preview.score?.value ?? "");

      setDraft((previous) => ({
        ...previous,
        instrument: importedDefinition.instrument,
        score: !importedDefinition.result_formats.length &&
          numericScore !== null && isValidAssessmentScore(numericScore, importedDefinition)
          ? String(numericScore) : "",
        assessed_at: dateInputFromIso(validTimestamp),
        assessed_time: timeInputFromIso(validTimestamp),
        instrument_version: importedDefinition.version_options.includes(version) ? version : "",
        scoring_method: format?.scoring_method ??
          (importedDefinition.result_formats.length === 1
            ? importedDefinition.result_formats[0].scoring_method : ""),
        resultValues,
      }));
      setDetailsOpen(Boolean(importedDefinition.optional_components?.length && Object.keys(resultValues).length));
      setAppliedPreview({ assessedAt: validTimestamp, preview });
      setReviewed(false);
    } catch (cause) {
      if (controller.signal.aborted || previewController.current !== controller) return;
      if (cause instanceof PdfIntakeAccessError) {
        onCancel();
        return;
      }
      setPreviewError(
        "The PDF could not be processed. Retry extraction or enter the assessment manually."
      );
    } finally {
      if (previewController.current === controller) {
        previewController.current = null;
        setPreviewBusy(false);
      }
    }
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (busy || previewBusy || previewController.current) return;
    if (appliedPreview && !reviewed) {
      reject("review", "Review and confirm the extracted assessment before saving.");
      return;
    }

    const instrument = draft.instrument.trim();

    if (!instrument) {
      reject("instrument", "Enter an assessment instrument.");
      return;
    }

    const isoDate = isoDateFromInput(draft.assessed_at);

    if (isoDate === null) {
      reject("assessed_at", "Enter a valid assessment date in MM/DD/YYYY format.");
      return;
    }

    const originalDate = dateInputFromIso(assessment?.assessed_at);

    const originalTime = timeInputFromIso(assessment?.assessed_at);
    const timestampUnchanged =
      assessment !== undefined &&
      draft.assessed_at === originalDate &&
      draft.assessed_time === originalTime;

    if (!timestampUnchanged) {
      const dateError = getAssessmentDateError(isoDate, undefined, false, dateOfBirth);

      if (dateError) {
        reject("assessed_at", dateError);
        return;
      }

      if (requiresPdf && !hasSupportingPdf && (!file || selectedFileError)) {
        if (assessment) {
          reject(
            "assessed_at",
            "Upload a supporting PDF to this assessment before changing its date to before admission."
          );
        } else {
          reject("pdf", "A pre-admission assessment requires a supporting PDF.");
        }
        return;
      }
    }

    const timeField = document.getElementById(`${id}-assessed_time`);
    if (
      (timeField instanceof HTMLInputElement && timeField.validity.badInput) ||
      (draft.assessed_time &&
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.assessed_time))
    ) {
      reject("assessed_time", "Enter a valid assessment time.");
      return;
    }

    const importedTimestamp = appliedPreview?.assessedAt;
    const importedTimestampUnchanged =
      importedTimestamp &&
      draft.assessed_at === dateInputFromIso(importedTimestamp) &&
      draft.assessed_time === timeInputFromIso(importedTimestamp);

    const assessedAt =
      timestampUnchanged && assessment
        ? assessment.assessed_at
        : importedTimestampUnchanged && importedTimestamp
          ? importedTimestamp
          : draft.assessed_time
            ? `${isoDate}T${draft.assessed_time}`
            : isoDate;

    if (file && selectedFileError) {
      reject("pdf", selectedFileError);
      return;
    }

    const payload: ClinicalAssessmentPayload = {
      instrument: definition?.instrument ?? instrument,
      score: null,
      assessed_at: assessedAt,
      loc: draft.loc.trim() || null,
      source: assessment?.source ?? (appliedPreview ? "imported" : "manual"),
      ...(file && appliedPreview?.preview.score_proof ? { score_proof: appliedPreview.preview.score_proof } : {}),
      auth_event_id:
        draft.auth_event_id === ""
          ? null
          : Number(draft.auth_event_id),
    };

    if (preserveHistoricalResults && assessment) {
      payload.instrument = assessment.instrument;
      payload.score = assessment.score;

      setError(null);
      onSave(payload, null);
      return;
    }

    const instrumentVersion = draft.instrument_version.trim();

    if (definition?.version_required && !instrumentVersion) {
      reject("version", "Select the instrument version.");
      return;
    }

    if (
      definition &&
      instrumentVersion &&
      !definition.version_options.includes(instrumentVersion)
    ) {
      reject("version", "Select a supported instrument version.");
      return;
    }

    if (structured) {
      if (!resultFormat) {
        reject("scoring_method", "Select the scoring method.");
        return;
      }

      const results: ClinicalAssessmentResult[] = [];

      for (const component of resultFormat.components) {
        const value =
          draft.resultValues[component.component_key]?.trim() ?? "";

        if (!value) {
          if (component.required) {
            reject(component.component_key, `Enter a result for ${component.label}.`);
            return;
          }

          continue;
        }

        const result: ClinicalAssessmentResult = {
          component_key: component.component_key,
          numeric_value:
            component.coded_values.length > 0
              ? null
              : parseNumericInput(value),
          coded_value:
            component.coded_values.length > 0 ? value : null,
        };

        if (!isValidAssessmentComponent(result, component)) {
          reject(component.component_key, `Enter a valid result for ${component.label}.`);
          return;
        }

        results.push(result);
      }

      payload.results = results;
      payload.scoring_method = resultFormat.scoring_method;
    } else {
      const score = parseNumericInput(draft.score);

      if (
        score === null ||
        !isValidAssessmentScore(score, definition)
      ) {
        reject(
          "score",
          definition
            ? `Enter a valid ${definition.instrument} score between ` +
                `${definition.min_score} and ${definition.max_score}.`
            : "Enter a finite numeric score."
        );

        return;
      }

      payload.score = score;

      const results: ClinicalAssessmentResult[] = [];
      for (const component of optionalComponents) {
        const value = draft.resultValues[component.component_key]?.trim() ?? "";
        const field = document.getElementById(`${id}-${component.component_key}`);
        if (field instanceof HTMLInputElement && field.validity.badInput) {
          reject(component.component_key, `Enter a valid result for ${component.label}.`);
          return;
        }
        if (!value) continue;

        const result: ClinicalAssessmentResult = {
          component_key: component.component_key,
          numeric_value: parseNumericInput(value),
          coded_value: null,
        };
        if (!isValidAssessmentComponent(result, component)) {
          reject(component.component_key, `Enter a valid result for ${component.label}.`);
          return;
        }
        results.push(result);
      }

      const totalError = getOptionalComponentTotalError(score, results, optionalComponents);
      if (totalError) {
        reject("score", totalError);
        return;
      }

      if (optionalComponents.length || (assessment?.results?.length ?? 0) > 0) {
        payload.results = results;
      }

      if (assessment?.scoring_method != null) {
        payload.scoring_method = draft.scoring_method || null;
      }
    }

    if (instrumentVersion || assessment?.instrument_version != null) {
      payload.instrument_version = instrumentVersion || null;
    }

    setError(null);
    onSave(payload, file);
  }

  return (
    <form
      aria-labelledby={`${id}-heading`}
      onSubmit={handleSubmit}
      onChange={(event) => {
        const targetId = event.target.id;
        if (appliedPreview && targetId !== `${id}-review`) setReviewed(false);

        if (
          error &&
          (targetId === `${id}-${error.field}` ||
            targetId === `${id}-scoring_method` ||
            (error.field === "pdf" && targetId === `${id}-assessed_at`))
        ) {
          setError(null);
        }
      }}
      className="space-y-3 [&_[aria-invalid=true]]:border-[var(--cqf-danger)]"
      noValidate
    >
      <h4 id={`${id}-heading`} className="text-sm font-semibold">
        {assessment ? "Edit clinical assessment" : "Record clinical assessment"}
      </h4>

      <p className="text-xs text-[color:var(--cqf-text-secondary)]">
        Record results from a completed assessment.
        Reference score ranges do not establish a diagnosis or determine treatment.
      </p>

      {error && <Notice tone="danger">{error.message}</Notice>}

      {preserveHistoricalResults && assessment && (
        <>
          <Notice tone="warning">
            This assessment uses a historical or unsupported result format.
            Its recorded results will be preserved.
            You may correct the date, level of care or timeline association.
          </Notice>

          <AssessmentResultDisplay
            assessment={assessment}
            catalog={catalog}
          />
        </>
      )}

      {!assessment && (
        <div className="space-y-2 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] p-3 text-xs">
          <label htmlFor={`${id}-pdf`} className={labelClass}>
            {requiresPdf ? "Supporting PDF (required)" : "Supporting PDF (optional)"}
          </label>

          <input
            {...fieldProps("pdf")}
            aria-invalid={!!selectedFileError || error?.field === "pdf" || undefined}
            aria-describedby={
              selectedFileError || error?.field === "pdf"
                ? `${id}-pdf-error`
                : undefined
            }
            required={requiresPdf}
            ref={fileInput}
            type="file"
            accept=".pdf,application/pdf"
            disabled={busy}
            onChange={(event) => {
              changeFile(event.target.files?.[0] ?? null);
            }}
            className={inputClass}
          />

          <span className="block text-[color:var(--cqf-text-secondary)]">
            PDF only, maximum 10 MiB.
            {requiresPdf && " Confirm that the document belongs to this patient and facility."}
          </span>

          {file && (
            <Button
              disabled={busy}
              onClick={() => {
                if (fileInput.current) fileInput.current.value = "";
                changeFile(null);
              }}
            >
              Clear selected PDF
            </Button>
          )}

          {file && !selectedFileError && !appliedPreview && (
            <div className="flex flex-wrap items-center gap-2">
              {previewBusy ? (
                <>
                  <span role="status">Extracting assessment details...</span>
                  <Button onClick={cancelPreview}>Cancel extraction</Button>
                </>
              ) : (
                <Button className="border-[var(--cqf-accent)] bg-[var(--cqf-accent-subtle)] text-[color:var(--cqf-accent)]" disabled={busy} onClick={() => void extractDetails()}>
                  Extract assessment details
                </Button>
              )}
              {!previewBusy && (
                <span className={helpClass}>
                  Extracting replaces the instrument, results, date and time fields.
                </span>
              )}
            </div>
          )}

          {previewMessage && <Notice tone="warning">{previewMessage}</Notice>}
          {previewError && <Notice tone="danger">{previewError}</Notice>}

          {!selectedFileError && fieldMessage("pdf")}

          {selectedFileError && (
            <div id={`${id}-pdf-error`}>
              <Notice tone="danger">{selectedFileError}</Notice>
            </div>
          )}
        </div>
      )}

      <fieldset
        disabled={busy || previewBusy}
        className="grid min-w-0 gap-3 sm:grid-cols-2"
      >
        <div className="min-w-0">
          <label
            className={labelClass}
            htmlFor={`${id}-instrument`}
          >
            Instrument
          </label>

          <input
            {...fieldProps("instrument")}
            list={`${id}-instruments`}
            className={inputClass}
            required
            disabled={preserveHistoricalResults}
            value={draft.instrument}
            onChange={(event) =>
              changeInstrument(event.target.value)
            }
            onBlur={() => {
              if (definition && !preserveHistoricalResults) {
                setDraft((previous) => ({
                  ...previous,
                  instrument: definition.instrument,
                }));
              }
            }}
          />

          {fieldMessage("instrument")}

          <datalist id={`${id}-instruments`}>
            {catalog.map((instrument) => (
              <option
                key={instrument.instrument}
                value={instrument.instrument}
              />
            ))}
          </datalist>

          {!preserveHistoricalResults && (
            <p className={helpClass}>
              Choose an instrument or enter a custom instrument name.
            </p>
          )}
        </div>

        {!preserveHistoricalResults &&
          definition &&
          definition.version_options.length > 0 && (
            <div className="min-w-0">
              <SelectField
                {...fieldProps("version")}
                label={
                  definition.version_required
                    ? "Instrument version"
                    : "Instrument version (optional)"
                }
                value={draft.instrument_version}
                required={definition.version_required}
                onChange={(event) =>
                  setDraft((previous) => ({
                    ...previous,
                    instrument_version: event.target.value,
                  }))
                }
              >
                <option value="">Select version</option>

                {definition.version_options.map((version) => (
                  <option key={version} value={version}>
                    {version}
                  </option>
                ))}
              </SelectField>
              {fieldMessage("version")}
            </div>
          )}

        {!preserveHistoricalResults && !definition && (
          <div className="min-w-0">
            <label
              className={labelClass}
              htmlFor={`${id}-version`}
            >
              Instrument version (optional)
            </label>

            <input
              {...fieldProps("version")}
              value={draft.instrument_version}
              maxLength={64}
              className={inputClass}
              onChange={(event) =>
                setDraft((previous) => ({
                  ...previous,
                  instrument_version: event.target.value,
                }))
              }
            />
            {fieldMessage("version")}
          </div>
        )}

        {!preserveHistoricalResults && !structured && (
          <div className="min-w-0">
            <label className={labelClass} htmlFor={`${id}-score`}>
              Score
            </label>

            <input
              {...fieldProps("score")}
              type="number"
              required
              min={definition?.min_score ?? undefined}
              max={definition?.max_score ?? undefined}
              step={definition?.whole_number ? 1 : "any"}
              value={draft.score}
              onChange={(event) =>
                setDraft((previous) => ({
                  ...previous,
                  score: event.target.value,
                }))
              }
              className={inputClass}
            />

            {fieldMessage("score")}

            {definition &&
              definition.min_score !== null &&
              definition.max_score !== null && (
                <p className={helpClass}>
                  Allowed range: {definition.min_score}–{definition.max_score}.
                </p>
              )}
          </div>
        )}

        {!preserveHistoricalResults && !structured && optionalComponents.length > 0 && (
          <details
            className="min-w-0 space-y-2 sm:col-span-2"
            open={detailsOpen}
            onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
          >
            <summary className="cursor-pointer text-xs font-medium">
              Show details (optional)
            </summary>
            <p className={helpClass}>
              Record only scores documented on the assessment. Leave missing component scores blank.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {optionalComponents.map((component) => (
                <div key={component.component_key} className="min-w-0">
                  <label className={labelClass} htmlFor={`${id}-${component.component_key}`}>
                    {component.label}
                  </label>
                  <input
                    {...fieldProps(component.component_key)}
                    type="number"
                    min={component.min_score ?? undefined}
                    max={component.max_score ?? undefined}
                    step={component.score_step ?? (component.whole_number ? 1 : "any")}
                    className={inputClass}
                    value={draft.resultValues[component.component_key] ?? ""}
                    onChange={(event) => changeComponent(component.component_key, event.target.value)}
                  />
                  {fieldMessage(component.component_key)}
                  <p className={helpClass}>
                    {component.allowed_scores?.length
                      ? `Allowed scores: ${component.allowed_scores.join(", ")}.`
                      : `Allowed range: ${component.min_score}–${component.max_score}.`}
                  </p>
                </div>
              ))}
            </div>
          </details>
        )}

        {!preserveHistoricalResults && structured && definition && (
          <>
            <div className="min-w-0">
              <SelectField
                {...fieldProps("scoring_method")}
                label="Scoring method"
                required
                value={draft.scoring_method}
                onChange={(event) =>
                  setDraft((previous) => ({
                    ...previous,
                    scoring_method: event.target.value,
                    resultValues: {},
                  }))
                }
              >
                <option value="">Select scoring method</option>

                {definition.result_formats.map((format) => (
                  <option
                    key={format.scoring_method}
                    value={format.scoring_method}
                  >
                    {format.label}
                  </option>
                ))}
              </SelectField>
              {fieldMessage("scoring_method")}
            </div>

            {resultFormat?.components.map((component) =>
              component.coded_values.length > 0 ? (
                <div key={component.component_key} className="min-w-0">
                  <SelectField
                    {...fieldProps(component.component_key)}
                    label={component.label}
                    required={component.required}
                    value={
                      draft.resultValues[component.component_key] ?? ""
                    }
                    onChange={(event) =>
                      changeComponent(
                        component.component_key,
                        event.target.value
                      )
                    }
                  >
                    <option value="">Select documented result</option>

                    {component.coded_values.map((value) => (
                      <option key={value} value={value}>
                        {formatAssessmentCode(value)}
                      </option>
                    ))}
                  </SelectField>
                  {fieldMessage(component.component_key)}
                </div>
              ) : (
                <div
                  key={component.component_key}
                  className="min-w-0"
                >
                  <label
                    className={labelClass}
                    htmlFor={`${id}-${component.component_key}`}
                  >
                    {component.label}
                  </label>

                  <input
                    {...fieldProps(component.component_key)}
                    type="number"
                    required={component.required}
                    min={component.min_score ?? undefined}
                    max={component.max_score ?? undefined}
                    step={
                      component.score_step ??
                      (component.whole_number ? 1 : "any")
                    }
                    className={inputClass}
                    value={
                      draft.resultValues[component.component_key] ?? ""
                    }
                    onChange={(event) =>
                      changeComponent(
                        component.component_key,
                        event.target.value
                      )
                    }
                  />

                  {fieldMessage(component.component_key)}

                  <p className={helpClass}>
                    Allowed range: {component.min_score}–{component.max_score}.
                  </p>
                </div>
              )
            )}
          </>
        )}

        <div className="min-w-0">
          <label
            className={labelClass}
            htmlFor={`${id}-assessed_at`}
          >
            Assessed at
          </label>

          <input
            {...fieldProps("assessed_at")}
            type="text"
            required
            value={draft.assessed_at}
            onChange={(event) =>
              setDraft((previous) => ({
                ...previous,
                assessed_at: formatDateInput(event.target.value),
                assessed_time:
                  (assessment || appliedPreview?.assessedAt) &&
                  previous.assessed_at === dateInputFromIso(assessment?.assessed_at ?? appliedPreview?.assessedAt) &&
                  previous.assessed_time === timeInputFromIso(assessment?.assessed_at ?? appliedPreview?.assessedAt) &&
                  formatDateInput(event.target.value) !== previous.assessed_at
                    ? ""
                    : previous.assessed_time,
              }))
            }
            placeholder="__/__/____"
            inputMode="numeric"
            maxLength={10}
            className={inputClass}
            aria-describedby={
              error?.field === "assessed_at"
                ? `${id}-assessed_at-error ${id}-date-help`
                : `${id}-date-help`
            }
          />

          {fieldMessage("assessed_at")}
          <p id={`${id}-date-help`} className={helpClass}>
            Enter MM/DD/YYYY. Slashes are inserted automatically.
          </p>
        </div>

        <div className="min-w-0">
          <label className={labelClass} htmlFor={`${id}-assessed_time`}>
            Assessment time (optional)
          </label>

          <input
            {...fieldProps("assessed_time")}
            type="time"
            step={60}
            value={draft.assessed_time}
            onChange={(event) =>
              setDraft((previous) => ({
                ...previous,
                assessed_time: event.target.value,
              }))
            }
            className={inputClass}
          />

          {fieldMessage("assessed_time")}
        </div>

        <div className="min-w-0">
          <label className={labelClass} htmlFor={`${id}-loc`}>
            Level of care (optional)
          </label>

          <input
            id={`${id}-loc`}
            type="text"
            value={draft.loc}
            className={inputClass}
            onChange={(event) =>
              setDraft((previous) => ({
                ...previous,
                loc: event.target.value,
              }))
            }
          />
        </div>

        <SelectField
          label="Timeline event (optional)"
          value={draft.auth_event_id}
          onChange={(event) =>
            setDraft((previous) => ({
              ...previous,
              auth_event_id: event.target.value,
            }))
          }
        >
          <option value="">Not linked</option>

          {linkedEventMissing && (
            <option value={draft.auth_event_id}>
              Event #{draft.auth_event_id} (details unavailable)
            </option>
          )}

          {events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.eventDate} — {event.eventType} — Event #{event.id}
            </option>
          ))}
        </SelectField>
      </fieldset>


      {(appliedPreview?.preview.score || assessment?.original_score) && (() => {
        const original = appliedPreview?.preview.score
          ? { score: Number(appliedPreview.preview.score.value), instrument: appliedPreview.preview.instrument?.value }
          : assessment?.original_score;
        if (!original || (parseNumericInput(draft.score) === original.score &&
          draft.instrument === original.instrument)) return null;
        return <Notice tone="warning">
          Recorded result differs from the original extracted result ({original.instrument}: {original.score}).
          Verify the supporting PDF before saving.
        </Notice>;
      })()}

      {appliedPreview && (
        <div className="space-y-2 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] p-3">
          <Notice tone="warning">
            Review the extracted assessment against the PDF. Correct any inaccurate
            values and enter missing information before saving.
          </Notice>
          {pdfOcrNotice(appliedPreview.preview.ocr_status) && (
            <Notice tone="warning">{pdfOcrNotice(appliedPreview.preview.ocr_status)}</Notice>
          )}
          {appliedPreview.preview.response_status === "mismatch" && (
            <Notice tone="warning">
              The reported score differs from the calculated score. Check the responses and enter the correct score.
            </Notice>
          )}
          {appliedPreview.preview.response_status === "ambiguous" && (
            <Notice tone="warning">
              Some responses could not be interpreted unambiguously. Verify the responses and score manually.
            </Notice>
          )}
          {appliedPreview.preview.response_status === "incomplete" && (
            <Notice tone="warning">
              Not all responses could be read. Verify the score against the original assessment.
            </Notice>
          )}
          <AssessmentPreviewSources preview={appliedPreview.preview} />
          {appliedPreview.assessedAt && (
            <p className={helpClass}>
              Original PDF timestamp: {appliedPreview.assessedAt}
            </p>
          )}
          <label htmlFor={`${id}-review`} className="flex items-start gap-2 text-sm">
            <input
              {...fieldProps("review")}
              type="checkbox"
              checked={reviewed}
              disabled={busy}
              onChange={(event) => setReviewed(event.target.checked)}
            />
            I reviewed the results against the PDF and confirmed the patient and facility.
          </label>
          {fieldMessage("review")}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="primary"
          type="submit"
          disabled={busy || previewBusy || !!selectedFileError || (!!appliedPreview && !reviewed)}
        >
          {busy ? "Saving..." : "Save assessment"}
        </Button>

        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
