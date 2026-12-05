import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { WalkthroughCorner } from "./types";

const inset = 16;
const corners: WalkthroughCorner[] = [
  "bottom-left", "bottom-right", "top-left", "top-right",
];

type Position = { left: number; top: number };

function clamp(position: Position, width: number, height: number): Position {
  return {
    left: Math.max(inset, Math.min(position.left, window.innerWidth - width - inset)),
    top: Math.max(inset, Math.min(position.top, window.innerHeight - height - inset)),
  };
}

function cornerPosition(corner: WalkthroughCorner, width: number, height: number): Position {
  return clamp({
    left: corner.endsWith("right") ? window.innerWidth - width - inset : inset,
    top: corner.startsWith("bottom") ? window.innerHeight - height - inset : inset,
  }, width, height);
}

export function useWalkthroughPanel(
  preferredCorner: WalkthroughCorner | undefined,
  targetRect: DOMRect | null,
) {
  const panelRef = useRef<HTMLElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const [size, setSize] = useState({ width: 384, height: 320 });
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [manualPosition, setManualPosition] = useState<Position | null>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    function measure() {
      if (!panel) return;
      const { width, height } = panel.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setSize((previous) => previous.width === width && previous.height === height
          ? previous : { width, height });
      }
      setViewport((previous) => previous.width === window.innerWidth && previous.height === window.innerHeight
        ? previous : { width: window.innerWidth, height: window.innerHeight });
    }

    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(panel);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const width = Math.min(size.width, Math.max(0, viewport.width - inset * 2));
  const height = Math.min(size.height, Math.max(0, viewport.height - inset * 2));
  function overlap(corner: WalkthroughCorner) {
    if (!targetRect) return 0;
    const { left, top } = cornerPosition(corner, width, height);
    return Math.max(0, Math.min(left + width, targetRect.right + 4) - Math.max(left, targetRect.left - 4)) *
      Math.max(0, Math.min(top + height, targetRect.bottom + 4) - Math.max(top, targetRect.top - 4));
  }
  const corner = preferredCorner ?? corners.reduce((best, candidate) =>
    overlap(candidate) < overlap(best) ? candidate : best);
  const position = manualPosition
    ? clamp(manualPosition, width, height)
    : null;

  function moveTo(next: Position) {
    setManualPosition(clamp(next, width, height));
  }

  function handlePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !panelRef.current) return;
    const rect = panelRef.current.getBoundingClientRect();
    drag.current = { pointerId: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    moveTo({ left: event.clientX - drag.current.x, top: event.clientY - drag.current.y });
  }

  function handlePointerEnd(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const offsets: Record<string, Position> = {
      ArrowLeft: { left: -16, top: 0 }, ArrowRight: { left: 16, top: 0 },
      ArrowUp: { left: 0, top: -16 }, ArrowDown: { left: 0, top: 16 },
    };
    const offset = offsets[event.key];
    if (!offset || !panelRef.current) return;
    event.preventDefault();
    const rect = panelRef.current.getBoundingClientRect();
    moveTo({ left: rect.left + offset.left, top: rect.top + offset.top });
  }

  return {
    panelRef, corner, position, handlePointerDown, handlePointerMove, handlePointerEnd, handleKeyDown,
  };
}
