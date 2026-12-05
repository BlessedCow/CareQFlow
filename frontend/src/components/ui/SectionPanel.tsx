import { useId, type ReactNode } from "react";
import { cn } from "../../utils/cn";

interface SectionPanelProps {
  title: string;
  description?: string;
  className?: string;
  children: ReactNode;
}

export function SectionPanel({
  title,
  description,
  className,
  children,
}: SectionPanelProps) {
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "min-w-0 rounded-[var(--cqf-radius-md)] border",
        "border-[var(--cqf-border)] bg-[var(--cqf-surface)]",
        className
      )}
    >
      <header className="border-b border-[var(--cqf-border)] px-4 py-3">
        <h2 id={headingId} className="text-base font-semibold">
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-[13px] text-[color:var(--cqf-text-secondary)]">
            {description}
          </p>
        )}
      </header>
      <div className="min-w-0 p-4">{children}</div>
    </section>
  );
}
