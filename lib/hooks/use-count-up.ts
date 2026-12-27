"use client";

import { useEffect, useRef, useState } from "react";

export interface UseCountUpOptions {
  duration?: number;
  /** Optional start for subsequent changes; otherwise use the previous value. */
  from?: number;
}

/** Render the measured KPI on both server and first client paint. Only animate
 * subsequent updates: media preferences cannot safely determine SSR markup. */
export function useCountUp(
  target: number,
  { duration = 600, from }: UseCountUpOptions = {}
): number {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    if (current.current === target) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let frame: number | undefined;
    function show(next: number) {
      current.current = next;
      setValue(next);
    }
    const finish = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      show(target);
    };
    if (preference?.matches || duration <= 0 || !window.requestAnimationFrame) {
      finish();
      return;
    }
    const start = from ?? current.current;
    const at = performance.now();
    const tick = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - at) / duration));
      if (t === 1) {
        show(target);
        return;
      }
      show(start + (target - start) * (1 - Math.pow(1 - t, 4)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    preference?.addEventListener?.("change", finish);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      preference?.removeEventListener?.("change", finish);
    };
  }, [target, from, duration]);
  return value;
}

/**
 * Convenience formatter — rounds to integer and uses Thai locale grouping
 * (`th-TH`). Most KPI cards in the system want this exact shape.
 */
export function formatCountUp(value: number): string {
  return Math.round(value).toLocaleString("th-TH");
}
