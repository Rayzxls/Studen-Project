import { z } from "zod";
import {
  bangkokRange,
  bangkokDayKey,
  type DateRange,
  type DashboardPeriod,
} from "./dates";

const filters = z.object({
  period: z.enum(["today", "7d", "30d", "all", "custom"]).default("30d"),
  from: z.string().optional(),
  to: z.string().optional(),
  role: z.enum(["ADMIN", "TEACHER", "STUDENT"]).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED", "DELETION_PENDING"]).optional(),
  lifecycle: z.enum(["active", "archive"]).optional(),
  view: z.enum(["users", "courses"]).default("users"),
  scope: z.enum(["created", "current"]).default("current"),
  sort: z.enum(["name", "createdAt"]).default("createdAt"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z
    .string()
    .regex(/^[1-9]\d{0,6}$/)
    .transform(Number)
    .default(1),
  search: z.string().trim().max(254).default(""),
});
export type Insights = z.infer<typeof filters>;
export type Params = Record<string, string | string[] | undefined>;
export function selectedPeriod(q: Insights): DashboardPeriod {
  return q.period === "custom"
    ? { preset: "custom", from: q.from!, to: q.to! }
    : { preset: q.period };
}
export function readInsights(params: Params) {
  const result = filters.safeParse(
    Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""))
  );
  if (!result.success) return null;
  const q = result.data;
  if (q.period !== "custom") {
    delete q.from;
    delete q.to;
  }
  try {
    bangkokRange(selectedPeriod(q));
  } catch {
    return null;
  }
  return q;
}
export function insightsHref(
  q: Insights,
  change: Partial<Insights> = {},
  target = ""
) {
  const next = { ...q, ...change, page: change.page ?? 1 };
  const params = new URLSearchParams({ tab: "reports" });
  for (const [key, value] of Object.entries(next)) {
    if (
      !value ||
      (key === "page" && value === 1) ||
      ((key === "from" || key === "to") && next.period !== "custom")
    )
      continue;
    params.set(key, String(value));
  }
  return "/admin/dashboard?" + params + target;
}

const dayMs = 86_400_000;
type TrendPoint = { day: string; accounts: number; courses: number };
/** Fill calendar gaps and bound SVG size even for all-time, without dropping days. */
export function trendBins(sorted: TrendPoint[], range: DateRange | null) {
  if (!sorted.length) return [];
  const start = Date.parse(range ? bangkokDayKey(range.from) : sorted[0].day);
  const end = range
    ? Date.parse(bangkokDayKey(range.toExclusive))
    : Date.parse(sorted[sorted.length - 1].day) + dayMs;
  const width = Math.ceil((end - start) / dayMs / 31) * dayMs;
  const label = (date: number) => new Date(date).toISOString().slice(0, 10);
  const bins = Array.from(
    { length: Math.ceil((end - start) / width) },
    (_, i) => ({
      from: label(start + i * width),
      to: label(Math.min(start + (i + 1) * width, end) - dayMs),
      accounts: 0,
      courses: 0,
    })
  );
  for (const row of sorted) {
    const bin = bins[Math.floor((Date.parse(row.day) - start) / width)];
    if (bin) {
      bin.accounts += row.accounts;
      bin.courses += row.courses;
    }
  }
  return bins;
}
export type TrendBin = ReturnType<typeof trendBins>[number];
