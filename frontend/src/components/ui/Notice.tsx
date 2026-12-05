import type { ReactNode } from "react";
import { cn } from "../../utils/cn";

type NoticeTone = "info" | "success" | "warning" | "danger";

interface NoticeProps {
  tone?: NoticeTone;
  children: ReactNode;
}

const toneClasses: Record<NoticeTone, string> = {
  info: "border-[var(--cqf-info)] bg-[var(--cqf-info-surface)] text-[color:var(--cqf-info)]",
  success:
    "border-[var(--cqf-success)] bg-[var(--cqf-success-surface)] text-[color:var(--cqf-success)]",
  warning:
    "border-[var(--cqf-warning)] bg-[var(--cqf-warning-surface)] text-[color:var(--cqf-warning)]",
  danger:
    "border-[var(--cqf-danger)] bg-[var(--cqf-danger-surface)] text-[color:var(--cqf-danger)]",
};

export function Notice({ tone = "info", children }: NoticeProps) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "rounded-[var(--cqf-radius-sm)] border border-l-4 px-3 py-2 text-[13px]",
        "break-words",
        toneClasses[tone]
      )}
    >
      {children}
    </div>
  );
}
