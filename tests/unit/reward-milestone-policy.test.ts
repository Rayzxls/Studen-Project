import { describe, expect, it } from "vitest";

import {
  courseRewardScoreSnapshot,
  rewardEligibility,
  highestEligibleCourseRewardTier,
  normalizeCourseRewardResolutionReason,
  normalizeCourseRewardTierInput,
  scoreSnapshotMeetsThreshold,
} from "@/lib/reward/milestone-policy";

const PUBLISHED = new Date("2026-08-17T00:00:00Z");

describe("Course Reward milestone policy", () => {
  it("selects above the highest delivered threshold, not the highest request", () => {
    const tiers = [50, 65, 80, 90].map((requiredScore) => ({
      id: String(requiredScore),
      requiredScore,
      basis: "POINTS_V2",
    }));
    const pending = {
      tierId: "80",
      basis: "POINTS_V2",
      snapshotTierRequiredScore: 80,
      status: "PENDING",
    };
    const check = (earnedScore: number, claims: (typeof pending)[]) =>
      rewardEligibility({
        tiers,
        claims,
        planned: 100,
        score: { earnedScore, publishedFullScore: 100, percent: earnedScore },
      });
    expect(check(70, [pending])).toMatchObject({
      claimableTierId: null,
      replacementTierId: "65",
      pendingQualified: false,
    });
    expect(check(95, [pending])).toMatchObject({
      replacementTierId: "90",
      pendingQualified: true,
    });
    expect(check(95, [{ ...pending, status: "APPROVED" }])).toMatchObject({
      claimableTierId: null,
      replacementTierId: null,
    });
    const received = {
      ...pending,
      tierId: "65",
      status: "FULFILLED",
      snapshotTierRequiredScore: 65,
    };
    expect(check(70, [pending, received]).replacementTierId).toBeNull();
    expect(check(70, [received])).toMatchObject({
      nextTierId: "80",
      missingPoints: 10,
      claimableTierId: null,
    });
    expect(
      check(95, [received, { ...received, tierId: "90" }]).claimableTierId
    ).toBe("80");
    expect(check(85, [{ ...received, basis: "PERCENT_V1" }]).blocked).toBe(
      "legacy_review"
    );
    expect(
      check(85, [{ ...pending, status: "REJECTED" }]).claimableTierId
    ).toBe("80");
  });
  it("normalizes tier copy and accepts only whole thresholds from 1 through 100", () => {
    expect(
      normalizeCourseRewardTierInput({
        title: "  Gold badge  ",
        description: "  Finish strong  ",
        fulfillmentInstructions: " ",
        requiredScore: 80,
      })
    ).toEqual({
      title: "Gold badge",
      description: "Finish strong",
      fulfillmentInstructions: null,
      requiredScore: 80,
    });
    for (const requiredScore of [1, 100])
      expect(
        normalizeCourseRewardTierInput({ title: "tier", requiredScore })
          .requiredScore
      ).toBe(requiredScore);
    for (const requiredScore of [-1, 0, 50.5, 101, Number.NaN]) {
      expect(() =>
        normalizeCourseRewardTierInput({ title: "Tier", requiredScore })
      ).toThrow("required_score_invalid");
    }
  });

  it("uses only published score items and freezes the exact score shape", () => {
    const snapshot = courseRewardScoreSnapshot(
      [
        { id: "quiz", fullScore: 20, publishedAt: PUBLISHED },
        { id: "midterm", fullScore: 80, publishedAt: PUBLISHED },
        { id: "draft", fullScore: 100, publishedAt: null },
      ],
      [
        { scoreItemId: "quiz", value: 20 },
        { scoreItemId: "midterm", value: 60 },
        { scoreItemId: "draft", value: 100 },
      ]
    );
    expect(snapshot).toEqual({
      percent: 80,
      earnedScore: 80,
      publishedFullScore: 100,
    });
  });

  it("returns no eligibility before any score is published", () => {
    expect(
      courseRewardScoreSnapshot(
        [{ id: "draft", fullScore: 10, publishedAt: null }],
        [{ scoreItemId: "draft", value: 10 }]
      )
    ).toBeNull();
  });

  it("uses earned points for new requests, but exact percentages for old ones", () => {
    const snapshot = {
      percent: 80,
      earnedScore: 8,
      publishedFullScore: 10,
    };
    expect(scoreSnapshotMeetsThreshold(snapshot, 80)).toBe(false);
    expect(scoreSnapshotMeetsThreshold(snapshot, 80, "PERCENT_V1")).toBe(true);
    expect(scoreSnapshotMeetsThreshold(snapshot, 81, "PERCENT_V1")).toBe(false);
    expect(scoreSnapshotMeetsThreshold(snapshot, 8)).toBe(true);
    expect(scoreSnapshotMeetsThreshold(snapshot, 81)).toBe(false);
    expect(
      highestEligibleCourseRewardTier(
        [
          { id: "50", requiredScore: 50 },
          { id: "80", requiredScore: 80 },
          { id: "90", requiredScore: 90 },
        ],
        { ...snapshot, earnedScore: 80, publishedFullScore: 100 }
      )
    ).toEqual({ id: "80", requiredScore: 80 });
  });

  it("requires an explainable rejection reason but not a fulfilment note", () => {
    expect(
      normalizeCourseRewardResolutionReason(undefined, { required: false })
    ).toBeNull();
    expect(() =>
      normalizeCourseRewardResolutionReason("no", { required: true })
    ).toThrow("resolution_reason_too_short");
    expect(
      normalizeCourseRewardResolutionReason("  score corrected  ", {
        required: true,
      })
    ).toBe("score corrected");
  });
});
