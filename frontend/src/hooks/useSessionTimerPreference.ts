import { useEffect, useState } from "react";

const SESSION_TIMER_STORAGE_KEY = "carequeue.showSessionTimer";

export function useSessionTimerPreference() {
  const [showSessionTimer, setShowSessionTimer] = useState(() => {
    try {
      return window.localStorage.getItem(SESSION_TIMER_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SESSION_TIMER_STORAGE_KEY,
        String(showSessionTimer)
      );
    } catch {
      // Preference persistence is best effort.
    }
  }, [showSessionTimer]);

  return {
    showSessionTimer,
    setShowSessionTimer,
  };
}
