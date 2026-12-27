// @vitest-environment node

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  describeReward,
  hasMigratedFixtures,
  itReward,
} from "./_reward-fixtures";

import { db } from "@/lib/db/client";
import { Conflict, Forbidden, Unauthorized } from "@/lib/errors";
import * as claimEvents from "@/lib/reward/claim-events";
import {
  archiveCourseRewardTier,
  claimHighestEligibleCourseReward,
  createCourseRewardTier,
  getStudentCourseRewardMilestoneDashboard,
  getTeacherCourseRewardMilestoneDashboard,
  resolveCourseRewardClaim,
  updateCourseRewardTier,
} from "@/lib/reward/course-milestones";
import {
  enrollStudent,
  setupTestCourse,
  type TestCourseContext,
} from "./_fixtures";

import {
  claimCourseRewardAction,
  changeCourseRewardAction,
} from "@/app/student/courses/[id]/rewards/actions";
import { resolveCourseRewardClaimAction } from "@/app/teacher/courses/[id]/rewards/actions";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const ENABLED = {
  COURSE_REWARD_MILESTONES_ENABLED: "1",
  COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED: "1",
} as const;

async function legacyTier(courseOfferingId: string) {
  const tier = { basis: "PERCENT_V1", title: "Legacy", requiredScore: 80 };
  return db.courseRewardTier.create({
    data: {
      courseOfferingId,
      ...tier,
      revisions: { create: { ...tier, version: 1 } },
    },
  });
}

function legacyRequest(tierId: string, enrollmentId: string) {
  return db.courseRewardClaim.create({
    data: {
      tierId,
      enrollmentId,
      basis: "PERCENT_V1",
      requestedAt: new Date(),
      snapshotTierTitle: "Legacy",
      snapshotTierRequiredScore: 80,
      snapshotTierVersion: 1,
      snapshotScorePercent: 80,
      snapshotEarnedScore: 48,
      snapshotPublishedFullScore: 60,
    },
  });
}

// Rehearsal verifies actual pre-migration records. CI starts from an empty
// migrated schema, so create the same two score projections with fresh IDs.
async function coursePair() {
  if (hasMigratedFixtures)
    return { student: "s", legacy: "l", current: "c", pending: "p" };
  const legacy = await setupTestCourse("RewardPeer");
  const current = await setupTestCourse("RewardPeer");
  const student = legacy.studentUserId;
  const score = async (
    course: TestCourseContext,
    value: number,
    fullScore: number
  ) => {
    const { id: enrollmentId } = await enrollStudent(
      course.courseOfferingId,
      student
    );
    await db.scoreItem.create({
      data: {
        courseOfferingId: course.courseOfferingId,
        name: "Published",
        fullScore,
        publishedAt: new Date(),
        entries: {
          create: { enrollmentId, value, markedById: course.teacherUserId },
        },
      },
    });
    return enrollmentId;
  };
  const enrollment = await score(legacy, 48, 60);
  await score(current, 85, 100);
  const tier = await legacyTier(legacy.courseOfferingId);
  const claim = await legacyRequest(tier.id, enrollment);
  return {
    student,
    legacy: legacy.courseOfferingId,
    current: current.courseOfferingId,
    pending: claim.id,
  };
}

itReward(
  "isolates a legacy 48/60 request from the same student's 85 in another course",
  async () => {
    const pair = await coursePair();
    const ctx = { actorUserId: pair.student, env: ENABLED };
    const legacy = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId: pair.legacy,
      ctx,
    });
    const other = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId: pair.current,
      ctx,
    });
    expect(legacy).toMatchObject({
      pendingClaimId: pair.pending,
      pendingQualified: true,
      score: { earnedScore: 48, percent: 80 },
    });
    expect(other).toMatchObject({
      pendingClaimId: null,
      score: { earnedScore: 85 },
    });
  }
);

