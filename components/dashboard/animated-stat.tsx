"use client";

import { useCountUp, formatCountUp } from "@/lib/hooks/use-count-up";

/**
 * Render the actual KPI on first paint and animate changes unless reduced
 * motion is enabled. Keep the initial HTML independent of client preferences.
 *
 * Pairs with .stat-value or any heading where the static number used to
 * appear. The wrapping element controls font size + colour; this client
 * leaf is just the text.
 *
 * Default = integer rendering with th-TH locale grouping. Pass `decimals`
 * to render a fixed-precision decimal (for example, a course grade).
 */
export interface AnimatedStatProps {
  /** Final value to count up to. */
  value: number;
  /** Animation duration. Defaults to 600ms per ADR-0028 § 6 spring-large. */
  duration?: number;
  /** Optional suffix rendered after the formatted number ("%", "นาที"). */
  suffix?: string;
  /** Number of decimals to render. Default 0 (integer with locale grouping). */
  decimals?: number;
}

export function AnimatedStat({
  value,
  duration = 600,
  suffix,
  decimals = 0,
}: AnimatedStatProps) {
  const current = useCountUp(value, { duration });
  const formatted =
    decimals === 0 ? formatCountUp(current) : current.toFixed(decimals);
  return (
    <>
      {formatted}
      {suffix ? <span className="ml-1">{suffix}</span> : null}
    </>
  );
}
