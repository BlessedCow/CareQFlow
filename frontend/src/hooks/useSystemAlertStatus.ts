import { useCallback, useEffect, useState } from "react";
import { fetchSystemAlertStatus, NotesAccessError } from "../api/notes";

const REFRESH_INTERVAL_MS = 30_000;

export function useSystemAlertStatus(enabled: boolean, sessionKey: string, refreshKey: unknown) {
  const [status, setStatus] = useState<{ sessionKey: string; pending: boolean } | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!enabled) {
      setStatus(null);
      return;
    }
    let request: AbortController | null = null;
    const load = () => {
      if (document.visibilityState === "hidden" || request) return;
      const controller = new AbortController();
      request = controller;
      void fetchSystemAlertStatus(controller.signal).then((pending) => {
        if (!controller.signal.aborted) {
          setStatus((previous) => previous?.sessionKey === sessionKey && previous.pending === pending
            ? previous : { sessionKey, pending });
        }
      }).catch((error: unknown) => {
        if (!controller.signal.aborted && error instanceof NotesAccessError) setStatus(null);
      }).finally(() => {
        if (request === controller) request = null;
      });
    };
    load();
    const timer = window.setInterval(load, REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("focus", load);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("focus", load);
    };
  }, [enabled, sessionKey, refreshKey, revision]);

  return { pending: enabled && status?.sessionKey === sessionKey && status.pending, refresh };
}
