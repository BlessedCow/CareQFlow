import { useId, useRef, useState, type SubmitEvent } from "react";
import type { AuthEvent } from "../../api/authEvents";
import type {
  ClinicalAssessmentPayload,
  ClinicalAssessmentRecord,
} from "../../api/clinicalAssessments";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Notice";
import { SelectField } from "../ui/SelectField";
import { validateAssessmentPdf } from "./assessmentPdf";

interface ClinicalAssessmentFormProps {
  assessment?: ClinicalAssessmentRecord;
  events: AuthEvent[];
  busy: boolean;
  onSave: (payload: ClinicalAssessmentPayload, file: File | null) => void;
  onCancel: () => void;
}

const inputClass =
  "block w-full min-h-[var(--cqf-control-height)] rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)] disabled:opacity-50";
const labelClass =
  "mb-1 block text-xs font-medium text-[color:var(--cqf-text-secondary)]";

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

function isoDateFromInput(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const [, month, day, year] = match;
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 1 || m < 1 || m > 12 || d < 1) return null;
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (d > days[m - 1]) return null;
  return `${year}-${month}-${day}`;
}

export function ClinicalAssessmentForm({
  assessment,
  events,
  busy,
  onSave,
  onCancel,
}: ClinicalAssessmentFormProps) {
  const id = useId();
  const [draft, setDraft] = useState({
    instrument: assessment?.instrument ?? "",
    score: assessment === undefined ? "" : String(assessment.score),
    assessed_at: dateInputFromIso(assessment?.assessed_at),
    loc: assessment?.loc ?? "",
    auth_event_id:
      assessment?.auth_event_id == null ? "" : String(assessment.auth_event_id),
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selectedFileError = file ? validateAssessmentPdf(file) : null;
  const linkedEventMissing =
    draft.auth_event_id !== "" &&
    !events.some((event) => String(event.id) === draft.auth_event_id);

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const score = Number(draft.score);
    if (
      !draft.instrument.trim() ||
      !draft.score.trim() ||
      !Number.isFinite(score)
    ) {
      setError("Enter an instrument and a finite numeric score.");
      return;
    }
    const isoDate = isoDateFromInput(draft.assessed_at);
    if (isoDate === null) {
      setError("Enter a valid assessment date in MM/DD/YYYY format.");
      return;
    }
    const originalDate = dateInputFromIso(assessment?.assessed_at);
    const assessedAt =
      assessment && draft.assessed_at === originalDate
        ? assessment.assessed_at
        : isoDate;
    if (file) {
      const fileError = validateAssessmentPdf(file);
      if (fileError) return;
    }
    setError(null);
    onSave(
      {
        instrument: draft.instrument.trim(),
        score,
        assessed_at: assessedAt,
        loc: draft.loc.trim() || null,
        source: assessment?.source ?? "manual",
        auth_event_id:
          draft.auth_event_id === "" ? null : Number(draft.auth_event_id),
      },
      file
    );
  }

  return (
    <form
      aria-labelledby={`${id}-heading`}
      onSubmit={handleSubmit}
      className="space-y-3"
    >
      <h4 id={`${id}-heading`} className="text-sm font-semibold">
        {assessment ? "Edit clinical assessment" : "Record clinical assessment"}
      </h4>
      <p className="text-xs text-[color:var(--cqf-text-secondary)]">
        Enter the result of an assessment already completed. No score
        interpretation or calculation is performed.
      </p>
      {error && <Notice tone="danger">{error}</Notice>}
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        {(
          [
            ["instrument", "Instrument", "text", true],
            ["score", "Score", "number", true],
            ["assessed_at", "Assessed at", "text", true],
            ["loc", "Level of care (optional)", "text", false],
          ] as const
        ).map(([field, label, type, required]) => (
          <div key={field} className="min-w-0">
            <label className={labelClass} htmlFor={`${id}-${field}`}>
              {label}
            </label>
            <input
              id={`${id}-${field}`}
              type={type}
              step={type === "number" ? "any" : undefined}
              required={required}
              value={draft[field]}
              onChange={(event) => {
                const value =
                  field === "assessed_at"
                    ? formatDateInput(event.target.value)
                    : event.target.value;
                setDraft((previous) => ({ ...previous, [field]: value }));
              }}
              placeholder={field === "assessed_at" ? "__/__/____" : undefined}
              inputMode={field === "assessed_at" ? "numeric" : undefined}
              maxLength={field === "assessed_at" ? 10 : undefined}
              className={inputClass}
              aria-describedby={
                field === "assessed_at" ? `${id}-date-help` : undefined
              }
            />
            {field === "assessed_at" && (
              <p
                id={`${id}-date-help`}
                className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]"
              >
                Enter MM/DD/YYYY. Slashes are inserted automatically.{" "}
                {assessment &&
                  "Changing the date records a date only; leaving it unchanged preserves the original timestamp."}
              </p>
            )}
          </div>
        ))}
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
      {!assessment && (
        <div className="space-y-1 text-xs">
          <label htmlFor={`${id}-pdf`} className={labelClass}>
            Supporting PDF (optional)
          </label>
          <input
            id={`${id}-pdf`}
            ref={fileInput}
            type="file"
            accept=".pdf,application/pdf"
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setError(null);
            }}
            className={inputClass}
          />
          <span className="block text-[color:var(--cqf-text-secondary)]">
            PDF only, maximum 10 MiB. You may save without supporting evidence.
          </span>
          {file && (
            <Button
              disabled={busy}
              onClick={() => {
                if (fileInput.current) fileInput.current.value = "";
                setFile(null);
                setError(null);
              }}
            >
              Clear selected PDF
            </Button>
          )}
          {selectedFileError && (
            <Notice tone="danger">{selectedFileError}</Notice>
          )}
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="primary"
          type="submit"
          disabled={busy || !!selectedFileError}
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
