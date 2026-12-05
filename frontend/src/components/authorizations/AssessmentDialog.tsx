import { useEffect, useId, useRef, type ReactNode } from "react";

interface AssessmentDialogProps {
  title: string;
  busy: boolean;
  onClose: () => void;
  returnFocus: HTMLElement | null;
  children: ReactNode;
  wide?: boolean;
}

export function AssessmentDialog({
  title,
  busy,
  onClose,
  returnFocus,
  children,
  wide = false,
}: AssessmentDialogProps) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    return () => {
      if (returnFocus?.isConnected) returnFocus.focus();
    };
  }, [returnFocus]);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        className={`max-h-[90dvh] w-full ${
          wide ? "max-w-5xl" : "max-w-xl"
        } space-y-3 overflow-y-auto rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border)] bg-[var(--cqf-surface)] p-4 text-[color:var(--cqf-text)] shadow-xl`}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !busy) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
          if (event.key === "Tab") {
            const controls = Array.from(
              panel.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex="0"]'
              ) ?? []
            ).filter((element) => !element.matches(":disabled"));
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (!first || !last) {
              event.preventDefault();
            } else if (
              event.shiftKey &&
              (document.activeElement === first ||
                document.activeElement === panel.current)
            ) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        }}
      >
        <h3
          id={id}
          className="border-b border-[var(--cqf-border)] pb-2 text-sm font-semibold"
        >
          {title}
        </h3>
        {children}
      </div>
    </div>
  );
}
