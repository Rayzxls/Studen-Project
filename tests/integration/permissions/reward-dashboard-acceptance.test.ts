// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { describeReward } from "./_reward-fixtures";
import { db } from "@/lib/db/client";
import { Conflict, Forbidden, ValidationError } from "@/lib/errors";
import { archiveCourseOffering } from "@/lib/course/archive";
import {
  archiveCourseRewardTier,
  updateCourseRewardTier,
  claimHighestEligibleCourseReward,
  createCourseRewardTier,
  getStudentCourseRewardMilestoneDashboard,
  getTeacherCourseRewardMilestoneDashboard,
  resolveCourseRewardClaim,
  type CourseRewardClaimView,
} from "@/lib/reward/course-milestones";
import {
  commitGrade,
  fingerprint,
  gradeState,
} from "@/lib/scoring/grade-service";
import { enrollStudent, setupTestCourse } from "./_fixtures";

async function fixture() {
  const { courseOfferingId, teacherUserId, studentUserId, otherStudentUserId } =
    await setupTestCourse("RewardPeer");
  const { id: enrollmentId } = await enrollStudent(
    courseOfferingId,
    studentUserId
  );
  const teacher = { actorUserId: teacherUserId };
  const student = { actorUserId: studentUserId };
  const tier = (requiredScore: number) =>
    createCourseRewardTier({
      courseOfferingId,
      title: "Reward " + requiredScore,
      requiredScore,
      ctx: teacher,
    });
  const publish = (value: number) =>
    db.scoreItem.create({
      data: {
        courseOfferingId,
        name: "Assessment",
        fullScore: 100,
        publishedAt: new Date(),
        entries: { create: { enrollmentId, value, markedById: teacherUserId } },
      },
      include: { entries: true },
    });
  const mine = () =>
    getStudentCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: student,
    });
  const request = () =>
    claimHighestEligibleCourseReward({ enrollmentId, ctx: student });
  const decide = (
    claim: CourseRewardClaimView,
    outcome: "APPROVED" | "WITHDRAW" | "REJECTED" | "FULFILLED" | "CANCELLED",
    reason?: string
  ) =>
    resolveCourseRewardClaim({
      claimId: claim.id,
      expectedVersion: claim.rowVersion,
      outcome,
      reason,
      ctx: outcome === "CANCELLED" ? student : teacher,
    });
  return {
    courseOfferingId,
    enrollmentId,
    teacher,
    student,
    otherStudentUserId,
    tier,
    publish,
    mine,
    request,
    decide,
  };
}

