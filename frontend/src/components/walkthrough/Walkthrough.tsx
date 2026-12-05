import { useState } from "react";
import { GripHorizontal } from "lucide-react";
import type { AppPage } from "../../types/navigation";
import { cn } from "../../utils/cn";
import { resolveWalkthroughSteps } from "./steps/resolveSteps";
import { useWalkthrough } from "./useWalkthrough";
import { useWalkthroughTarget } from "./useWalkthroughTarget";
import { useWalkthroughInteraction, useWalkthroughLoading } from "./useWalkthroughInteraction";
import { useWalkthroughPanel } from "./useWalkthroughPanel";

interface WalkthroughProps {
  darkMode: boolean;
  role: string;
  activePage: AppPage;
  initialStepId?: string | null;
  isReplay?: boolean;
  onPageChange: (page: AppPage) => void;
  onStepChange?: (stepId: string) => Promise<void>;
  onComplete: () => Promise<void>;
  onSkip: () => Promise<void>;
}

const controlClassName =
  "min-h-9 rounded-[var(--cqf-radius-sm)] px-3 text-sm font-medium " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "focus-visible:outline-[color:var(--cqf-focus)] " +
  "disabled:cursor-not-allowed disabled:opacity-50";

export function Walkthrough(props: WalkthroughProps) {
  return <RoleWalkthrough key={props.role} {...props} />;
}

