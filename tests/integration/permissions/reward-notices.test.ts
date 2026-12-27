// @vitest-environment node
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { describeReward } from "./_reward-fixtures";
import { db } from "@/lib/db/client";
import { setupTestCourse, enrollStudent } from "./_fixtures";
import {
  claimHighestEligibleCourseReward,
  createCourseRewardTier,
} from "@/lib/reward/course-milestones";
import { deliverRewardNotices } from "@/lib/reward/notice-delivery";
import {
  listNotificationsForRecipient,
  countUnreadNotifications,
} from "@/lib/notification/queries";

const session = vi.hoisted(() => vi.fn());
const callbacks = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock("@/lib/auth", () => ({ auth: session }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (callback: () => Promise<void>) => callbacks.push(callback),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
async function fixture() {
  const context = await setupTestCourse("RewardPeer");
  const {
    courseOfferingId: id,
    teacherUserId: teacher,
    studentUserId: student,
  } = context;
  const { id: enrollmentId } = await enrollStudent(id, student);
  const tier = (requiredScore: number) =>
    createCourseRewardTier({
      courseOfferingId: id,
      title: "Private title " + requiredScore,
      requiredScore,
      ctx: { actorUserId: teacher },
    });
  await tier(60);
  const item = await db.scoreItem.create({
    data: {
      courseOfferingId: id,
      name: "test",
      publishedAt: new Date(),
      fullScore: 100,
      entries: { create: { value: 70, enrollmentId, markedById: teacher } },
    },
  });
  const request = () =>
    claimHighestEligibleCourseReward({
      enrollmentId,
      ctx: { actorUserId: student },
    });
  const push = vi.fn(async () => ({
    sent: 1,
    removed: 0,
    failed: 0,
    configured: true,
  }));
  const drain = () => deliverRewardNotices(db, push, id);
  return {
    id,
    context,
    teacher,
    student,
    tier,
    item,
    enrollmentId,
    request,
    push,
    drain,
  };
}
const bell = async (recipientId: string) =>
  (await listNotificationsForRecipient({ recipientId })).items.filter(
    (i) => i.kind === "COURSE_REWARD"
  );
describeReward("course reward notifications on disposable PostgreSQL", () => {
  beforeEach(() => {
    vi.stubEnv("COURSE_REWARD_MILESTONES_ENABLED", "1");
    vi.stubEnv("COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED", "1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it("delivers only one bell to the owner even without push permission and on concurrent drains", async () => {
    const { context, request, teacher, student, drain, push, id } =
      await fixture();
    const claim = await request();
    await request();
    await Promise.all([drain(), drain()]);
    await drain();
    expect(await bell(teacher)).toMatchObject([
      {
        courseOfferingId: id,
        sourceEntityId: claim.id,
        payloadJson: { rewardEvent: "REQUEST" },
      },
    ]);
    expect(await countUnreadNotifications(teacher)).toBe(1);
    for (const user of [
      context.otherTeacherUserId,
      student,
      context.otherStudentUserId,
    ])
      expect(await bell(user)).toEqual([]);
    expect(push).not.toHaveBeenCalled();
  });

  async function subscribe(userId: string) {
    await db.webPushSubscription.create({
      data: {
        userId,
        endpoint: "https://push.invalid/" + userId,
        p256dh: "fixture",
        auth: "fixture",
      },
    });
  }
  it("sends only to opted-in devices after the bell commits, and retries transient failure without a duplicate", async () => {
    const { request, teacher, student, drain, push } = await fixture();
    await subscribe(teacher);
    await subscribe(student);
    const claim = await request();
    push.mockImplementationOnce(async () => ({
      sent: 0,
      removed: 0,
      failed: 1,
      configured: true,
    }));
    await Promise.all([drain(), drain()]);
    expect(push).toHaveBeenCalledTimes(1);
    const [notice] = await bell(teacher);
    expect(push).toHaveBeenCalledWith([teacher], {
      title: "Beagle Classroom",
      body: "มีการอัปเดตคำขอรับรางวัล",
      url: "/teacher/courses/" + notice.courseOfferingId + "/rewards",
      tag: "reward-" + notice.id,
    });
    await drain();
    expect(push).toHaveBeenCalledTimes(1);
    await db.courseRewardNotice.updateMany({
      where: { claimId: claim.id },
      data: { nextAttemptAt: new Date(0) },
    });
    await drain();
    await drain();
    expect(push).toHaveBeenCalledTimes(2);
    expect(await bell(teacher)).toEqual([notice]);
  });

  it("checks eligibility on actual published gradebook edits independently of grade publication; no duplicates for unchanged rights", async () => {
    vi.stubEnv("GRADE_PUBLICATION_ENABLED", "false");
    const { upsertScoreEntry } = await import("@/lib/scoring/score-entry");
    const { request, student, teacher, drain, item, enrollmentId, tier } =
      await fixture();
    await tier(80);
    await request();
    const edit = (value: number) =>
      upsertScoreEntry({
        scoreItemId: item.id,
        actorUserId: teacher,
        value,
        enrollmentId,
        reason: "correct entered score",
      });
    await edit(71);
    await drain();
    expect(await bell(student)).toHaveLength(0);
    await edit(80);
    await edit(81);
    await drain();
    expect(await bell(student)).toMatchObject([
      { payloadJson: { rewardEvent: "ELIGIBILITY" } },
    ]);
    await edit(59);
    await edit(58);
    await drain();
    expect(await bell(student)).toHaveLength(2);
    expect(await bell(teacher)).toMatchObject([
      { payloadJson: { rewardEvent: "REVIEW" } },
      { payloadJson: { rewardEvent: "REQUEST" } },
    ]);
    await edit(70);
    await edit(55);
    await drain();
    expect(await bell(student)).toHaveLength(4);
    expect(await bell(teacher)).toHaveLength(3);
  });

  it("handles tier changes and withdrawal without duplicating status notifications or exposing teacher notes", async () => {
    const {
      resolveCourseRewardClaim,
      archiveCourseRewardTier,
      updateCourseRewardTier,
    } = await import("@/lib/reward/course-milestones");
    const { request, tier, teacher, student, drain, push, id } =
      await fixture();
    await subscribe(student);
    const a = await request();
    const high = await tier(70);
    await drain();
    expect(await bell(student)).toMatchObject([
      { payloadJson: { rewardEvent: "ELIGIBILITY" } },
    ]);
    const ctx = { actorUserId: teacher };
    await updateCourseRewardTier({
      tierId: high.id,
      ctx,
      requiredScore: 70,
      title: "secret prize",
    });
    const decide = (v: number, outcome: "APPROVED" | "WITHDRAW" | "REJECTED") =>
      resolveCourseRewardClaim({
        claimId: a.id,
        expectedVersion: v,
        ctx,
        outcome,
        reason: "Private reason",
        internalNote: "Do not share",
      });
    await decide(1, "APPROVED");
    await updateCourseRewardTier({
      tierId: high.id,
      ctx,
      requiredScore: 70,
      title: "another name",
    });
    await decide(2, "WITHDRAW");
    await archiveCourseRewardTier({ tierId: high.id, ctx });
    await decide(3, "REJECTED");
    await drain();
    const events = await bell(student);
    expect(
      events
        .map((e) => (e.payloadJson as { rewardEvent: string }).rewardEvent)
        .sort()
    ).toEqual(["APPROVE", "ELIGIBILITY", "ELIGIBILITY", "REJECT", "WITHDRAW"]);
    expect(push).toHaveBeenCalledTimes(5);
    for (const call of push.mock.calls)
      expect(call).toEqual([
        [student],
        expect.objectContaining({
          url: "/student/courses/" + id + "/rewards",
        }),
      ]);
    expect(JSON.stringify([events, push.mock.calls])).not.toMatch(
      /secret prize|Private reason|Do not share/
    );
  });

  it("schedules a new request from the student form after success only and replays safely", async () => {
    const { claimCourseRewardAction } =
      await import("@/app/student/courses/[id]/rewards/actions");
    const { id, student, teacher, enrollmentId } = await fixture();
    const tier = await db.courseRewardTier.findFirstOrThrow({
      where: { courseOfferingId: id },
    });
    session.mockResolvedValue({
      user: { id: student, role: "STUDENT", sessionVersion: 0 },
    });
    const form = new FormData();
    for (const [k, v] of Object.entries({
      courseId: id,
      enrollmentId,
      version: "2",
      tierId: tier.id,
      commandId: "claim-" + enrollmentId,
    }))
      form.set(k, v);
    expect(await claimCourseRewardAction({}, form)).toHaveProperty("error");
    expect(callbacks).toHaveLength(0);
    form.set("version", "1");
    expect(await claimCourseRewardAction({}, form)).toEqual({ ok: true });
    expect(callbacks).toHaveLength(1);
    expect(await bell(teacher)).toHaveLength(0);
    const callback = callbacks.pop()!;
    await callback();
    await callback();
    expect(await bell(teacher)).toHaveLength(1);
  });

  it("dispatches replacement once, cancellation to teacher, then approval and actual delivery to student", async () => {
    const { resolveCourseRewardClaim } =
      await import("@/lib/reward/course-milestones");
    const { teacher, student, request, tier, drain, push } = await fixture();
    await subscribe(teacher);
    await subscribe(student);
    const a = await request();
    const gold = await tier(70);
    const change = {
      claimId: a.id,
      expectedVersion: a.rowVersion,
      ctx: { actorUserId: student },
      outcome: "REPLACED" as const,
      expectedTierId: gold.id,
      expectedTierVersion: gold.version,
      commandId: "replace-" + a.id,
    };
    const b = await resolveCourseRewardClaim(change);
    await resolveCourseRewardClaim(change);
    await resolveCourseRewardClaim({
      claimId: b.id,
      expectedVersion: b.rowVersion,
      ctx: change.ctx,
      outcome: "CANCELLED",
    });
    const c = await request();
    const ctx = { actorUserId: teacher };
    const approved = await resolveCourseRewardClaim({
      claimId: c.id,
      expectedVersion: c.rowVersion,
      ctx,
      outcome: "APPROVED",
    });
    await resolveCourseRewardClaim({
      claimId: c.id,
      expectedVersion: approved.rowVersion,
      ctx,
      outcome: "FULFILLED",
    });
    await drain();
    await drain();
    const events = async (user: string) =>
      (await bell(user))
        .map((x) => (x.payloadJson as { rewardEvent: string }).rewardEvent)
        .sort();
    expect(await events(teacher)).toEqual([
      "CANCEL",
      "REPLACE",
      "REQUEST",
      "REQUEST",
    ]);
    expect(await events(student)).toEqual([
      "APPROVE",
      "DELIVER",
      "ELIGIBILITY",
    ]);
    expect(push).toHaveBeenCalledTimes(7);
  });

  it.each(["removed", "archived", "inactive", "transferred"] as const)(
    "rechecks permissions at delivery: %s",
    async (mode) => {
      const { drain, request, id, teacher, context, enrollmentId, push } =
        await fixture();
      await subscribe(teacher);
      await request();
      if (mode === "removed")
        await db.enrollment.update({
          where: { id: enrollmentId },
          data: { removedAt: new Date(), removedById: teacher },
        });
      if (mode === "archived")
        await db.courseOffering.update({
          where: { id },
          data: { archivedAt: new Date() },
        });
      if (mode === "inactive")
        await db.user.update({
          where: { id: teacher },
          data: { isActive: false },
        });
      if (mode === "transferred")
        await db.courseOffering.update({
          where: { id },
          data: { teacherId: context.otherTeacherUserId },
        });
      await drain();
      expect(push).not.toHaveBeenCalled();
      expect(await bell(teacher)).toEqual([]);
      expect(await bell(context.otherTeacherUserId)).toEqual([]);
    }
  );
  it("does not push after opting out between retries; the bell is still readable", async () => {
    const { teacher, drain, push, request } = await fixture();
    await subscribe(teacher);
    const claim = await request();
    push.mockRejectedValueOnce(new Error("external service unavailable"));
    await drain();
    const [first] = await bell(teacher);
    await db.webPushSubscription.delete({
      where: { endpoint: "https://push.invalid/" + teacher },
    });
    await db.courseRewardNotice.updateMany({
      where: { claimId: claim.id },
      data: { nextAttemptAt: new Date(0) },
    });
    await drain();
    expect(await bell(teacher)).toEqual([first]);
    expect(push).toHaveBeenCalledTimes(1);
  });
  it("recovers a stalled dispatch lease without recreating the bell; caps attempts", async () => {
    const { teacher, request, drain, push } = await fixture();
    await subscribe(teacher);
    const claim = await request();
    push.mockRejectedValue(new Error("unavailable"));
    await drain();
    const [first] = await bell(teacher);
    await db.courseRewardNotice.updateMany({
      where: { claimId: claim.id },
      data: { pushState: "SENDING" },
    });
    for (let i = 0; i < 5; i++) {
      await db.courseRewardNotice.updateMany({
        where: { claimId: claim.id },
        data: { nextAttemptAt: new Date(0) },
      });
      await drain();
    }
    expect(await bell(teacher)).toEqual([first]);
    expect(push).toHaveBeenCalledTimes(4);
  });
  it("keeps queued work gated and does not replay a partial push success", async () => {
    const { request, teacher, drain, push } = await fixture();
    await subscribe(teacher);
    const claim = await request();
    vi.stubEnv("COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED", "0");
    await drain();
    expect(await bell(teacher)).toEqual([]);
    vi.stubEnv("COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED", "1");
    push.mockResolvedValueOnce({
      sent: 1,
      removed: 0,
      failed: 1,
      configured: true,
    });
    await drain();
    await db.courseRewardNotice.updateMany({
      where: { claimId: claim.id },
      data: { nextAttemptAt: new Date(0) },
    });
    await drain();
    expect(push).toHaveBeenCalledTimes(1);
    expect(await bell(teacher)).toHaveLength(1);
  });
});
