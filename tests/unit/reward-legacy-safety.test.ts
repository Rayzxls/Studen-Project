import { describe, expect, it } from "vitest";
import {
  LEGACY,
  POINTS,
  rewardEligibility,
} from "@/lib/reward/milestone-policy";

const tiers = [
  { id: "first", requiredScore: 40, basis: POINTS },
  { id: "second", requiredScore: 45, basis: POINTS },
  { id: "third", requiredScore: 50, basis: POINTS },
];
const base = {
  tiers,
  score: { earnedScore: 48, publishedFullScore: 60, percent: 80 },
  planned: 100,
};
const old = {
  tierId: "retired",
  basis: LEGACY,
  status: "FULFILLED",
  snapshotTierRequiredScore: 80,
};

describe("Legacy reward safeguards (Grill 23)", () => {
  it("holds only until every old delivery is reviewed, then uses the highest verified floor, not its percentage", () => {
    const reviewed = { ...old, legacyFloor: { pointsFloor: 40 } };
    const another = {
      ...old,
      tierId: "another",
      snapshotTierRequiredScore: 65,
    };
    expect(
      rewardEligibility({ ...base, claims: [reviewed, another] })
    ).toMatchObject({
      blocked: "legacy_review",
      claimableTierId: null,
      replacementTierId: null,
      nextTierId: null,
    });
    const lower = { ...another, legacyFloor: { pointsFloor: 30 } };
    for (const claims of [
      [reviewed, lower],
      [lower, reviewed],
    ]) {
      expect(rewardEligibility({ ...base, claims })).toMatchObject({
        blocked: null,
        excludedTierIds: ["first"],
        claimableTierId: "second",
        nextTierId: "third",
        missingPoints: 2,
      });
    }
  });

  it("does not treat a skipped or rejected percentage tier as a prior delivery", () => {
    const claims = ["SUPERSEDED", "REJECTED"].map((status, index) => ({
      ...old,
      tierId: tiers[index].id,
      status,
    }));
    expect(rewardEligibility({ ...base, claims })).toMatchObject({
      blocked: null,
      excludedTierIds: [],
      claimableTierId: "second",
    });
  });

  it("excludes both the same award reissued with a higher point threshold and lower point deliveries", () => {
    const delivered = {
      ...old,
      tierId: "third",
      legacyFloor: { pointsFloor: 30 },
    };
    const current = {
      ...old,
      tierId: "new",
      basis: POINTS,
      snapshotTierRequiredScore: 45,
    };
    expect(
      rewardEligibility({
        ...base,
        score: { earnedScore: 60, publishedFullScore: 60, percent: 100 },
        claims: [delivered, current],
      })
    ).toMatchObject({
      blocked: null,
      excludedTierIds: ["first", "second", "third"],
      claimableTierId: null,
      nextTierId: null,
    });
  });

  it("never compares an approved or pending percentage threshold against the raw points or rounded display", () => {
    for (const status of ["PENDING", "APPROVED"]) {
      const claims = [{ ...old, status }];
      expect(rewardEligibility({ ...base, claims })).toMatchObject({
        pendingQualified: true,
        claimableTierId: null,
        replacementTierId: null,
      });
      expect(
        rewardEligibility({
          ...base,
          claims,
          score: { earnedScore: 47, publishedFullScore: 59, percent: 80 },
        })
      ).toMatchObject({
        pendingQualified: false,
        claimableTierId: null,
        replacementTierId: status === "PENDING" ? "second" : null,
      });
    }
  });

  it("preserves zero-percent historical requirements but never offers a new zero-point request", () => {
    const zero = { id: "old-zero", requiredScore: 0, basis: LEGACY };
    const pending = {
      ...old,
      tierId: zero.id,
      status: "PENDING",
      snapshotTierRequiredScore: 0,
    };
    expect(
      rewardEligibility({ ...base, tiers: [...tiers, zero], claims: [] })
    ).toMatchObject({
      blocked: "legacy_tiers",
      claimableTierId: null,
    });
    expect(
      rewardEligibility({
        ...base,
        claims: [pending],
        score: { earnedScore: 0, publishedFullScore: 60, percent: 0 },
      })
    ).toMatchObject({
      pendingQualified: true,
      claimableTierId: null,
    });
    expect(
      rewardEligibility({ ...base, claims: [pending], score: null })
        .pendingQualified
    ).toBe(false);
  });
});
