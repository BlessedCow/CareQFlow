import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useThemePreference } from "../useThemePreference";

const THEME_STORAGE_KEY = "carequeue.darkMode";

describe("useThemePreference", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();

    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      clear: () => {
        storage.clear();
      },
      key: (index: number) => Array.from(storage.keys())[index] ?? null,
      get length() {
        return storage.size;
      },
    });

    document.documentElement.removeAttribute("data-cqf-theme");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute("data-cqf-theme");
  });

  it("defaults to dark mode when no preference exists", () => {
    const { result } = renderHook(() => useThemePreference());

    expect(result.current.darkMode).toBe(true);

    expect(document.documentElement).toHaveAttribute("data-cqf-theme", "dark");
  });

  it("restores an existing light mode preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "false");

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.darkMode).toBe(false);

    expect(document.documentElement).toHaveAttribute("data-cqf-theme", "light");
  });

  it("restores an existing dark mode preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "true");

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.darkMode).toBe(true);

    expect(document.documentElement).toHaveAttribute("data-cqf-theme", "dark");
  });

  it("updates the document theme and persists theme changes", () => {
    const { result } = renderHook(() => useThemePreference());

    act(() => {
      result.current.setDarkMode(false);
    });

    expect(result.current.darkMode).toBe(false);

    expect(document.documentElement).toHaveAttribute("data-cqf-theme", "light");

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("false");

    act(() => {
      result.current.setDarkMode(true);
    });

    expect(result.current.darkMode).toBe(true);

    expect(document.documentElement).toHaveAttribute("data-cqf-theme", "dark");

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("true");
  });

  it("falls back to dark mode for an invalid stored preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "invalid");

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.darkMode).toBe(true);

    expect(document.documentElement).toHaveAttribute("data-cqf-theme", "dark");
  });
});