function RoleWalkthrough({
  darkMode,
  role,
  activePage,
  initialStepId,
  isReplay = false,
  onPageChange,
  onStepChange,
  onComplete,
  onSkip,
}: WalkthroughProps) {
  const steps = resolveWalkthroughSteps(role);
  const [minimized, setMinimized] = useState(false);

  const {
    step,
    stepIndex,
    isFirstStep,
    isLastStep,
    isSaving,
    error,
    handleNext,
    handleBack,
    handleSkip,
  } = useWalkthrough({
    steps,
    activePage,
    initialStepId,
    onPageChange,
    onStepChange: isReplay ? undefined : onStepChange,
    onComplete,
    onSkip,
  });

  const targetRect = useWalkthroughTarget(activePage, step, !minimized);
  const onLessonPage = activePage === step.page;
  const spotlight = targetRect && {
    top: Math.max(0, targetRect.top - 4),
    left: Math.max(0, targetRect.left - 4),
    right: Math.min(window.innerWidth, targetRect.right + 4),
    bottom: Math.min(window.innerHeight, targetRect.bottom + 4),
  };
  const systemLoading = useWalkthroughLoading(
    !minimized && onLessonPage && step.page === "adminSystem"
  );
  const panel = useWalkthroughPanel(step.preferredCorner, targetRect);
  const shadeActive = !minimized && !!step.target;
  useWalkthroughInteraction(shadeActive, onLessonPage && !systemLoading ? step.target : undefined, panel.panelRef);

  const secondaryControlClassName = cn(
    controlClassName,
    "border border-[var(--cqf-border-strong)]",
    "text-[color:var(--cqf-text)] hover:bg-[var(--cqf-surface-hover)]"
  );

  return (
    <div data-cqf-theme={darkMode ? "dark" : "light"}>
      {shadeActive && (!spotlight || systemLoading) && (
        <div
          aria-hidden="true"
          data-testid="walkthrough-shade"
          className="pointer-events-none fixed inset-0 z-20 bg-black/55"
        />
      )}
      {spotlight && shadeActive && !systemLoading && (
        <div
          aria-hidden="true"
          data-testid="walkthrough-highlight"
          className="pointer-events-none fixed z-20 box-border rounded-[var(--cqf-radius-sm)] border-[3px] border-[var(--cqf-focus)]"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.right - spotlight.left,
            height: spotlight.bottom - spotlight.top,
            boxShadow: "0 0 0 100vmax rgba(0, 0, 0, 0.55)",
          }}
        />
      )}

      <section
        ref={panel.panelRef}
        aria-label="CareQFlow walkthrough"
        data-corner={panel.position ? "custom" : panel.corner}
        style={panel.position ?? undefined}
        className={cn(
          "fixed z-30 w-[calc(100%-2rem)] max-w-sm",
          !panel.position && (panel.corner.startsWith("top") ? "top-4" : "bottom-4"),
          !panel.position && (panel.corner.endsWith("right") ? "right-4" : "left-4"),
          "max-h-[calc(100dvh-2rem)] overflow-y-auto",
          "rounded-[var(--cqf-radius-md)] border border-[var(--cqf-border-strong)]",
          "bg-[var(--cqf-surface)] text-[color:var(--cqf-text)]",
          "shadow-[var(--cqf-shadow-floating)]"
        )}
      >
        <div className="flex justify-center px-3 pt-1">
          <button
            type="button"
            aria-label="Move walkthrough panel"
            title="Drag to move, or use the arrow keys"
            className="touch-none cursor-grab rounded px-4 text-[color:var(--cqf-text-secondary)] active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-[color:var(--cqf-focus)]"
            onPointerDown={panel.handlePointerDown}
            onPointerMove={panel.handlePointerMove}
            onPointerUp={panel.handlePointerEnd}
            onPointerCancel={panel.handlePointerEnd}
            onLostPointerCapture={panel.handlePointerEnd}
            onKeyDown={panel.handleKeyDown}
          >
            <GripHorizontal aria-hidden="true" size={20} />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cqf-border)] px-3 py-2">
          <p className="text-xs font-semibold text-[color:var(--cqf-text-secondary)]">
            {isReplay
              ? "CareQFlow walkthrough replay"
              : "CareQFlow orientation"}
          </p>
          <button
            type="button"
            disabled={isSaving}
            aria-expanded={!minimized}
            aria-controls="carequeue-walkthrough-content"
            onClick={() => setMinimized((current) => !current)}
            className={secondaryControlClassName}
          >
            {minimized ? "Expand walkthrough" : "Minimize walkthrough"}
          </button>
        </div>

        <div
          id="carequeue-walkthrough-content"
          hidden={minimized}
          className="p-3"
        >
          <div aria-live="polite" aria-atomic="true">
            <p className="text-xs font-medium text-[color:var(--cqf-accent)]">
              Step {stepIndex + 1} of {steps.length}
            </p>
            <h2 className="mt-1 text-base font-semibold">{systemLoading ? "Loading system information" : step.title}</h2>
          </div>

          <p className="mt-2 text-sm leading-relaxed text-[color:var(--cqf-text-secondary)]">
            {systemLoading ? "Loading, please wait until System finishes loading." : step.description}
          </p>

          {!onLessonPage ? (
            <button
              type="button"
              onClick={() => onPageChange(step.page)}
              className={cn(secondaryControlClassName, "mt-3")}
            >
              Return to walkthrough page
            </button>
          ) : step.target && !targetRect && !systemLoading ? (
            <p className="mt-3 text-xs text-[color:var(--cqf-text-secondary)]">
              The highlighted control may be offscreen or unavailable. You can
              continue without it or minimize the walkthrough to navigate.
            </p>
          ) : null}

          {error && (
            <p
              role="alert"
              className="mt-3 rounded-[var(--cqf-radius-sm)] bg-[var(--cqf-danger-surface)] p-2 text-sm text-[color:var(--cqf-danger)]"
            >
              {error}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cqf-border)] pt-3">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSkip()}
              className={cn(
                controlClassName,
                "text-[color:var(--cqf-text-secondary)] hover:bg-[var(--cqf-surface-hover)]"
              )}
            >
              {isReplay ? "Close walkthrough" : "Skip walkthrough"}
            </button>

            <div className="flex gap-2">
              {!isFirstStep && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleBack()}
                  className={secondaryControlClassName}
                >
                  Back
                </button>
              )}

              <button
                type="button"
                disabled={isSaving || systemLoading}
                onClick={() => void handleNext()}
                className={cn(
                  controlClassName,
                  "bg-[var(--cqf-accent)] text-[color:var(--cqf-accent-text)]",
                  "hover:bg-[var(--cqf-accent-hover)]"
                )}
              >
                {isSaving ? "Saving..." : isLastStep ? "Finish" : "Next"}
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