describeReward("Course Score Milestone permissions and claim lifecycle", () => {
  let ctx: TestCourseContext;
  let enrollmentId: string;

  beforeEach(async () => {
    ctx = await setupTestCourse("RewardPeer");
    const enrollment = await enrollStudent(
      ctx.courseOfferingId,
      ctx.studentUserId
    );
    enrollmentId = enrollment.id;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function createTier(
    requiredScore: number,
    title = `Tier ${requiredScore}`
  ) {
    return createCourseRewardTier({
      courseOfferingId: ctx.courseOfferingId,
      title,
      requiredScore,
      fulfillmentInstructions: "Show this claim to the Teacher",
      ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
    });
  }

  async function setPublishedScore(value: number, fullScore = 100) {
    const item = await db.scoreItem.create({
      data: {
        courseOfferingId: ctx.courseOfferingId,
        name: "Published score for milestone test",
        fullScore,
        publishedAt: new Date("2026-08-17T00:00:00Z"),
      },
      select: { id: true },
    });
    await db.scoreEntry.create({
      data: {
        scoreItemId: item.id,
        enrollmentId,
        value,
        markedById: ctx.teacherUserId,
      },
    });
    return item.id;
  }

  it("checks confirmation, actor, operation and duplicate tokens at the form boundary", async () => {
    for (const [k, v] of Object.entries(ENABLED)) vi.stubEnv(k, v);
    const tier = await createTier(60);
    await setPublishedScore(80);
    const as = (id: string, role: string) =>
      auth.mockResolvedValue({ user: { id, role, sessionVersion: 0 } });
    as(ctx.studentUserId, "STUDENT");
    const data = new FormData();
    for (const [key, value] of Object.entries({
      courseId: ctx.courseOfferingId,
      enrollmentId,
      tierId: tier.id,
      version: "1",
      commandId: "request-" + enrollmentId,
    }))
      data.set(key, value);
    expect(await claimCourseRewardAction({}, data)).toEqual({ ok: true });
    const a = await db.courseRewardClaim.findFirstOrThrow({
      where: { enrollmentId },
    });
    data.set("claimId", a.id);
    data.set("rowVersion", "1");
    data.set("outcome", "APPROVED");
    data.set("commandId", "decision-" + a.id);
    await expect(
      resolveCourseRewardClaimAction({}, data)
    ).rejects.toBeInstanceOf(Forbidden);
    data.set("confirm", "yes");
    expect(await changeCourseRewardAction({}, data)).toHaveProperty("error");
    // A mismatched role invalidates the session before authorization.
    as(ctx.teacherUserId, "ADMIN");
    await expect(
      resolveCourseRewardClaimAction({}, data)
    ).rejects.toBeInstanceOf(Unauthorized);
    // An authenticated administrator is still not the course teacher.
    const admin = await db.user.create({
      data: {
        identifier: ctx.prefix + "_admin@test.local",
        passwordHash: "disabled",
        role: "ADMIN",
        admin: { create: { firstName: "Test", lastName: "Admin" } },
      },
      select: { id: true },
    });
    as(admin.id, "ADMIN");
    await expect(
      resolveCourseRewardClaimAction({}, data)
    ).rejects.toBeInstanceOf(Forbidden);
    as(ctx.otherTeacherUserId, "TEACHER");
    expect(await resolveCourseRewardClaimAction({}, data)).toHaveProperty(
      "error"
    );
    as(ctx.teacherUserId, "TEACHER");
    data.delete("confirm");
    expect(await resolveCourseRewardClaimAction({}, data)).toHaveProperty(
      "error"
    );
    data.set("confirm", "yes");
    data.set("outcome", "CANCELLED");
    expect(await resolveCourseRewardClaimAction({}, data)).toHaveProperty(
      "error"
    );
    as(ctx.studentUserId, "STUDENT");
    expect(await changeCourseRewardAction({}, data)).toEqual({ ok: true });
    expect(await changeCourseRewardAction({}, data)).toEqual({ ok: true });
    expect(await claimCourseRewardAction({}, data)).toHaveProperty("error");
    expect(await db.courseRewardEvent.count({ where: { claimId: a.id } })).toBe(
      2
    );
    expect(
      await db.courseRewardNotice.count({ where: { claimId: a.id } })
    ).toBe(2);
  });

  it("waits for an in-flight removal before deciding an approval", async () => {
    await createTier(50);
    await setPublishedScore(60);
    const claim = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
    });
    let decision: Promise<unknown> | undefined;
    await db.$transaction(async (tx) => {
      await tx.enrollment.update({
        where: { id: enrollmentId },
        data: { removedAt: new Date(), removedById: ctx.teacherUserId },
      });
      decision = resolveCourseRewardClaim({
        claimId: claim.id,
        expectedVersion: claim.rowVersion,
        outcome: "APPROVED",
        ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
      }).catch((error) => error);
      await new Promise((done) => setTimeout(done, 300));
    });
    expect(await decision).toBeInstanceOf(Forbidden);
    expect(
      await db.courseRewardEvent.count({ where: { claimId: claim.id } })
    ).toBe(1);
  });

  it("counts 48/60 as 48 points and blocks stale choices without touching scores", async () => {
    const tier = await createTier(50);
    const higher = await createTier(60);
    const item = await setPublishedScore(48, 60);
    const courseOfferingId = ctx.courseOfferingId,
      student = { actorUserId: ctx.studentUserId, env: ENABLED };
    const dashboard = () =>
      getStudentCourseRewardMilestoneDashboard({
        courseOfferingId,
        ctx: student,
      });
    const request = () =>
      claimHighestEligibleCourseReward({
        enrollmentId,
        ctx: student,
        expectedTierId: tier.id,
        expectedVersion: 1,
      });
    await db.scoreItem.create({
      data: {
        courseOfferingId,
        name: "draft",
        fullScore: 40,
        entries: {
          create: { enrollmentId, value: 40, markedById: ctx.teacherUserId },
        },
      },
    });
    expect(await dashboard()).toMatchObject({
      score: { earnedScore: 48, percent: 80 },
      missingPoints: 2,
      claimableTierId: null,
    });
    await expect(request()).rejects.toBeInstanceOf(Conflict);
    await db.scoreEntry.update({
      where: { scoreItemId_enrollmentId: { scoreItemId: item, enrollmentId } },
      data: { value: 60 },
    });
    await expect(request()).rejects.toBeInstanceOf(Conflict);
    expect(await dashboard()).toMatchObject({
      claimableTierId: higher.id,
      claims: [],
    });
  });

  it("keeps the submitted image on both dashboards after a replacement and reset", async () => {
    const owner = { actorUserId: ctx.teacherUserId, env: ENABLED };
    const student = { actorUserId: ctx.studentUserId, env: ENABLED };
    const courseOfferingId = ctx.courseOfferingId;
    const tier = await createTier(50);
    const store = async (key: string) =>
      db.fileAttachment.create({
        data: {
          ownerId: tier.id,
          ownerType: "COURSE_REWARD_TIER",
          uploadedById: owner.actorUserId,
          sizeBytes: 120,
          mimeType: "image/png",
          originalFilename: "gift.png",
          r2Key: tier.id + key,
        },
      });
    const a = await store("a"),
      b = await store("b");
    const edit = (
      imageId: string | null | undefined,
      expectedVersion: number
    ) =>
      updateCourseRewardTier({
        tierId: tier.id,
        title: "gift",
        requiredScore: 50,
        imageId,
        expectedVersion,
        ctx: owner,
      });
    expect((await edit(a.id, 1)).imageId).toBe(a.id);
    await setPublishedScore(80);
    const claim = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: student,
    });
    expect(claim.snapshotImageId).toBe(a.id);
    await expect(
      db.courseRewardClaim.update({
        where: { id: claim.id },
        data: { snapshotImageId: b.id },
      })
    ).rejects.toThrow("immutable reward image snapshot");
    await expect(edit(b.id, 1)).rejects.toBeInstanceOf(Conflict);
    expect((await edit(b.id, 2)).imageId).toBe(b.id);
    expect((await edit(undefined, 3)).imageId).toBe(b.id);
    expect((await edit(null, 4)).imageId).toBeNull();
    const mine = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: student,
    });
    const queue = await getTeacherCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: owner,
    });
    expect(mine.claims[0].snapshotImageId).toBe(a.id);
    expect(queue.pendingClaims[0].snapshotImageId).toBe(a.id);
    expect(mine.tiers[0].imageId).toBeNull();
    await resolveCourseRewardClaim({
      claimId: claim.id,
      expectedVersion: claim.rowVersion,
      outcome: "REJECTED",
      reason: "Retry request",
      ctx: owner,
    });
    const retry = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: student,
    });
    expect(retry.id).not.toBe(claim.id);
    expect(retry.snapshotImageId).toBeNull();
    const history = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: student,
    });
    expect(history.claims.find((c) => c.id === claim.id)?.snapshotImageId).toBe(
      a.id
    );
    const revisions = await db.courseRewardTierRevision.findMany({
      where: { tierId: tier.id },
      orderBy: { version: "asc" },
    });
    expect(revisions.map((r) => r.imageId)).toEqual([
      null,
      a.id,
      b.id,
      b.id,
      null,
    ]);
  });

  it("fails closed and permits only the owning Teacher to configure tiers", async () => {
    await expect(
      createCourseRewardTier({
        courseOfferingId: ctx.courseOfferingId,
        title: "Closed",
        requiredScore: 50,
        ctx: { actorUserId: ctx.teacherUserId, env: {} },
      })
    ).rejects.toBeInstanceOf(Forbidden);

    await expect(
      createCourseRewardTier({
        courseOfferingId: ctx.courseOfferingId,
        title: "Foreign",
        requiredScore: 50,
        ctx: { actorUserId: ctx.otherTeacherUserId, env: ENABLED },
      })
    ).rejects.toBeInstanceOf(Forbidden);

    const tier = await createTier(50);
    await expect(createTier(50, "Duplicate threshold")).rejects.toBeInstanceOf(
      Conflict
    );
    await expect(
      db.courseRewardTierRevision.count({ where: { tierId: tier.id } })
    ).resolves.toBe(1);
  });

  it("does not forfeit lower tiers when requesting a higher one", async () => {
    const tier50 = await createTier(50);
    const tier80 = await createTier(80);
    await createTier(90);
    await setPublishedScore(80);

    const first = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
    });
    const duplicate = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
    });

    expect(first).toMatchObject({
      tierId: tier80.id,
      status: "PENDING",
      snapshotTierRequiredScore: 80,
      snapshotScorePercent: 80,
      snapshotEarnedScore: 80,
      snapshotPublishedFullScore: 100,
    });
    expect(duplicate.id).toBe(first.id);
    await expect(
      db.courseRewardClaim.findFirst({
        where: { enrollmentId, tierId: tier50.id },
      })
    ).resolves.toBeNull();
    await expect(
      db.courseRewardClaim.count({ where: { enrollmentId, status: "PENDING" } })
    ).resolves.toBe(1);
  });

  it("rolls back a failed replacement; permits downgrade, upgrade, cancellation and retry", async () => {
    const teacher = { actorUserId: ctx.teacherUserId, env: ENABLED },
      student = { actorUserId: ctx.studentUserId, env: ENABLED };
    const courseOfferingId = ctx.courseOfferingId;
    const mine = () =>
      getStudentCourseRewardMilestoneDashboard({
        courseOfferingId,
        ctx: student,
      });
    const request = () =>
      claimHighestEligibleCourseReward({ enrollmentId, ctx: student });
    const silver = await createTier(65);
    const gold = await createTier(80);
    const item = await setPublishedScore(85);
    const score = (value: number) =>
      db.scoreEntry.update({
        where: {
          scoreItemId_enrollmentId: { scoreItemId: item, enrollmentId },
        },
        data: { value },
      });
    const a = await request();
    await score(70);
    const change = {
      claimId: a.id,
      expectedVersion: a.rowVersion,
      ctx: student,
      outcome: "REPLACED" as const,
      expectedTierId: silver.id,
      expectedTierVersion: 1,
    };
    await expect(
      resolveCourseRewardClaim({ ...change, expectedTierVersion: 2 })
    ).rejects.toBeInstanceOf(Conflict);
    await expect(
      resolveCourseRewardClaim({
        ...change,
        ctx: { ...student, actorUserId: ctx.otherStudentUserId },
      })
    ).rejects.toBeInstanceOf(Forbidden);
    // Rehearsal has a database trigger on the final notice. In CI throw at
    // that same boundary *after* the real writes to exercise Prisma rollback.
    const record = claimEvents.recordRewardEvent;
    const fault = hasMigratedFixtures
      ? undefined
      : vi
          .spyOn(claimEvents, "recordRewardEvent")
          .mockImplementation(async (tx, input) => {
            await record(tx, input);
            if (input.commandId === "qa_force_rollback")
              throw new Error("fixture rollback");
          });
    try {
      await expect(
        resolveCourseRewardClaim({ ...change, commandId: "qa_force_rollback" })
      ).rejects.toThrow(/fixture rollback/);
    } finally {
      fault?.mockRestore();
    }
    expect((await mine()).claims).toMatchObject([
      { id: a.id, status: "PENDING", rowVersion: 1 },
    ]);
    expect(
      await db.courseRewardNotice.count({ where: { claimId: a.id } })
    ).toBe(1);
    const retry = { ...change, commandId: "replace-" + a.id };
    const b = await resolveCourseRewardClaim(retry);
    expect((await resolveCourseRewardClaim(retry)).id).toBe(b.id);
    expect(b).toMatchObject({
      tierId: silver.id,
      replacesClaimId: a.id,
      status: "PENDING",
    });
    await score(95);
    expect(await mine()).toMatchObject({
      replacementTierId: gold.id,
      pendingClaimId: b.id,
    });
    const c = await resolveCourseRewardClaim({
      ...change,
      claimId: b.id,
      expectedTierId: gold.id,
    });
    expect(c.attempt).toBe(2);
    await resolveCourseRewardClaim({
      claimId: c.id,
      outcome: "CANCELLED",
      expectedVersion: c.rowVersion,
      ctx: student,
    });
    const d = await request();
    expect(d.attempt).toBe(3);
    expect(
      await db.courseRewardNotice.count({
        where: {
          claimId: b.id,
          kind: "REPLACE",
          recipientId: teacher.actorUserId,
        },
      })
    ).toBe(1);
    expect((await mine()).claims.map((x) => x.status)).toEqual([
      "PENDING",
      "CANCELLED",
      "REPLACED",
      "REPLACED",
    ]);
  });
  it("protects approval when scores fall, requires an explicit exception and keeps teacher notes private", async () => {
    const teacher = { actorUserId: ctx.teacherUserId, env: ENABLED },
      student = { actorUserId: ctx.studentUserId, env: ENABLED };
    const courseOfferingId = ctx.courseOfferingId;
    await createTier(80);
    const item = await setPublishedScore(85);
    const score = (value: number) =>
      db.scoreEntry.update({
        where: {
          scoreItemId_enrollmentId: { scoreItemId: item, enrollmentId },
        },
        data: { value },
      });
    const a = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: student,
    });
    const args = { claimId: a.id, ctx: teacher, expectedVersion: a.rowVersion };
    const approve = () =>
      resolveCourseRewardClaim({
        ...args,
        outcome: "APPROVED",
        internalNote: "PRIVATE NOTE",
      });
    await score(70);
    await expect(approve()).rejects.toBeInstanceOf(Conflict);
    await score(82);
    const approved = await approve();
    await score(60);
    const decide = (
      outcome: "FULFILLED" | "WITHDRAW" | "EXCEPTION",
      reason?: string
    ) =>
      resolveCourseRewardClaim({
        ...args,
        expectedVersion: approved.rowVersion,
        outcome,
        reason,
      });
    await expect(
      decide("FULFILLED", "should not bypass")
    ).rejects.toBeInstanceOf(Conflict);
    await expect(decide("EXCEPTION", "no")).rejects.toThrow();
    await expect(decide("WITHDRAW", "no")).rejects.toThrow();
    await expect(
      resolveCourseRewardClaim({
        ...args,
        expectedVersion: approved.rowVersion,
        outcome: "CANCELLED",
        ctx: student,
      })
    ).rejects.toBeInstanceOf(Conflict);
    const delivered = await decide("EXCEPTION", "Already delivered");
    expect(delivered.events.map((e) => e.earned)).toEqual([85, 82, 60]);
    expect(delivered.status).toBe("FULFILLED");
    const mine = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: student,
    });
    const owner = await getTeacherCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: teacher,
    });
    expect(owner.recentClaims[0].events[1].internalNote).toBe("PRIVATE NOTE");
    expect(JSON.stringify(mine)).not.toContain("PRIVATE NOTE");
    expect(mine.claims[0].resolutionReason).toBe("Already delivered");
  });
  it("allows only one winner on concurrent cancel vs approval and never delivers twice", async () => {
    const teacher = { actorUserId: ctx.teacherUserId, env: ENABLED },
      student = { actorUserId: ctx.studentUserId, env: ENABLED };
    await createTier(50);
    await setPublishedScore(80);
    const request = () =>
      claimHighestEligibleCourseReward({ enrollmentId, ctx: student });
    const a = await request();
    const args = { claimId: a.id, expectedVersion: a.rowVersion };
    const race = await Promise.allSettled([
      resolveCourseRewardClaim({ ...args, outcome: "APPROVED", ctx: teacher }),
      resolveCourseRewardClaim({ ...args, outcome: "CANCELLED", ctx: student }),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const b = await request();
    const approved =
      b.status === "APPROVED"
        ? b
        : await resolveCourseRewardClaim({
            claimId: b.id,
            expectedVersion: b.rowVersion,
            ctx: teacher,
            outcome: "APPROVED",
          });
    const deliver = (commandId: string) =>
      resolveCourseRewardClaim({
        claimId: approved.id,
        expectedVersion: approved.rowVersion,
        outcome: "FULFILLED",
        ctx: teacher,
        commandId,
      });
    const commands = ["deliver1-" + b.id, "deliver2-" + b.id];
    const results = await Promise.allSettled(commands.map(deliver));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (
        await deliver(
          commands[results.findIndex((r) => r.status === "fulfilled")]
        )
      ).status
    ).toBe("FULFILLED");
    expect(
      await db.courseRewardNotice.count({
        where: { claimId: b.id, kind: "DELIVER" },
      })
    ).toBe(1);
  });
  it("withdrawal reopens the original claim; stale tabs and archived courses cannot act", async () => {
    const ctxT = { actorUserId: ctx.teacherUserId, env: ENABLED },
      student = { actorUserId: ctx.studentUserId, env: ENABLED };
    await createTier(50);
    await setPublishedScore(70);
    const a = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: student,
    });
    const args = { claimId: a.id, expectedVersion: a.rowVersion, ctx: ctxT };
    const approved = await resolveCourseRewardClaim({
      ...args,
      outcome: "APPROVED",
    });
    const withdraw = () =>
      resolveCourseRewardClaim({
        ...args,
        expectedVersion: approved.rowVersion,
        outcome: "WITHDRAW",
        reason: "Incorrect approval",
      });
    const archive = (archivedAt: Date | null) =>
      db.courseOffering.update({
        where: { id: ctx.courseOfferingId },
        data: { archivedAt },
      });
    await archive(new Date());
    await expect(withdraw()).rejects.toBeInstanceOf(Forbidden);
    await archive(null);
    const back = await withdraw();
    expect(back).toMatchObject({
      id: a.id,
      status: "PENDING",
      resolvedAt: null,
    });
    await expect(
      resolveCourseRewardClaim({ ...args, outcome: "APPROVED" })
    ).rejects.toBeInstanceOf(Conflict);
    const denied = await resolveCourseRewardClaim({
      ...args,
      expectedVersion: back.rowVersion,
      outcome: "REJECTED",
      reason: "Try again",
    });
    expect(denied.events.map((e) => e.action)).toEqual([
      "REQUESTED",
      "APPROVED",
      "WITHDRAWN",
      "REJECTED",
    ]);
  });

  it("requires approval, a separate handover and only one open request", async () => {
    await createTier(50);
    const teacher = { actorUserId: ctx.teacherUserId, env: ENABLED },
      student = { actorUserId: ctx.studentUserId, env: ENABLED };
    await setPublishedScore(80);
    const request = () =>
      claimHighestEligibleCourseReward({ enrollmentId, ctx: student });
    const first = await request();
    const args = {
      claimId: first.id,
      ctx: teacher,
      expectedVersion: first.rowVersion,
    };
    await expect(
      resolveCourseRewardClaim({ ...args, outcome: "FULFILLED" })
    ).rejects.toBeInstanceOf(Conflict);
    const approved = await resolveCourseRewardClaim({
      ...args,
      outcome: "APPROVED",
      commandId: "test-approve-" + first.id,
    });
    expect(approved.status).toBe("APPROVED");
    expect((await request()).id).toBe(first.id);
    const mine = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId: ctx.courseOfferingId,
      ctx: student,
    });
    expect(mine).toMatchObject({
      pendingClaimId: first.id,
      claimableTierId: null,
      replacementTierId: null,
    });
    const result = await resolveCourseRewardClaim({
      ...args,
      expectedVersion: approved.rowVersion,
      outcome: "FULFILLED",
    });
    expect(result.status).toBe("FULFILLED");
  });

  it("allows a later higher tier after the lower claim is fulfilled", async () => {
    const tier50 = await createTier(50);
    const tier80 = await createTier(80);
    const scoreItemId = await setPublishedScore(50);

    const lower = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
    });
    expect(lower.tierId).toBe(tier50.id);
    await expect(
      resolveCourseRewardClaim({
        claimId: lower.id,
        expectedVersion: lower.rowVersion,
        outcome: "FULFILLED",
        ctx: { actorUserId: ctx.otherTeacherUserId, env: ENABLED },
      })
    ).rejects.toBeInstanceOf(Forbidden);

    const approved = await resolveCourseRewardClaim({
      claimId: lower.id,
      expectedVersion: lower.rowVersion,
      outcome: "APPROVED",
      ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
    });
    await expect(
      resolveCourseRewardClaim({
        claimId: lower.id,
        expectedVersion: approved.rowVersion,
        outcome: "FULFILLED",
        ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
      })
    ).resolves.toMatchObject({ status: "FULFILLED" });
    await db.scoreEntry.update({
      where: { scoreItemId_enrollmentId: { scoreItemId, enrollmentId } },
      data: { value: 80 },
    });

    await expect(
      claimHighestEligibleCourseReward({
        enrollmentId,
        ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
      })
    ).resolves.toMatchObject({ tierId: tier80.id, status: "PENDING" });
  });

  it("rechecks the original threshold after a change and honors delivered levels even after archive", async () => {
    const courseOfferingId = ctx.courseOfferingId;
    const student = { actorUserId: ctx.studentUserId, env: ENABLED },
      teacher = { actorUserId: ctx.teacherUserId, env: ENABLED };
    const silver = await createTier(65),
      gold = await createTier(80);
    const item = await setPublishedScore(85);
    const score = (value: number) =>
      db.scoreEntry.update({
        where: {
          scoreItemId_enrollmentId: { scoreItemId: item, enrollmentId },
        },
        data: { value },
      });
    const mine = () =>
      getStudentCourseRewardMilestoneDashboard({
        courseOfferingId,
        ctx: student,
      });
    const claim = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: student,
    });
    const give = (expectedVersion = claim.rowVersion) =>
      resolveCourseRewardClaim({
        claimId: claim.id,
        expectedVersion,
        outcome: "FULFILLED",
        ctx: teacher,
      });
    await updateCourseRewardTier({
      tierId: gold.id,
      title: "New gold",
      requiredScore: 90,
      ctx: teacher,
    });
    await score(70);
    expect(await mine()).toMatchObject({
      pendingQualified: false,
      replacementTierId: silver.id,
    });
    await expect(give()).rejects.toBeInstanceOf(Conflict);
    const queue = await getTeacherCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: teacher,
    });
    expect(queue.pendingClaims[0]).toMatchObject({
      qualified: false,
      currentScore: { earnedScore: 70 },
      snapshotEarnedScore: 85,
    });
    await score(80);
    const approved = await resolveCourseRewardClaim({
      claimId: claim.id,
      expectedVersion: claim.rowVersion,
      outcome: "APPROVED",
      ctx: teacher,
    });
    await give(approved.rowVersion);
    await score(95);
    expect((await mine()).claimableTierId).toBeNull();
    await archiveCourseRewardTier({ tierId: gold.id, ctx: teacher });
    const next = await createTier(90);
    expect((await mine()).claimableTierId).toBe(next.id);
    await score(70);
    expect((await mine()).claimableTierId).toBeNull();
  });

  it("keeps the delivered floor beyond 30 displayed rows, even when archived", async () => {
    const courseOfferingId = ctx.courseOfferingId;
    const student = { actorUserId: ctx.studentUserId, env: ENABLED },
      teacher = { actorUserId: ctx.teacherUserId, env: ENABLED };
    const old = await createTier(65);
    await setPublishedScore(85);
    const request = () =>
      claimHighestEligibleCourseReward({ enrollmentId, ctx: student });
    const [a, b] = await Promise.all([request(), request()]);
    expect(a.id).toBe(b.id);
    const approved = await resolveCourseRewardClaim({
      claimId: a.id,
      expectedVersion: a.rowVersion,
      outcome: "APPROVED",
      ctx: teacher,
    });
    await resolveCourseRewardClaim({
      claimId: a.id,
      expectedVersion: approved.rowVersion,
      outcome: "FULFILLED",
      ctx: teacher,
    });
    await archiveCourseRewardTier({ tierId: old.id, ctx: teacher });
    await createTier(50);
    const high = await createTier(90);
    await db.courseRewardClaim.createMany({
      data: Array.from({ length: 31 }, (_, index) => ({
        tierId: high.id,
        enrollmentId,
        basis: "POINTS_V2",
        attempt: index + 1,
        status: "REJECTED" as const,
        snapshotTierTitle: "High",
        snapshotTierRequiredScore: 90,
        snapshotTierVersion: 1,
        snapshotEarnedScore: 95,
        snapshotPublishedFullScore: 100,
        snapshotScorePercent: 95,
        requestedAt: new Date(),
        resolvedAt: new Date(),
        resolvedByUserId: ctx.teacherUserId,
        resolutionReason: "Retry later",
      })),
    });
    const result = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId,
      ctx: student,
    });
    expect(result.claims).toHaveLength(30);
    expect(result.claims.some((c) => c.id === a.id)).toBe(false);
    expect(result).toMatchObject({
      claimableTierId: null,
      nextTierId: high.id,
      missingPoints: 5,
    });
    await expect(request()).rejects.toBeInstanceOf(Conflict);
  });

  it("keeps an old 80% request valid at 48/60, never guesses a points equivalent", async () => {
    const courseOfferingId = ctx.courseOfferingId;
    const student = { actorUserId: ctx.studentUserId, env: ENABLED },
      teacher = { actorUserId: ctx.teacherUserId, env: ENABLED };
    const tier = await legacyTier(courseOfferingId);
    const mine = () =>
      getStudentCourseRewardMilestoneDashboard({
        courseOfferingId,
        ctx: student,
      });
    await setPublishedScore(48, 60);
    await createTier(40);
    expect((await mine()).blocked).toBe("legacy_tiers");
    const claim = await legacyRequest(tier.id, enrollmentId);
    const conversion = {
      tierId: tier.id,
      title: "Gold",
      requiredScore: 50,
      ctx: teacher,
    };
    await expect(updateCourseRewardTier(conversion)).rejects.toBeInstanceOf(
      Conflict
    );
    await updateCourseRewardTier({
      ...conversion,
      confirmPointConversion: true,
    });
    expect(await mine()).toMatchObject({
      pendingQualified: true,
      claimableTierId: null,
      score: { earnedScore: 48, percent: 80 },
    });
    const approved = await resolveCourseRewardClaim({
      claimId: claim.id,
      expectedVersion: claim.rowVersion,
      outcome: "APPROVED",
      ctx: teacher,
    });
    await resolveCourseRewardClaim({
      claimId: claim.id,
      expectedVersion: approved.rowVersion,
      outcome: "FULFILLED",
      ctx: teacher,
    });
    expect(await mine()).toMatchObject({
      blocked: "legacy_review",
      claimableTierId: null,
    });
  });

  it("isolates enrollments, treats blanks as zero and pauses on an oversized plan", async () => {
    const courseOfferingId = ctx.courseOfferingId,
      student = { actorUserId: ctx.studentUserId, env: ENABLED };
    const mine = () =>
      getStudentCourseRewardMilestoneDashboard({
        courseOfferingId,
        ctx: student,
      });
    await createTier(50);
    expect((await mine()).blocked).toBe("unpublished");
    await setPublishedScore(9, 10);
    const blank = await db.scoreItem.create({
      data: {
        courseOfferingId,
        name: "Blank",
        fullScore: 10,
        publishedAt: new Date(),
      },
    });
    const other = await enrollStudent(courseOfferingId, ctx.otherStudentUserId);
    await db.scoreEntry.create({
      data: {
        enrollmentId: other.id,
        scoreItemId: blank.id,
        value: 10,
        markedById: ctx.teacherUserId,
      },
    });
    expect(await mine()).toMatchObject({
      score: { earnedScore: 9, publishedFullScore: 20 },
      missingPoints: 41,
      claimableTierId: null,
    });
    await expect(
      claimHighestEligibleCourseReward({ enrollmentId: other.id, ctx: student })
    ).rejects.toBeInstanceOf(Forbidden);
    await db.scoreItem.create({
      data: { courseOfferingId, name: "Legacy draft", fullScore: 81 },
    });
    expect((await mine()).blocked).toBe("over_budget");
    await expect(
      claimHighestEligibleCourseReward({ enrollmentId, ctx: student })
    ).rejects.toBeInstanceOf(Conflict);
  });

  it("requires a rejection reason and freezes mutations after removal", async () => {
    await createTier(50);
    await setPublishedScore(70);
    const claim = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
    });

    await expect(
      resolveCourseRewardClaim({
        claimId: claim.id,
        expectedVersion: claim.rowVersion,
        outcome: "REJECTED",
        reason: "no",
        ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
      })
    ).rejects.toMatchObject({ code: "resolution_reason_too_short" });

    await db.enrollment.update({
      where: { id: enrollmentId },
      data: { removedAt: new Date(), removedById: ctx.teacherUserId },
    });
    await expect(
      resolveCourseRewardClaim({
        claimId: claim.id,
        expectedVersion: claim.rowVersion,
        outcome: "REJECTED",
        reason: "Score was corrected after publication",
        ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
      })
    ).rejects.toBeInstanceOf(Forbidden);
  });

  it("projects self/owner dashboards and preserves tier revisions across update/archive", async () => {
    const tier = await createTier(50, "Starter reward");
    await updateCourseRewardTier({
      tierId: tier.id,
      title: "Progress reward",
      description: "Published score milestone",
      fulfillmentInstructions: "Show the pending request to the Teacher",
      requiredScore: 60,
      ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
    });
    await setPublishedScore(70);

    const studentDashboard = await getStudentCourseRewardMilestoneDashboard({
      courseOfferingId: ctx.courseOfferingId,
      ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
    });
    expect(studentDashboard).toMatchObject({
      enrollmentId,
      score: {
        percent: 70,
        earnedScore: 70,
        publishedFullScore: 100,
      },
      claimableTierId: tier.id,
    });
    expect(studentDashboard.tiers).toHaveLength(1);

    const claim = await claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
    });
    const teacherDashboard = await getTeacherCourseRewardMilestoneDashboard({
      courseOfferingId: ctx.courseOfferingId,
      ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
    });
    expect(teacherDashboard.pendingClaims).toEqual([
      expect.objectContaining({
        id: claim.id,
        snapshotTierTitle: "Progress reward",
        student: expect.objectContaining({
          userId: ctx.studentUserId,
          firstName: "Alice",
        }),
      }),
    ]);

    await archiveCourseRewardTier({
      tierId: tier.id,
      ctx: { actorUserId: ctx.teacherUserId, env: ENABLED },
    });
    await expect(
      db.courseRewardTierRevision.count({ where: { tierId: tier.id } })
    ).resolves.toBe(3);
    await expect(
      getStudentCourseRewardMilestoneDashboard({
        courseOfferingId: ctx.courseOfferingId,
        ctx: { actorUserId: ctx.studentUserId, env: ENABLED },
      })
    ).resolves.toMatchObject({ tiers: [], claimableTierId: null });
  });
});
