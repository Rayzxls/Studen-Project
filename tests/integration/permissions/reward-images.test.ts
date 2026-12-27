// @vitest-environment node
import { afterEach, beforeEach, expect, vi } from "vitest";
import { itReward } from "./_reward-fixtures";
import sharp from "sharp";
import { Readable } from "node:stream";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import {
  setupTestCourse,
  enrollStudent,
  type TestCourseContext,
} from "./_fixtures";
import { db } from "@/lib/db/client";
import { assertRewardRead, assertRewardUpload } from "@/lib/reward/images";
import {
  createCourseRewardTier,
  updateCourseRewardTier,
  claimHighestEligibleCourseReward,
} from "@/lib/reward/course-milestones";
import { Forbidden, ValidationError } from "@/lib/errors";
import { presignUpload } from "@/lib/storage/presign";
import { commitUpload } from "@/lib/storage/commit";
import { signDownloadUrl } from "@/lib/storage/sign";
import { __resetR2ClientForTesting } from "@/lib/storage/r2-client";
import { GET } from "@/app/api/storage/files/[fileId]/route";
import {
  createCourseRewardTierAction,
  updateCourseRewardTierAction,
} from "@/app/teacher/courses/[id]/rewards/actions";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { POST as presign } from "@/app/api/storage/presign/route";
import { POST as commitFile } from "@/app/api/storage/commit/route";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

let ctx: TestCourseContext;
beforeEach(async () => {
  ctx = await setupTestCourse("RewardPeer");
  vi.stubEnv("COURSE_REWARD_MILESTONES_ENABLED", "1");
  vi.stubEnv("COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED", "1");
  for (const k of [
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
  ])
    vi.stubEnv(k, "fixture");
  __resetR2ClientForTesting();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetR2ClientForTesting();
});

