import { publishedTotals } from "@/lib/scoring/calc";

export const COURSE_REWARD_TITLE_MAX = 120;
export const COURSE_REWARD_DESCRIPTION_MAX = 1_000;
export const COURSE_REWARD_INSTRUCTIONS_MAX = 1_000;
export const COURSE_REWARD_RESOLUTION_REASON_MIN = 5;
export const COURSE_REWARD_RESOLUTION_REASON_MAX = 500;

type ScoreItemInput = Readonly<{
  id: string;
  fullScore: number;
  publishedAt: Date | null;
}>;

type ScoreEntryInput = Readonly<{
  scoreItemId: string;
  value: number;
}>;

export type CourseRewardScoreSnapshot = Readonly<{
  percent: number;
  earnedScore: number;
  publishedFullScore: number;
}>;

function normalizeRequiredText(
  value: string,
  field: string,
  max: number
): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${field}_required`);
  if (normalized.length > max) throw new Error(`${field}_too_long`);
  return normalized;
}

function normalizeOptionalText(
  value: string | null | undefined,
  field: string,
  max: number
): string | null {
  const normalized = value?.trim() ?? "";
  if (!normalized) return null;
  if (normalized.length > max) throw new Error(`${field}_too_long`);
  return normalized;
}

export function normalizeCourseRewardTierInput(input: {
  title: string;
  description?: string | null;
  fulfillmentInstructions?: string | null;
  requiredScore: number;
}) {
  if (
    !Number.isInteger(input.requiredScore) ||
    input.requiredScore < 1 ||
    input.requiredScore > 100
  ) {
    throw new Error("required_score_invalid");
  }
  return {
    title: normalizeRequiredText(input.title, "title", COURSE_REWARD_TITLE_MAX),
    description: normalizeOptionalText(
      input.description,
      "description",
      COURSE_REWARD_DESCRIPTION_MAX
    ),
    fulfillmentInstructions: normalizeOptionalText(
      input.fulfillmentInstructions,
      "fulfillment_instructions",
      COURSE_REWARD_INSTRUCTIONS_MAX
    ),
    requiredScore: input.requiredScore,
  };
}

export function normalizeCourseRewardResolutionReason(
  value: string | null | undefined,
  options: { required: boolean }
): string | null {
  const normalized = normalizeOptionalText(
    value,
    "resolution_reason",
    COURSE_REWARD_RESOLUTION_REASON_MAX
  );
  if (
    options.required &&
    (normalized === null ||
      normalized.length < COURSE_REWARD_RESOLUTION_REASON_MIN)
  ) {
    throw new Error("resolution_reason_too_short");
  }
  return normalized;
}

/**
 * Returns the same published Score Total used by the gradebook plus the exact
 * numerator and denominator frozen into a reward claim.
 */
export function courseRewardScoreSnapshot(
  items: readonly ScoreItemInput[],
  entries: readonly ScoreEntryInput[]
): CourseRewardScoreSnapshot | null {
  const { earned, possible } = publishedTotals(items, entries);
  if (!possible) return null;
  return {
    earnedScore: earned,
    publishedFullScore: possible,
    percent: (earned / possible) * 100,
  };
}

export const POINTS = "POINTS_V2";
export const LEGACY = "PERCENT_V1";

/** Integer cross multiplication avoids floating-point boundary surprises. */
export function scoreSnapshotMeetsThreshold(
  snapshot: CourseRewardScoreSnapshot,
  requiredScore: number,
  basis: string = POINTS
): boolean {
  if (snapshot.publishedFullScore <= 0) return false;
  if (basis === POINTS) return snapshot.earnedScore >= requiredScore;
  return (
    basis === LEGACY &&
    snapshot.earnedScore * 100 >= requiredScore * snapshot.publishedFullScore
  );
}

export function highestEligibleCourseRewardTier<
  T extends Readonly<{ requiredScore: number }>,
>(tiers: readonly T[], snapshot: CourseRewardScoreSnapshot): T | null {
  let highest: T | null = null;
  for (const tier of tiers) {
    if (!scoreSnapshotMeetsThreshold(snapshot, tier.requiredScore)) continue;
    if (highest === null || tier.requiredScore > highest.requiredScore) {
      highest = tier;
    }
  }
  return highest;
}

type Tier = { id: string; requiredScore: number; basis: string };
type History = {
  tierId: string;
  status: string;
  basis: string;
  snapshotTierRequiredScore: number;
  legacyFloor?: { pointsFloor: number } | null;
};

// Shared by the dashboard and the locked write path. The caller supplies all
// active tiers and all open/fulfilled claims, never a page of visible history.
export function rewardEligibility({
  tiers,
  claims,
  score,
  planned,
}: {
  tiers: readonly Tier[];
  claims: readonly History[];
  score: CourseRewardScoreSnapshot | null;
  planned: number;
}) {
  const open = claims.find(
    (c) => c.status === "PENDING" || c.status === "APPROVED"
  );
  const pendingQualified = open
    ? !!score &&
      scoreSnapshotMeetsThreshold(
        score,
        open.snapshotTierRequiredScore,
        open.basis
      )
    : null;
  const delivered = new Set<string>();
  let floor = 0,
    review = false;
  for (const claim of claims) {
    if (claim.status !== "FULFILLED") continue;
    delivered.add(claim.tierId);
    const points =
      claim.basis === POINTS
        ? claim.snapshotTierRequiredScore
        : claim.legacyFloor?.pointsFloor;
    if (!points) review = true;
    else floor = Math.max(floor, points);
  }
  const blocked =
    planned > 100
      ? ("over_budget" as const)
      : tiers.some((t) => t.basis !== POINTS)
        ? ("legacy_tiers" as const)
        : review
          ? ("legacy_review" as const)
          : !score
            ? ("unpublished" as const)
            : null;
  const candidates = tiers.filter(
    (t) => t.basis === POINTS && !delivered.has(t.id) && t.requiredScore > floor
  );
  const best =
    score && !blocked
      ? highestEligibleCourseRewardTier(candidates, score)
      : null;
  const next = blocked
    ? undefined
    : candidates
        .filter((t) => t.requiredScore > (score?.earnedScore ?? 0))
        .sort((a, b) => a.requiredScore - b.requiredScore)[0];
  const replacement =
    open?.status === "PENDING" &&
    best &&
    best.id !== open.tierId &&
    (!pendingQualified ||
      (open.basis === POINTS &&
        best.requiredScore > open.snapshotTierRequiredScore));
  return {
    blocked,
    pendingQualified,
    claimableTierId: open ? null : (best?.id ?? null),
    replacementTierId: replacement ? best.id : null,
    nextTierId: next?.id ?? null,
    missingPoints:
      next && score ? next.requiredScore - score.earnedScore : null,
    excludedTierIds: tiers
      .filter((t) => delivered.has(t.id) || t.requiredScore <= floor)
      .map((t) => t.id),
  };
}
