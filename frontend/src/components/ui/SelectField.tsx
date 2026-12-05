import { useId, type ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn";

interface SelectFieldProps extends ComponentPropsWithRef<"select"> {
  label: string;
}

export function SelectField({
  label,
  id,
  className,
  children,
  ...props
}: SelectFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <div className="min-w-0">
      <label
        htmlFor={fieldId}
        className="mb-1 block text-xs font-medium text-[color:var(--cqf-text-secondary)]"
      >
        {label}
      </label>
      <select
        {...props}
        id={fieldId}
        className={cn(
          "block min-h-[var(--cqf-control-height)] w-full min-w-0",
          "rounded-[var(--cqf-radius-sm)] border border-[var(--cqf-border-strong)]",
          "bg-[var(--cqf-surface)] px-2 py-1 text-[13px] text-[color:var(--cqf-text)]",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--cqf-focus)]",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "[color-scheme:light]",
          "[[data-cqf-theme=dark]_&]:[color-scheme:dark]",
          className
        )}
      >
        {children}
      </select>
    </div>
  );
}
