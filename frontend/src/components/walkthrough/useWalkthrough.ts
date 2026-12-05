import { useEffect, useRef, useState } from "react";
import type { AppPage } from "../../types/navigation";
import type { WalkthroughStep } from "./types";

interface UseWalkthroughOptions {
  steps: readonly WalkthroughStep[];
  activePage: AppPage;
  initialStepId?: string | null;
  onPageChange: (page: AppPage) => void;
  onStepChange?: (stepId: string) => Promise<void>;
  onComplete: () => Promise<void>;
  onSkip: () => Promise<void>;
}

function getInitialStepIndex(
  steps: readonly WalkthroughStep[],
  initialStepId?: string | null
): number {
  if (!initialStepId) {
    return 0;
  }

  const savedStepIndex = steps.findIndex((step) => step.id === initialStepId);

  return savedStepIndex >= 0 ? savedStepIndex : 0;
}

export function useWalkthrough({
  steps,
  activePage,
  initialStepId,
  onPageChange,
  onStepChange,
  onComplete,
  onSkip,
}: UseWalkthroughOptions) {
  const [stepIndex, setStepIndex] = useState(() =>
    getInitialStepIndex(steps, initialStepId)
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const transitionInFlightRef = useRef(false);
  const lastEnteredStepRef = useRef<string | null>(null);

  const step = steps[stepIndex];
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === steps.length - 1;

  useEffect(() => {
    if (lastEnteredStepRef.current === step.id) {
      return;
    }

    lastEnteredStepRef.current = step.id;

    if (activePage !== step.page) {
      onPageChange(step.page);
    }
  }, [activePage, onPageChange, step.id, step.page]);

  const handleNext = async () => {
    if (transitionInFlightRef.current) {
      return;
    }

    setError(null);

    if (!isLastStep) {
      const nextStepIndex = stepIndex + 1;
      const nextStep = steps[nextStepIndex];

      if (!onStepChange) {
        setStepIndex(nextStepIndex);
        return;
      }

      transitionInFlightRef.current = true;
      setIsSaving(true);

      try {
        await onStepChange(nextStep.id);
        setStepIndex(nextStepIndex);
      } catch (caughtError) {
        setError(
          caughtError instanceof Error
            ? caughtError.message
            : "Unable to save walkthrough progress."
        );
      } finally {
        transitionInFlightRef.current = false;
        setIsSaving(false);
      }

      return;
    }

    transitionInFlightRef.current = true;
    setIsSaving(true);

    try {
      await onComplete();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Unable to complete walkthrough."
      );
    } finally {
      transitionInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const handleBack = async () => {
    if (isFirstStep || transitionInFlightRef.current) {
      return;
    }

    setError(null);

    const previousStepIndex = stepIndex - 1;
    const previousStep = steps[previousStepIndex];

    if (!onStepChange) {
      setStepIndex(previousStepIndex);
      return;
    }

    transitionInFlightRef.current = true;
    setIsSaving(true);

    try {
      await onStepChange(previousStep.id);
      setStepIndex(previousStepIndex);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Unable to save walkthrough progress."
      );
    } finally {
      transitionInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSkip = async () => {
    if (transitionInFlightRef.current) {
      return;
    }

    transitionInFlightRef.current = true;
    setError(null);
    setIsSaving(true);

    try {
      await onSkip();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Unable to skip walkthrough."
      );
    } finally {
      transitionInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  return {
    step,
    stepIndex,
    isFirstStep,
    isLastStep,
    isSaving,
    error,
    handleNext,
    handleBack,
    handleSkip,
  };
}
