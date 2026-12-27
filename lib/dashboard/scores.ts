import {
  gradeForCourseOffering,
  publishedTotals,
  scoreTotal,
} from "@/lib/scoring/calc";
import {
  DEFAULT_GRADE_THRESHOLDS,
  type GradeThreshold,
} from "@/lib/scoring/constants";
import type { StudentLearningResultRow } from "@/lib/scoring/queries";

type CourseScore = Pick<
  StudentLearningResultRow,
  | "items"
  | "entries"
  | "officialGrade"
  | "historicalTotals"
  | "waitingPolicy"
  | "reviewing"
  | "gradeWithdrawn"
> & { gradeRulesJson?: unknown };

/** A score may be visible before the course grade has been published. */
export function courseScoreMetrics(row: CourseScore) {
  const { items, entries } = row;
  const legacy = gradeForCourseOffering(
    items,
    entries,
    parseThresholds(row.gradeRulesJson)
  );
  const totals =
    row.historicalTotals === undefined
      ? publishedTotals(items, entries)
      : row.historicalTotals;
  return {
    earned: totals?.possible ? totals.earned : null,
    possible: totals?.possible || null,
    percent: !totals?.possible
      ? null
      : row.historicalTotals === undefined
        ? scoreTotal(items, entries)
        : (totals.earned * 100) / totals.possible,
    grade:
      row.reviewing || row.gradeWithdrawn || row.waitingPolicy
        ? null
        : row.officialGrade === undefined
          ? legacy.grade
          : row.officialGrade,
    publishedItems: legacy.publishedItems,
    totalItems: legacy.totalItems,
  };
}

function parseThresholds(raw: unknown): readonly GradeThreshold[] {
  if (!Array.isArray(raw)) return DEFAULT_GRADE_THRESHOLDS;
  const parsed: GradeThreshold[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === "object" &&
      "minPercent" in item &&
      "grade" in item &&
      typeof (item as { minPercent: unknown }).minPercent === "number" &&
      typeof (item as { grade: unknown }).grade === "number"
    ) {
      parsed.push({
        minPercent: (item as { minPercent: number }).minPercent,
        grade: (item as { grade: number }).grade,
      });
    }
  }
  return parsed.length === 0
    ? DEFAULT_GRADE_THRESHOLDS
    : parsed.sort((a, b) => b.minPercent - a.minPercent);
}
