import { expect, it } from "vitest";
import {
  readInsights,
  insightsHref,
  trendBins,
} from "@/lib/dashboard/admin-insights";
import { bangkokRange } from "@/lib/dashboard/dates";
const now = new Date("2026-12-31T17:01Z");
it("keeps report context for paging and clears irrelevant search on chart navigation", () => {
  const q = readInsights({
    period: "custom",
    from: "2026-01-01",
    to: "2026-01-31",
    role: "STUDENT",
    status: "ACTIVE",
    lifecycle: "archive",
    search: "ก",
    page: "2",
    scope: "created",
  });
  if (!q) throw Error();
  const read = (href: string) =>
    Object.fromEntries(new URL(href, "http://test").searchParams);
  expect(read(insightsHref(q, { page: 3 }))).toMatchObject({
    tab: "reports",
    search: "ก",
    page: "3",
    role: "STUDENT",
    status: "ACTIVE",
    from: "2026-01-01",
    to: "2026-01-31",
    scope: "created",
  });
  const drilled = read(
    insightsHref(q, { view: "courses", search: "", scope: "current" })
  );
  expect(drilled).toMatchObject({ view: "courses", lifecycle: "archive" });
  expect(drilled).not.toHaveProperty("page");
  expect(drilled).not.toHaveProperty("search");
});
it.each([
  { period: "wrong" },
  { role: ["TEACHER", "ADMIN"] },
  { status: "ANONYMIZED" },
  { period: "custom", from: "2026-02-30", to: "2026-03-01" },
  { period: "custom", from: "2026-03-01", to: "2026-02-01" },
])("rejects malformed filters %o", (params) => {
  expect(readInsights(params)).toBeNull();
});
it("fills empty Bangkok days without inventing data, and bounds long ranges", () => {
  const data = [
    { day: "2026-12-31", accounts: 2, courses: 0 },
    { day: "2027-01-01", accounts: 0, courses: 1 },
  ];
  const bins = trendBins(data, bangkokRange({ preset: "7d" }, now));
  expect(bins).toHaveLength(7);
  expect(bins[0]).toMatchObject({
    from: "2026-12-26",
    courses: 0,
    accounts: 0,
  });
  expect(bins[6]).toMatchObject({ to: "2027-01-01", courses: 1 });
  expect(trendBins([], null)).toEqual([]);
  const all = trendBins(
    [{ day: "1990-02-02", accounts: 4, courses: 1 }, ...data],
    null
  );
  expect(all.length).toBeLessThanOrEqual(31);
  expect(all.reduce((n, t) => n + t.accounts, 0)).toBe(6);
});
