import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDashboardCardSettings } from "../useDashboardCardSettings";
import { useSessionTimerPreference } from "../useSessionTimerPreference";
import { useWorkflowViewMode } from "../useWorkflowViewMode";

function usePreferences() {
  return {
    dashboard: useDashboardCardSettings(),
    timer: useSessionTimerPreference(),
    workflow: useWorkflowViewMode(),
  };
}

describe("workspace preference storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["unavailable", "blocked"])("remains usable when storage is %s", (mode) => {
    vi.stubGlobal("localStorage", mode === "unavailable" ? undefined : {
      getItem: () => { throw new DOMException("Storage blocked", "SecurityError"); },
      setItem: () => { throw new DOMException("Storage blocked", "SecurityError"); },
    });
    const { result } = renderHook(usePreferences);
    expect(result.current.timer.showSessionTimer).toBe(false);
    expect(result.current.workflow.workflowViewMode).toBe("relaxed");
    expect(result.current.dashboard.dashboardCardSettings.kpis).toBe(true);
    act(() => {
      result.current.timer.setShowSessionTimer(true);
      result.current.workflow.setWorkflowViewMode("detailed");
      result.current.dashboard.handleToggleDashboardCard("kpis");
    });
    expect(result.current.timer.showSessionTimer).toBe(true);
    expect(result.current.workflow.workflowViewMode).toBe("detailed");
    expect(result.current.dashboard.dashboardCardSettings.kpis).toBe(false);
  });

  it("restores and persists preferences when storage is available", () => {
    const values = new Map([
      ["carequeue.showSessionTimer", "true"],
      ["carequeue.workflowViewMode", "detailed"],
      ["carequeue.dashboardCardSettings", JSON.stringify({ kpis: false })],
    ]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    });
    const { result } = renderHook(usePreferences);
    expect(result.current.timer.showSessionTimer).toBe(true);
    expect(result.current.workflow.workflowViewMode).toBe("detailed");
    expect(result.current.dashboard.dashboardCardSettings.kpis).toBe(false);
    act(() => {
      result.current.timer.setShowSessionTimer(false);
      result.current.workflow.setWorkflowViewMode("relaxed");
      result.current.dashboard.handleResetDashboardCards();
    });
    expect(values.get("carequeue.showSessionTimer")).toBe("false");
    expect(values.get("carequeue.workflowViewMode")).toBe("relaxed");
    expect(JSON.parse(values.get("carequeue.dashboardCardSettings")!)).toMatchObject({ kpis: true });
  });
});
