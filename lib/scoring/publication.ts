import {
  DEFAULT_GRADE_THRESHOLDS,
  gradeFor,
  publishedTotals,
  type ScoreEntryForCalculation,
  type ScoreItemForCalculation,
} from "./calc";
import { REASON_MAX, REASON_MIN } from "./constants";

export type GradePolicy = Readonly<{
  mode: "STANDARD" | "CUSTOM";
  /** GradeRevision.bounds: ordered by grade 0, 1, 1.5, ... 4. */
  bounds: readonly number[];
  rounding: "NONE" | "HALF_UP";
}>;

const levels = [...DEFAULT_GRADE_THRESHOLDS].reverse();
export const standardPolicy: GradePolicy = Object.freeze({
  mode: "STANDARD",
  bounds: Object.freeze(levels.map((level) => level.minPercent)),
  rounding: "NONE",
});

export function resolveThresholds(policy: GradePolicy) {
  const { mode, bounds, rounding } = policy;
  if (mode !== "STANDARD" && mode !== "CUSTOM") throw new Error("invalid_mode");
  if (rounding !== "NONE" && rounding !== "HALF_UP")
    throw new Error("invalid_rounding");
  if (
    !Array.isArray(bounds) ||
    bounds.length !== levels.length ||
    bounds[0] !== 0
  )
    throw new Error("invalid_bounds");

  return levels
    .map(({ grade, minPercent }, i) => {
      const value = bounds[i];
      if (
        !Number.isInteger(value) ||
        value > 100 ||
        (i > 0 && value <= bounds[i - 1])
      )
        throw new Error("invalid_bounds");
      if (mode === "STANDARD" && value !== minPercent)
        throw new Error("invalid_standard");
      return { grade, minPercent: value };
    })
    .reverse();
}

type Item = ScoreItemForCalculation & { readonly name: string };
type Row = Readonly<{
  enrollmentId: string;
  removedAt: Date | null;
  entries: readonly ScoreEntryForCalculation[];
}>;
type Gradebook = Readonly<{ items: readonly Item[]; rows: readonly Row[] }>;

export type PublicationPreviewInput = Readonly<{
  /** Server-owned course scoreboard; cancelled/deleted assignments already excluded. */
  board: Gradebook;
  archivedAt: Date | null;
  policy: GradePolicy;
  /** Last visible snapshot, never recomputed using the proposed rules. */
  published: ReadonlyMap<string, number> | null;
  /** Compare policies before first publication without creating official results. */
  previousPolicy?: GradePolicy;
  /** True for changes to rules, rounding or posted marks, not first publication. */
  revising: boolean;
}>;

export function calculate(
  items: readonly Item[],
  entries: readonly ScoreEntryForCalculation[],
  thresholds: ReturnType<typeof resolveThresholds>,
  rounding: GradePolicy["rounding"]
) {
  const { earned, possible } = publishedTotals(items, entries);
  if (!possible) return null;
  // Compare exact integer products, including half points. Do not round a
  // formatted percentage (e.g. 79.4999), or use the rounded value for rewards.
  if (!Number.isSafeInteger(possible * 200)) throw new Error("total_overflow");
  const scaled = earned * 100;
  const rawPercent = scaled / possible;
  const remainder = scaled % possible;
  const gradePercent =
    rounding === "HALF_UP"
      ? (scaled - remainder) / possible + Number(remainder * 2 >= possible)
      : rawPercent;
  return {
    earned,
    possible,
    rawPercent,
    gradePercent,
    grade: gradeFor(gradePercent, thresholds),
  };
}

/** Read-only teacher simulation. Does not publish, authorize, or notify. */
export function previewPublication(input: PublicationPreviewInput) {
  const { board, policy, published } = input;
  const thresholds = resolveThresholds(policy);
  const prior =
    published === null && input.previousPolicy
      ? resolveThresholds(input.previousPolicy)
      : null;
  const active = new Map<string, Item>();
  const drafts: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  for (const item of board.items) {
    if (seen.has(item.id)) throw new Error("duplicate_item");
    seen.add(item.id);
    if (item.publishedAt === null) {
      drafts.push({ id: item.id, name: item.name });
      continue;
    }
    if (!Number.isSafeInteger(item.fullScore) || item.fullScore <= 0)
      throw new Error("invalid_full_score");
    active.set(item.id, item);
  }

  const items = Array.from(active.values());
  const counts = { increased: 0, decreased: 0, unchanged: 0, first: 0 };
  const distribution = thresholds.map(({ grade }) => ({ grade, count: 0 }));
  const changedEnrollmentIds: string[] = [];
  const enrolled = new Set<string>();
  const rows = board.rows
    .filter((row) => row.removedAt === null)
    .map((row) => {
      const { enrollmentId } = row;
      if (enrolled.has(enrollmentId)) throw new Error("duplicate_enrollment");
      enrolled.add(enrollmentId);
      const marks = new Map<string, number>();
      for (const { scoreItemId, value } of row.entries) {
        const item = active.get(scoreItemId);
        // Teacher query may return historical entries for excluded items.
        if (!item) continue;
        if (marks.has(scoreItemId)) throw new Error("duplicate_mark");
        if (!Number.isSafeInteger(value) || value < 0 || value > item.fullScore)
          throw new Error("invalid_mark");
        marks.set(scoreItemId, value);
      }
      const previousGrade =
        prior && input.previousPolicy
          ? (calculate(items, row.entries, prior, input.previousPolicy.rounding)
              ?.grade ?? null)
          : (published?.get(enrollmentId) ?? null);
      if (
        previousGrade !== null &&
        !levels.some((l) => l.grade === previousGrade)
      )
        throw new Error("invalid_previous_grade");
      const result = calculate(items, row.entries, thresholds, policy.rounding);
      if (result) {
        const { grade } = result;
        distribution.find((d) => d.grade === grade)!.count++;
        if (previousGrade === null) counts.first++;
        else if (grade === previousGrade) counts.unchanged++;
        else {
          counts[grade > previousGrade ? "increased" : "decreased"]++;
          if (published !== null) changedEnrollmentIds.push(enrollmentId);
        }
      }
      return {
        enrollmentId,
        previousGrade,
        result,
        marks: Object.fromEntries(
          items.map(({ id }) => [id, marks.get(id) ?? null])
        ),
      };
    });
  return {
    rows,
    drafts,
    counts,
    changedEnrollmentIds,
    distribution: distribution.map((d) => ({
      ...d,
      percent:
        items.length && rows.length ? (d.count / rows.length) * 100 : null,
    })),
    blocked:
      input.archivedAt !== null
        ? "archived_course"
        : !items.length
          ? "no_published_scores"
          : null,
    baseline: published !== null ? "PUBLISHED" : prior ? "PROJECTED" : "NONE",
    requiresReason:
      (input.revising || published !== null || prior !== null) &&
      items.length > 0,
  } as const;
}

/** Recompute on trusted data before a future write; never accept a client preview. */
export function publicationBlocker(
  preview: ReturnType<typeof previewPublication>,
  confirmation: { acknowledgedDrafts?: boolean; reason?: string } = {}
) {
  if (preview.blocked) return preview.blocked;
  if (preview.drafts.length && confirmation.acknowledgedDrafts !== true)
    return "confirm_drafts";
  const length = confirmation.reason?.trim().length ?? 0;
  if (preview.requiresReason && (length < REASON_MIN || length > REASON_MAX))
    return "invalid_reason";
  return null;
}
