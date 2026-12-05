import { useLayoutEffect, useState } from "react";

export function useNotesResource<T>(load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [attempt, setAttempt] = useState(0);

  useLayoutEffect(() => {
    setValue(null);
    setError(null);
    setLoading(enabled);
    if (!enabled) return;
    const controller = new AbortController();
    void load(controller.signal).then((result) => {
      if (!controller.signal.aborted) setValue(result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to load notes.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [load, enabled, attempt]);

  return {
    value: enabled ? value : null,
    error: enabled ? error : null,
    loading: enabled && loading,
    setValue,
    reload: () => setAttempt((current) => current + 1),
  };
}
