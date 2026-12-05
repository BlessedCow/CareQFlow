import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppPage } from "../../../types/navigation";
import type { WalkthroughStep } from "../types";
import { useWalkthroughTarget } from "../useWalkthroughTarget";

const step: WalkthroughStep = {
  id: "target-test",
  title: "Target test",
  description: "Test target tracking.",
  page: "dashboard",
  target: '[data-walkthrough="target-test"]',
};

const containers: HTMLElement[] = [];

function addTarget(rect: DOMRect, parent: HTMLElement = document.body) {
  const element = document.createElement("div");
  element.dataset.walkthrough = "target-test";
  const bounds = vi
    .spyOn(element, "getBoundingClientRect")
    .mockReturnValue(rect);
  const scrollIntoView = vi.fn();
  Object.defineProperty(element, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
  parent.appendChild(element);
  containers.push(element);
  return { element, bounds, scrollIntoView };
}

afterEach(() => {
  for (const element of containers.splice(0)) {
    element.remove();
  }
  vi.restoreAllMocks();
});

describe("useWalkthroughTarget", () => {
  it("discovers a target mounted after the lesson starts", async () => {
    const { result } = renderHook(() =>
      useWalkthroughTarget("dashboard", step)
    );
    expect(result.current).toBeNull();

    const target = addTarget(new DOMRect(10, 20, 100, 40));

    await waitFor(() => expect(result.current?.width).toBe(100));
    expect(result.current?.top).toBe(20);
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target.scrollIntoView).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  });

  it("waits for a busy section to finish loading before scrolling and highlighting", async () => {
    const parent = document.createElement("div");
    parent.setAttribute("aria-busy", "true");
    document.body.appendChild(parent);
    containers.push(parent);
    const target = addTarget(new DOMRect(10, 20, 100, 40), parent);
    const { result } = renderHook(() => useWalkthroughTarget("dashboard", step));

    expect(result.current).toBeNull();
    expect(target.scrollIntoView).not.toHaveBeenCalled();

    parent.setAttribute("aria-busy", "false");
    await waitFor(() => expect(result.current?.width).toBe(100));
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);

    parent.setAttribute("aria-busy", "true");
    await waitFor(() => expect(result.current).toBeNull());
  });

  it("tracks a replacement and clears the highlight when the target disappears", async () => {
    const first = addTarget(new DOMRect(10, 20, 100, 40));
    const { result } = renderHook(() =>
      useWalkthroughTarget("dashboard", step)
    );
    expect(result.current?.left).toBe(10);

    first.element.remove();
    const replacement = addTarget(new DOMRect(50, 70, 120, 45));

    await waitFor(() => expect(result.current?.left).toBe(50));
    expect(replacement.scrollIntoView).toHaveBeenCalledTimes(1);

    replacement.element.remove();
    await waitFor(() => expect(result.current).toBeNull());
  });

  it("ignores hidden targets and discovers them when revealed", async () => {
    const parent = document.createElement("div");
    parent.hidden = true;
    document.body.appendChild(parent);
    containers.push(parent);
    const target = addTarget(new DOMRect(10, 20, 100, 40), parent);

    const { result } = renderHook(() =>
      useWalkthroughTarget("dashboard", step)
    );
    expect(result.current).toBeNull();
    expect(target.scrollIntoView).not.toHaveBeenCalled();

    parent.hidden = false;
    await waitFor(() => expect(result.current?.width).toBe(100));
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("updates on nested scrolling without scrolling the user back", async () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    containers.push(parent);
    const target = addTarget(new DOMRect(10, 20, 100, 40), parent);
    const { result } = renderHook(() =>
      useWalkthroughTarget("dashboard", step)
    );

    target.bounds.mockReturnValue(new DOMRect(10, 80, 100, 40));
    act(() => {
      parent.dispatchEvent(new Event("scroll"));
    });

    await waitFor(() => expect(result.current?.top).toBe(80));
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("clips highlights to a scrolling ancestor", () => {
    const parent = document.createElement("div");
    parent.style.overflowY = "auto";
    Object.defineProperty(parent, "clientHeight", { value: 100 });
    vi.spyOn(parent, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 60, 400, 100)
    );
    document.body.appendChild(parent);
    containers.push(parent);
    addTarget(new DOMRect(10, 40, 100, 60), parent);

    const { result } = renderHook(() =>
      useWalkthroughTarget("dashboard", step)
    );

    expect(result.current?.top).toBe(60);
    expect(result.current?.height).toBe(40);
  });

  it("stops tracking when the user leaves the lesson page or minimizes the panel", async () => {
    const target = addTarget(new DOMRect(10, 20, 100, 40));
    const { result, rerender } = renderHook(
      ({ page, enabled }: { page: AppPage; enabled: boolean }) =>
        useWalkthroughTarget(page, step, enabled),
      { initialProps: { page: "dashboard", enabled: true } }
    );
    expect(result.current?.width).toBe(100);

    rerender({ page: "settings", enabled: true });
    expect(result.current).toBeNull();

    rerender({ page: "dashboard", enabled: false });
    expect(result.current).toBeNull();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);

    rerender({ page: "dashboard", enabled: true });
    await waitFor(() => expect(result.current?.width).toBe(100));
    expect(target.scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("disconnects tracking when unmounted", () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const target = addTarget(new DOMRect(10, 20, 100, 40));
    const { unmount } = renderHook(() =>
      useWalkthroughTarget("dashboard", step)
    );
    const callsBeforeUnmount = disconnect.mock.calls.length;

    unmount();

    expect(disconnect.mock.calls.length).toBeGreaterThan(callsBeforeUnmount);
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
