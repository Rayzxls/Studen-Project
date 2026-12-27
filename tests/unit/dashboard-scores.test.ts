import { expect, it } from "vitest";
import { courseScoreMetrics } from "@/lib/dashboard/scores";

const items = [
  { id: "posted", fullScore: 50, publishedAt: new Date("2026-12-01") },
  { id: "draft", fullScore: 50, publishedAt: null },
];
const entries = [
  { scoreItemId: "posted", value: 40 },
  { scoreItemId: "draft", value: 50 },
];

it("shows 40/50 as 80% without turning draft points into a published grade", () => {
  expect(
    courseScoreMetrics({ items, entries, officialGrade: null })
  ).toMatchObject({
    earned: 40,
    possible: 50,
    percent: 80,
    grade: null,
    publishedItems: 1,
    totalItems: 2,
  });
});

it("uses the saved fraction, never today's score for a missing historical snapshot", () => {
  const saved = {
    items,
    entries,
    historicalTotals: { earned: 35, possible: 44 },
    officialGrade: 3.5,
  };
  expect(courseScoreMetrics(saved)).toMatchObject({
    earned: 35,
    possible: 44,
    grade: 3.5,
    percent: 3500 / 44,
  });
  expect(
    courseScoreMetrics({ ...saved, historicalTotals: null })
  ).toMatchObject({
    earned: null,
    possible: null,
    grade: 3.5,
    percent: null,
  });
});

it("distinguishes no items, a real zero, and grades withheld from learners", () => {
  expect(courseScoreMetrics({ items: [], entries: [] })).toMatchObject({
    grade: null,
    percent: null,
    possible: null,
  });
  const row = { items: items.slice(0, 1), entries: [], officialGrade: 0 };
  expect(courseScoreMetrics(row)).toMatchObject({
    grade: 0,
    percent: 0,
    earned: 0,
    possible: 50,
  });
  for (const flag of ["waitingPolicy", "reviewing", "gradeWithdrawn"]) {
    expect(courseScoreMetrics({ ...row, [flag]: true }).grade).toBeNull();
  }
});