describeReward("Course reward acceptance on disposable PostgreSQL", () => {
  beforeEach(() => {
    vi.stubEnv("COURSE_REWARD_MILESTONES_ENABLED", "1");
    vi.stubEnv("COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED", "1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("T02: offers no award before publication or at 49, then only 50 at 50 and 80 at 85", async () => {
    const { tier, mine, request, publish, enrollmentId, student } =
      await fixture();
    const bronze = await tier(50);
    await tier(65);
    const gold = await tier(80);
    await tier(90);
    expect(await mine()).toMatchObject({
      blocked: "unpublished",
      claimableTierId: null,
    });
    const item = await publish(49);
    const change = (value: number) =>
      db.scoreEntry.update({
        where: { id: item.entries[0].id },
        data: { value },
      });
    expect(await mine()).toMatchObject({
      claimableTierId: null,
      missingPoints: 1,
    });
    await expect(request()).rejects.toBeInstanceOf(Conflict);
    await change(50);
    expect((await mine()).claimableTierId).toBe(bronze.id);
    await change(85);
    expect((await mine()).claimableTierId).toBe(gold.id);
    await expect(
      claimHighestEligibleCourseReward({
        enrollmentId,
        ctx: student,
        expectedTierId: bronze.id,
        expectedVersion: bronze.version,
      })
    ).rejects.toBeInstanceOf(Conflict);
    expect((await request()).tierId).toBe(gold.id);
  });

  it("T13: renaming and increasing a delivered tier never unlocks its ID a second time", async () => {
    const { tier, teacher, request, decide, publish, mine } = await fixture();
    const first = await tier(50);
    await publish(95);
    await decide(await decide(await request(), "APPROVED"), "FULFILLED");
    await updateCourseRewardTier({
      tierId: first.id,
      requiredScore: 90,
      title: "Renamed",
      expectedVersion: first.version,
      ctx: teacher,
    });
    expect(await mine()).toMatchObject({
      claimableTierId: null,
      excludedTierIds: [first.id],
    });
    await expect(request()).rejects.toBeInstanceOf(Conflict);
  });

  it("T17: restoring enrollment rechecks approved points; archive warning changes on approval and freezes without delivery", async () => {
    const {
      tier,
      teacher,
      courseOfferingId,
      enrollmentId,
      request,
      decide,
      publish,
      mine,
    } = await fixture();
    const archive = (acknowledgedRewardVersion?: string) =>
      archiveCourseOffering({
        actorUserId: teacher.actorUserId,
        courseOfferingId,
        reason: "ปิดภาคเรียน",
        acknowledgedVersion: "0",
        acknowledgedRewardVersion,
      });
    const warning = async (version?: string) => {
      try {
        await archive(version);
      } catch (e) {
        if (e instanceof ValidationError) return e.errors;
        throw e;
      }
      throw Error("archived before confirming the current claims");
    };
    await tier(80);
    const item = await publish(85);
    const original = await request();
    const stale = await warning();
    expect(stale.rewardPending).toBe("1");
    const approved = await decide(original, "APPROVED");
    const change = async (value: number) =>
      db.scoreEntry.update({
        where: { id: item.entries[0].id },
        data: { value },
      });
    await db.enrollment.update({
      where: { id: enrollmentId },
      data: { removedAt: new Date(), removedById: teacher.actorUserId },
    });
    await expect(decide(approved, "FULFILLED")).rejects.toBeInstanceOf(
      Forbidden
    );
    await change(70);
    await db.enrollment.update({
      where: { id: enrollmentId },
      data: { removedAt: null, removedById: null },
    });
    expect((await mine()).pendingQualified).toBe(false);
    await expect(decide(approved, "FULFILLED")).rejects.toBeInstanceOf(
      Conflict
    );
    await change(85);
    expect((await mine()).pendingQualified).toBe(true);
    const current = await warning(stale.rewardVersion);
    expect(current.rewardApproved).toBe("1");
    await archive(current.rewardVersion);
    await expect(decide(approved, "FULFILLED")).rejects.toBeInstanceOf(
      Forbidden
    );
    expect(
      await db.courseRewardClaim.findUnique({ where: { id: original.id } })
    ).toMatchObject({ status: "APPROVED", rowVersion: approved.rowVersion });
  });

  it("T15: archiving stops new requests but the teacher can still approve and deliver the pending one", async () => {
    const {
      courseOfferingId,
      teacher,
      tier,
      publish,
      request,
      mine,
      decide,
      otherStudentUserId,
    } = await fixture();
    const old = await tier(80);
    const item = await publish(85);
    const other = await enrollStudent(courseOfferingId, otherStudentUserId);
    await db.scoreEntry.create({
      data: {
        scoreItemId: item.id,
        enrollmentId: other.id,
        value: 85,
        markedById: teacher.actorUserId,
      },
    });
    const otherStudent = { actorUserId: otherStudentUserId };
    const before = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: otherStudent,
    });
    expect(before.claimableTierId).toBe(old.id);
    const original = await request();
    const archive = {
      tierId: old.id,
      ctx: teacher,
      expectedVersion: old.version,
      expectedCourseId: courseOfferingId,
      expectedOpen: 1,
    };
    await expect(
      archiveCourseRewardTier({ ...archive, expectedOpen: 0 })
    ).rejects.toBeInstanceOf(Conflict);
    await expect(
      archiveCourseRewardTier({
        ...archive,
        expectedVersion: old.version + 1,
      })
    ).rejects.toBeInstanceOf(Conflict);
    await archiveCourseRewardTier(archive);
    await expect(
      claimHighestEligibleCourseReward({
        enrollmentId: other.id,
        ctx: otherStudent,
      })
    ).rejects.toBeInstanceOf(Conflict);
    expect(await mine()).toMatchObject({
      tiers: [],
      pendingClaimId: original.id,
      pendingQualified: true,
    });
    const queue = await getTeacherCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: teacher,
    });
    expect(queue.pendingClaims).toMatchObject([
      { id: original.id, qualified: true },
    ]);
    const approved = await decide(original, "APPROVED");
    expect(await decide(approved, "FULFILLED")).toMatchObject({
      id: original.id,
      status: "FULFILLED",
      snapshotTierVersion: old.version,
    });
    await expect(request()).rejects.toBeInstanceOf(Conflict);
  });

  it("T20: every claim action preserves this student's actual marks, grade and complete publication history", async () => {
    vi.stubEnv("GRADE_PUBLICATION_ENABLED", "true");
    const {
      courseOfferingId,
      enrollmentId,
      student,
      teacher,
      tier,
      publish,
      request,
      decide,
    } = await fixture();
    const item = await publish(85);
    const prior = await gradeState(db, courseOfferingId);
    await commitGrade(db, courseOfferingId, teacher.actorUserId, {
      event: "PUBLISH",
      requestId: randomUUID(),
      token: fingerprint(courseOfferingId, prior.version, {
        items: [item],
        rows: [{ enrollmentId, entries: item.entries, removedAt: null }],
      }),
      policy: prior.policy,
      restoredVersion: null,
      acknowledgedDrafts: true,
      reason: "QA baseline",
    });
    const snapshot = async () => ({
      scores: await db.scoreItem.findMany({
        where: { courseOfferingId },
        include: { entries: { orderBy: { id: "asc" } } },
        orderBy: { id: "asc" },
      }),
      revisions: await db.gradeRevision.findMany({
        where: { courseOfferingId },
        include: { results: { orderBy: { enrollmentId: "asc" } } },
        orderBy: { version: "asc" },
      }),
    });
    const before = await snapshot();
    expect(before.revisions).toHaveLength(1);
    expect(before.revisions[0].state).toBe("PUBLISHED");
    expect(Number(before.revisions[0].results[0].grade)).toBe(4);
    const unchanged = async () => {
      expect(await snapshot()).toEqual(before);
    };

    // Add a higher tier to enable replacement without changing the score under test.
    await tier(50);
    const first = await request();
    await unchanged();
    const gold = await tier(80);
    const replacement = await resolveCourseRewardClaim({
      claimId: first.id,
      expectedVersion: first.rowVersion,
      expectedTierId: gold.id,
      expectedTierVersion: gold.version,
      outcome: "REPLACED",
      ctx: student,
    });
    await unchanged();
    const approved = await decide(replacement, "APPROVED");
    await unchanged();
    const reopened = await decide(approved, "WITHDRAW", "Review needed");
    await unchanged();
    await decide(reopened, "REJECTED", "Please submit again");
    await unchanged();
    await decide(await request(), "CANCELLED");
    await unchanged();
    const final = await decide(await request(), "APPROVED");
    expect((await decide(final, "FULFILLED")).status).toBe("FULFILLED");
    await unchanged();
  });
});
