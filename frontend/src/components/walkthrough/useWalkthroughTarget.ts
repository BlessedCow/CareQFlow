import { useEffect, useState } from "react";
import type { AppPage } from "../../types/navigation";
import type { WalkthroughStep } from "./types";

interface Highlight {
  stepId: string;
  rect: DOMRect;
}

export function findWalkthroughTarget(selector: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (element.closest('[hidden], [aria-busy="true"]')) {
      continue;
    }

    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);

    if (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== "hidden" &&
      style.visibility !== "collapse"
    ) {
      return element;
    }
  }

  return null;
}

function getVisibleRect(target: HTMLElement): DOMRect | null {
  const rect = target.getBoundingClientRect();
  let left = Math.max(0, rect.left);
  let top = Math.max(0, rect.top);
  let right = Math.min(window.innerWidth, rect.right);
  let bottom = Math.min(window.innerHeight, rect.bottom);

  for (
    let parent = target.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const style = window.getComputedStyle(parent);
    const clipX = /^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowX);
    const clipY = /^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowY);

    if (!clipX && !clipY) {
      continue;
    }

    const bounds = parent.getBoundingClientRect();
    if (clipX) {
      left = Math.max(left, bounds.left + parent.clientLeft);
      right = Math.min(
        right,
        bounds.left + parent.clientLeft + parent.clientWidth
      );
    }
    if (clipY) {
      top = Math.max(top, bounds.top + parent.clientTop);
      bottom = Math.min(
        bottom,
        bounds.top + parent.clientTop + parent.clientHeight
      );
    }
  }

  if (right <= left || bottom <= top) {
    return null;
  }

  return new DOMRect(left, top, right - left, bottom - top);
}

export function useWalkthroughTarget(
  activePage: AppPage,
  step: WalkthroughStep,
  enabled = true
): DOMRect | null {
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const { id, page, target: selector } = step;

  useEffect(() => {
    setHighlight(null);

    if (!enabled || !selector || activePage !== page) {
      return;
    }

    const targetSelector = selector;
    let target: HTMLElement | null = null;
    let frameId: number | null = null;
    let disposed = false;
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(scheduleRefresh);

    function refresh() {
      if (disposed) {
        return;
      }

      const nextTarget = findWalkthroughTarget(targetSelector);

      if (nextTarget !== target) {
        resizeObserver?.disconnect();
        target = nextTarget;

        if (target) {
          for (
            let element: HTMLElement | null = target;
            element;
            element = element.parentElement
          ) {
            resizeObserver?.observe(element);
          }
          target.scrollIntoView?.({
            block: "nearest",
            inline: "nearest",
            behavior: "instant",
          });
        }
      }

      const rect = target ? getVisibleRect(target) : null;

      setHighlight((current) => {
        if (!rect) {
          return null;
        }

        if (
          current?.stepId === id &&
          current.rect.top === rect.top &&
          current.rect.left === rect.left &&
          current.rect.width === rect.width &&
          current.rect.height === rect.height
        ) {
          return current;
        }

        return { stepId: id, rect };
      });
    }

    function scheduleRefresh() {
      if (disposed || frameId !== null) {
        return;
      }

      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        refresh();
      });
    }

    const observer = new MutationObserver(scheduleRefresh);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "data-walkthrough",
        "aria-labelledby",
        "aria-busy",
        "hidden",
        "class",
        "style",
        "open",
      ],
    });

    window.addEventListener("resize", scheduleRefresh);
    window.addEventListener("scroll", scheduleRefresh, true);
    refresh();

    return () => {
      disposed = true;
      observer.disconnect();
      resizeObserver?.disconnect();
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      window.removeEventListener("resize", scheduleRefresh);
      window.removeEventListener("scroll", scheduleRefresh, true);
    };
  }, [activePage, enabled, id, page, selector]);

  return enabled && activePage === page && highlight?.stepId === id
    ? highlight.rect
    : null;
}
