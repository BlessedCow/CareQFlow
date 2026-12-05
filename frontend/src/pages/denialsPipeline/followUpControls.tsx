import { useId } from "react";
import { cn } from "../../utils/cn";

export const followUpControlClass = "w-full min-w-0 min-h-[var(--cqf-control-height)] rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)] bg-[var(--cqf-surface)] px-2 py-1.5 text-[13px] text-[color:var(--cqf-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--cqf-focus)] disabled:cursor-not-allowed disabled:opacity-60";

interface FieldPresentation {
  label: string;
  type?: "date" | "datetime-local" | "number" | "text" | "checkbox" | "textarea";
  options?: readonly string[];
  help?: string;
  required?: boolean;
  wide?: boolean;
}

export interface FollowUpField<T> extends FieldPresentation {
  key: keyof T;
}

function Field({ field, value, onChange }: {
  field: FieldPresentation;
  value: string | boolean;
  onChange: (value: string | boolean) => void;
}) {
  const id = useId();
  const text = typeof value === "string" ? value : "";
  const missing = !!field.required && !text.trim();
  const className = cn(followUpControlClass, missing && "border-[var(--cqf-warning)] bg-[var(--cqf-warning-surface)]");
  const description = field.help ? `${id}-help` : undefined;
  return (
    <div className={cn("min-w-0 space-y-1", field.wide && "sm:col-span-2 lg:col-span-3")}>
      {field.type === "checkbox" ? (
        <label className="flex min-h-[var(--cqf-control-height)] items-center gap-2 text-[13px] font-medium"><input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-describedby={description} />{field.label}</label>
      ) : (
        <>
          <label htmlFor={id} className="block text-xs font-medium text-[color:var(--cqf-text-secondary)]">{field.label}{missing && <span className="ml-1 text-[color:var(--cqf-warning)]">(needed)</span>}</label>
          {field.options ? (
            <select id={id} value={text} className={className} aria-required={field.required || undefined} aria-describedby={description} onChange={(e) => onChange(e.target.value)}>
              {text && !field.options.includes(text) && <option value={text}>{text} (current value)</option>}
              {field.options.map((option) => <option key={option} value={option}>{option || "Not recorded"}</option>)}
            </select>
          ) : field.type === "textarea" ? (
            <textarea id={id} value={text} rows={3} className={className} aria-required={field.required || undefined} aria-describedby={description} onChange={(e) => onChange(e.target.value)} />
          ) : (
            <input id={id} type={field.type ?? "text"} value={text} min={field.type === "number" ? 0 : undefined} step={field.type === "number" || field.type === "datetime-local" ? 1 : undefined} className={className} aria-required={field.required || undefined} aria-describedby={description} onChange={(e) => onChange(e.target.value)} />
          )}
        </>
      )}
      {field.help && <p id={description} className="text-xs text-[color:var(--cqf-text-muted)]">{field.help}</p>}
    </div>
  );
}

export function FollowUpFields<T extends object>({ fields, draft, onChange }: {
  fields: readonly FollowUpField<T>[];
  draft: T;
  onChange: (field: keyof T, value: string | boolean) => void;
}) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{fields.map((field) => {
    const value = draft[field.key];
    return <Field key={String(field.key)} field={field} value={typeof value === "boolean" ? value : String(value ?? "")} onChange={(next) => onChange(field.key, next)} />;
  })}</div>;
}


export function FollowUpFieldGroup<T extends object>({ title, description, fields, draft, onChange }: {
  title: string;
  description?: string;
  fields: readonly FollowUpField<T>[];
  draft: T;
  onChange: (field: keyof T, value: string | boolean) => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border)] p-3">
      <div>
        <h3 id={headingId} className="text-sm font-semibold">{title}</h3>
        {description && <p className="mt-1 text-xs text-[color:var(--cqf-text-secondary)]">{description}</p>}
      </div>
      <FollowUpFields fields={fields} draft={draft} onChange={onChange} />
    </section>
  );
}