itReward(
  "uploads a private image at creation; only the claimant and teacher retain its history",
  async () => {
    const courseOfferingId = ctx.courseOfferingId,
      draftId = courseOfferingId + "_d_" + "a".repeat(24);
    const teacher = { id: ctx.teacherUserId, role: "TEACHER" as const },
      student = { id: ctx.studentUserId, role: "STUDENT" as const };
    const other = { ...student, id: ctx.otherStudentUserId };
    const enrollment = await enrollStudent(courseOfferingId, student.id);
    await enrollStudent(courseOfferingId, other.id);
    await assertRewardUpload(draftId, teacher);
    await expect(assertRewardUpload(draftId, student)).rejects.toBeInstanceOf(
      Forbidden
    );
    await expect(
      assertRewardUpload(draftId, { ...teacher, id: ctx.otherTeacherUserId })
    ).rejects.toBeInstanceOf(Forbidden);
    const ctxTeacher = { actorUserId: teacher.id };
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    const store = new Map<string, Buffer>();
    vi.spyOn(S3Client.prototype, "send").mockImplementation(
      async (command: unknown) => {
        if (command instanceof GetObjectCommand)
          return { Body: Readable.from([store.get(command.input.Key!)!]) };
        if (command instanceof PutObjectCommand)
          store.set(
            command.input.Key!,
            Buffer.from(command.input.Body as Uint8Array)
          );
        else if (command instanceof DeleteObjectCommand)
          store.delete(command.input.Key!);
        else throw Error("unexpected operation");
        return {};
      }
    );
    const nowMs = Date.now(),
      secret = "fixture-only";
    vi.stubEnv("AUTH_SECRET", secret);
    const as = (user: typeof student | typeof teacher) =>
      auth.mockResolvedValue({ user: { ...user, sessionVersion: 0 } });
    const post = (data: object) =>
      new Request("https://qa.invalid/storage", {
        method: "POST",
        body: JSON.stringify(data),
      });
    const body = {
      ownerType: "COURSE_REWARD_TIER" as const,
      ownerId: draftId,
      declaredMime: "image/png",
      declaredSize: png.length,
      originalFilename: "test.png",
    };
    as(student);
    expect((await presign(post(body))).status).toBe(403);
    as(teacher);
    const pre = await presign(post(body));
    expect(pre.status).toBe(200);
    const { commitToken, stagingKey } = await pre.json();
    store.set(stagingKey, png);
    as(student);
    expect(
      (await commitFile(post({ commitToken, originalFilename: "test.png" })))
        .status
    ).toBe(403);
    as(teacher);
    const saved = await commitFile(
      post({ commitToken, originalFilename: "test.png" })
    );
    expect(saved.status).toBe(200);
    const { fileId } = await saved.json();
    const open = () =>
      GET(new Request("https://qa.invalid/files/" + fileId), {
        params: Promise.resolve({ fileId }),
      });
    expect((await open()).status).toBe(403);
    const upload = await presignUpload(
      {
        ownerType: "COURSE_REWARD_TIER",
        ownerId: draftId,
        declaredMime: "image/png",
        declaredSize: png.length,
        originalFilename: "test.png",
      },
      { ...ctxTeacher, canUpload: async () => true, secret, nowMs }
    );
    const commit = {
      ...ctxTeacher,
      originalFilename: "test.png",
      secret,
      nowMs,
    };
    store.set(upload.stagingKey, Buffer.alloc(png.length));
    await expect(commitUpload(upload, commit)).rejects.toBeInstanceOf(
      ValidationError
    );
    expect(store.size).toBe(1);
    expect(store.has(upload.stagingKey)).toBe(false);
    const [key] = store.keys();
    expect(
      key.startsWith("permanent/COURSE_REWARD_TIER/" + draftId + "/")
    ).toBe(true);
    const signed = new URL(
      await signDownloadUrl({ permanentKey: key, contentDisposition: "inline" })
    );
    expect(signed.searchParams.get("X-Amz-Expires")).toBe("300");
    await expect(
      assertRewardRead(draftId, fileId, other)
    ).rejects.toBeInstanceOf(Forbidden);
    const form = new FormData();
    form.set("courseId", courseOfferingId);
    form.set("draftId", draftId);
    form.set("imageId", fileId);
    form.set("requiredScore", "50");
    form.set("title", "Silver");
    expect(await createCourseRewardTierAction({}, form)).toEqual({ ok: true });
    const tier = await db.courseRewardTier.findUniqueOrThrow({
      where: { id: draftId },
    });
    expect(tier.imageId).toBe(fileId);
    await assertRewardRead(tier.id, fileId, other);
    await assertRewardUpload(tier.id, teacher);
    await db.scoreItem.create({
      data: {
        courseOfferingId,
        name: "item",
        fullScore: 100,
        publishedAt: new Date(),
        entries: {
          create: {
            value: 60,
            enrollmentId: enrollment.id,
            markedById: teacher.id,
          },
        },
      },
    });
    await claimHighestEligibleCourseReward({
      enrollmentId: enrollment.id,
      ctx: { actorUserId: student.id },
    });
    const second = await createCourseRewardTier({
      courseOfferingId,
      title: "Gold",
      requiredScore: 80,
      ctx: ctxTeacher,
    });
    await expect(
      updateCourseRewardTier({
        tierId: second.id,
        imageId: fileId,
        title: "Gold",
        requiredScore: 80,
        ctx: ctxTeacher,
      })
    ).rejects.toBeInstanceOf(ValidationError);
    form.set("tierId", tier.id);
    form.set("version", "1");
    form.set("imageId", "");
    expect(await updateCourseRewardTierAction({}, form)).toEqual({ ok: true });
    await assertRewardRead(tier.id, fileId, student);
    await assertRewardRead(tier.id, fileId, teacher);
    as(student);
    const response = await open();
    expect(response.status).toBe(307);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(
      new URL(response.headers.get("location")!).searchParams.get(
        "X-Amz-Expires"
      )
    ).toBe("300");
    as(other);
    expect((await open()).status).toBe(403);
    await expect(
      assertRewardRead(tier.id, fileId, other)
    ).rejects.toBeInstanceOf(Forbidden);
    await db.enrollment.update({
      where: { id: enrollment.id },
      data: { removedAt: new Date() },
    });
    await expect(
      assertRewardRead(tier.id, fileId, student)
    ).rejects.toBeInstanceOf(Forbidden);
    await db.courseOffering.update({
      where: { id: courseOfferingId },
      data: { archivedAt: new Date() },
    });
    await expect(assertRewardUpload(tier.id, teacher)).rejects.toBeInstanceOf(
      Forbidden
    );
  }
);
