import { cn } from "../../utils/cn";

export type StatusTone = "neutral" | "success" | "warning" | "danger" | "info";

interface StatusIndicatorProps {
  label: string;
  tone?: StatusTone;
}

const toneClasses: Record<StatusTone, string> = {
  neutral: "text-[color:var(--cqf-text-secondary)]",
  success: "text-[color:var(--cqf-success)]",
  warning: "text-[color:var(--cqf-warning)]",
  danger: "text-[color:var(--cqf-danger)]",
  info: "text-[color:var(--cqf-info)]",
};

export function StatusIndicator({
  label,
  tone = "neutral",
}: StatusIndicatorProps) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex w-fit items-center gap-1.5 whitespace-nowrap text-xs font-semibold",
        toneClasses[tone]
      )}
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full bg-current"
      />
      {label}
    </span>
  );
}
