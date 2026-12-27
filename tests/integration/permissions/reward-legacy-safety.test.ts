// @vitest-environment node
import { expect } from "vitest";
import { itReward } from "./_reward-fixtures";
import { db } from "@/lib/db/client";
import {
  claimHighestEligibleCourseReward,
  createCourseRewardTier,
  getStudentCourseRewardMilestoneDashboard,
  getTeacherCourseRewardMilestoneDashboard,
  updateCourseRewardTier,
} from "@/lib/reward/course-milestones";
import { LEGACY, POINTS } from "@/lib/reward/milestone-policy";
import { enrollStudent, setupTestCourse } from "./_fixtures";

itReward(
  "limits legacy holds to one enrollment, honors reviewed floors and never backdates an approval",
  async () => {
    const {
      courseOfferingId,
      teacherUserId,
      otherTeacherUserId,
      studentUserId,
      otherStudentUserId,
    } = await setupTestCourse("RewardPeer");
    const env = {
      COURSE_REWARD_MILESTONES_ENABLED: "1",
      COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED: "1",
    };
    const teacher = { actorUserId: teacherUserId, env };
    const student = { actorUserId: studentUserId, env };
    const { id: enrollmentId } = await enrollStudent(
      courseOfferingId,
      studentUserId
    );
    const peer = await enrollStudent(courseOfferingId, otherStudentUserId);
    await db.scoreItem.create({
      data: {
        courseOfferingId,
        name: "Published",
        publishedAt: new Date(),
        fullScore: 60,
        entries: {
          create: [enrollmentId, peer.id].map((id) => ({
            value: 48,
            markedById: teacherUserId,
            enrollmentId: id,
          })),
        },
      },
    });
    const snapshot = { basis: LEGACY, requiredScore: 80, title: "Old award" };
    const original = await db.courseRewardTier.create({
      data: {
        ...snapshot,
        courseOfferingId,
        revisions: { create: { ...snapshot, version: 1 } },
      },
    });
    const old = await db.courseRewardClaim.create({
      data: {
        enrollmentId,
        tierId: original.id,
        status: "FULFILLED",
        basis: LEGACY,
        requestedAt: new Date("2026-04-01T10:00:00Z"),
        resolvedAt: new Date("2026-04-02T10:00:00Z"),
        resolvedByUserId: teacherUserId,
        snapshotTierTitle: snapshot.title,
        snapshotTierVersion: 1,
        snapshotTierRequiredScore: 80,
        snapshotScorePercent: 80,
        snapshotEarnedScore: 48,
        snapshotPublishedFullScore: 60,
      },
    });
    await updateCourseRewardTier({
      tierId: original.id,
      title: "Reissued award",
      requiredScore: 48,
      expectedVersion: 1,
      confirmPointConversion: true,
      ctx: teacher,
    });
    const tier = (requiredScore: number) =>
      createCourseRewardTier({
        courseOfferingId,
        title: "New " + requiredScore,
        requiredScore,
        ctx: teacher,
      });
    const lower = await tier(40);
    const higher = await tier(45);
    const dashboard = (actorUserId: string) =>
      getStudentCourseRewardMilestoneDashboard({
        courseOfferingId,
        ctx: { actorUserId, env },
      });
    const request = () =>
      claimHighestEligibleCourseReward({ enrollmentId, ctx: student });
    expect(await dashboard(studentUserId)).toMatchObject({
      blocked: "legacy_review",
      claimableTierId: null,
    });
    await expect(request()).rejects.toMatchObject({
      code: "course_reward_legacy_review",
    });
    expect(await dashboard(otherStudentUserId)).toMatchObject({
      blocked: null,
      claimableTierId: original.id,
    });

    const review = () =>
      getTeacherCourseRewardMilestoneDashboard({
        courseOfferingId,
        ctx: teacher,
      });
    expect((await review()).awaitingEvidence).toMatchObject([
      { id: old.id, snapshotTierRequiredScore: 80 },
    ]);
    // Synthetic, externally verified evidence. No automatic unit conversion.
    const evidence = {
      claimId: old.id,
      pointsFloor: 40,
      reason: "QA: documented equivalent level",
    };
    await expect(
      db.courseRewardLegacyFloor.create({
        data: { ...evidence, reviewerId: otherTeacherUserId },
      })
    ).rejects.toThrow(/invalid legacy review/);
    await db.courseRewardLegacyFloor.create({
      data: { ...evidence, reviewerId: teacherUserId },
    });
    await expect(
      db.courseRewardLegacyFloor.update({
        where: { claimId: old.id },
        data: { pointsFloor: 1 },
      })
    ).rejects.toThrow(/immutable reward evidence/);
    const current = await dashboard(studentUserId);
    expect((await review()).awaitingEvidence).toEqual([]);
    expect(current).toMatchObject({
      blocked: null,
      claimableTierId: higher.id,
    });
    expect(current.excludedTierIds).toEqual(
      expect.arrayContaining([lower.id, original.id])
    );
    expect(current.claims).toMatchObject([
      {
        id: old.id,
        status: "FULFILLED",
        basis: LEGACY,
        snapshotTierRequiredScore: 80,
        snapshotEarnedScore: 48,
        snapshotPublishedFullScore: 60,
        events: [],
      },
    ]);
    expect(JSON.stringify(current)).not.toContain(evidence.reason);
    expect(await request()).toMatchObject({
      tierId: higher.id,
      basis: POINTS,
      snapshotEarnedScore: 48,
    });
    expect(
      await db.courseRewardClaim.findUniqueOrThrow({ where: { id: old.id } })
    ).toEqual(old);
  }
);
