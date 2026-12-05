import { useEffect, useLayoutEffect, useState } from "react";
import type { RefObject } from "react";
import { findWalkthroughTarget } from "./useWalkthroughTarget";

export function useWalkthroughLoading(enabled: boolean): boolean {
  const [loading, setLoading] = useState(false);
  useLayoutEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    function refresh() {
      setLoading(Array.from(document.querySelectorAll('[data-walkthrough-loading="true"]'))
        .some((element) => !element.closest('[hidden]')));
    }

    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["hidden", "data-walkthrough-loading"],
    });
    return () => observer.disconnect();
  }, [enabled]);
  return enabled && loading;
}

export function useWalkthroughInteraction(
  enabled: boolean,
  selector: string | undefined,
  panelRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!enabled) return;

    function blockShadedInteraction(event: Event) {
      const element = event.target;
      if (!(element instanceof Element)) return;
      if (panelRef.current?.contains(element)) return;
      if (element.closest('button[data-walkthrough="theme-toggle"]')) return;
      // Application dialogs, including the session warning, must remain usable.
      if (element.closest('[aria-modal="true"]')) return;
      const target = selector ? findWalkthroughTarget(selector) : null;
      if (target?.contains(element)) return;
      if (
        (event.type === "pointerdown" || event.type === "mousedown") &&
        event instanceof MouseEvent && element instanceof HTMLElement
      ) {
        const bounds = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        const verticalScrollbar = /^(auto|scroll)$/.test(style.overflowY) &&
          element.scrollHeight > element.clientHeight &&
          event.clientX >= bounds.left + element.clientLeft + element.clientWidth &&
          event.clientX < bounds.right;
        const horizontalScrollbar = /^(auto|scroll)$/.test(style.overflowX) &&
          element.scrollWidth > element.clientWidth &&
          event.clientY >= bounds.top + element.clientTop + element.clientHeight &&
          event.clientY < bounds.bottom;
        if (verticalScrollbar || horizontalScrollbar) return;
      }
      if (event instanceof KeyboardEvent) {
        if (event.key === "Tab" || event.key === "Escape") return;
        if (!element.closest('button, input, select, textarea, a[href], [contenteditable], [role="button"]')) return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    // Scroll and wheel events are deliberately not intercepted.
    const events = ["pointerdown", "mousedown", "click", "dblclick", "auxclick", "contextmenu", "keydown"];
    for (const event of events) window.addEventListener(event, blockShadedInteraction, true);
    return () => {
      for (const event of events) window.removeEventListener(event, blockShadedInteraction, true);
    };
  }, [enabled, selector, panelRef]);
}
