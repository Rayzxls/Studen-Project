import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db/client";
import { createAnnouncement, updateAnnouncement } from "@/lib/announcement";
import { createMaterial, updateMaterial } from "@/lib/material";
import {
  createAssignment,
  updateAssignment,
  cancelAssignment,
  deleteAssignment,
} from "@/lib/assignment/assignment";
import { submitVersion } from "@/lib/assignment/submission";
import { getTeacherPublishingSchedule } from "@/lib/publishing/teacher-schedule";
import {
  withdrawSchedule,
  reschedulePublishAt,
  publishScheduledNow,
} from "@/lib/publishing/reschedule";
import { notifyPublishedNow } from "@/lib/publishing/sweep";
import { studentAssignment, publishedWhere } from "@/lib/publishing/visibility";
import {
  enrollStudent,
  setupTestCourse,
  type TestCourseContext,
} from "./_fixtures";

let ctx: TestCourseContext;
beforeEach(async () => {
  ctx = await setupTestCourse();
  await enrollStudent(ctx.courseOfferingId, ctx.studentUserId);
});
afterEach(async () => {
  await ctx?.cleanup();
});

function teacher() {
  return { actorUserId: ctx.teacherUserId };
}
function work(publishAt: Date | null = null) {
  return createAssignment(
    {
      courseOfferingId: ctx.courseOfferingId,
      title: "History",
      description: "Keep original",
      allowText: true,
      allowLink: false,
      allowFile: false,
      isScored: false,
      publishAt,
    },
    teacher()
  );
}
function submit(assignmentId: string) {
  return submitVersion(
    {
      assignmentId,
      submissionId: "",
      textContent: "First",
      fileAttachmentIds: [],
      links: [],
    },
    { actorUserId: ctx.studentUserId }
  );
}

describe("Content lifecycle", () => {
  it("withdraws all three kinds without leaking or notifying, then schedules or publishes explicitly", async () => {
    const publishAt = new Date(Date.now() + 3600000);
    const data = {
      title: "QA",
      body: "Body",
      courseOfferingId: ctx.courseOfferingId,
      publishAt,
      linkUrls: [],
      fileAttachmentIds: [],
    };
    const ann = await createAnnouncement(data, teacher());
    const mat = await createMaterial(data, teacher());
    const job = await work(publishAt);
    for (const [kind, id] of [
      ["ANNOUNCEMENT", ann.id],
      ["MATERIAL", mat.id],
      ["ASSIGNMENT", job.id],
    ] as const) {
      await expect(
        withdrawSchedule(kind, id, { actorUserId: ctx.otherTeacherUserId })
      ).rejects.toMatchObject({ code: "not_course_owner" });
      await withdrawSchedule(kind, id, teacher());
      await expect(withdrawSchedule(kind, id, teacher())).rejects.toThrow();
      expect(
        await notifyPublishedNow(kind, id, new Date(publishAt.getTime() + 1000))
      ).toBe(false);
    }
    const queue = await getTeacherPublishingSchedule(ctx.courseOfferingId);
    expect(queue.drafts).toHaveLength(3);
    expect(queue.upcoming).toHaveLength(0);
    expect(queue.recent).toHaveLength(0);
    const AND = publishedWhere("STUDENT", new Date(publishAt.getTime() + 1000));
    expect(await db.announcement.count({ where: { id: ann.id, AND } })).toBe(0);
    expect(await db.material.count({ where: { id: mat.id, AND } })).toBe(0);
    expect(
      await db.assignment.count({
        where: { id: job.id, ...studentAssignment() },
      })
    ).toBe(0);
    await expect(submit(job.id)).rejects.toThrow();
    await updateAnnouncement(
      ann.id,
      { title: data.title, body: "Edited announcement" },
      teacher()
    );
    const edit = await db.auditLog.findFirstOrThrow({
      where: { targetId: ann.id, action: "CONTENT_EDITED" },
    });
    expect(edit.after).toMatchObject({
      fields: ["body"],
      editedAt: expect.any(String),
    });
    expect(JSON.stringify(edit.after)).not.toContain("Edited announcement");
    await updateMaterial(mat.id, { title: "Edited material" }, teacher());
    await updateAssignment(job.id, { title: "Edited assignment" }, teacher());
    expect(
      await db.auditLog.count({
        where: { actorId: ctx.teacherUserId, action: "CONTENT_EDITED" },
      })
    ).toBe(3);
    await reschedulePublishAt("ANNOUNCEMENT", ann.id, publishAt, teacher());
    await expect(
      withdrawSchedule("ANNOUNCEMENT", ann.id, {
        ...teacher(),
        expectedTime: "stale",
      })
    ).rejects.toMatchObject({ code: "stale_schedule" });
    await publishScheduledNow("ASSIGNMENT", job.id, teacher());
    await expect(
      publishScheduledNow("ASSIGNMENT", job.id, teacher())
    ).rejects.toThrow();
    expect(
      await db.notification.count({
        where: { recipientId: ctx.studentUserId, sourceEntityId: job.id },
      })
    ).toBe(1);
    expect(
      (await getTeacherPublishingSchedule(ctx.courseOfferingId)).upcoming
    ).toHaveLength(1);
    expect((await submit(job.id)).versionNumber).toBe(1);
  });
  it.each(["cancel", "delete"])(
    "keeps submissions and audit on %s but blocks further submissions",
    async (intent) => {
      const a = await work();
      const original = await submit(a.id);
      const retire = intent === "cancel" ? cancelAssignment : deleteAssignment;
      await expect(
        retire(a.id, { actorUserId: ctx.studentUserId })
      ).rejects.toMatchObject({ code: "not_course_owner" });
      await retire(a.id, teacher());
      await expect(submit(a.id)).rejects.toThrow();
      await expect(
        updateAssignment(a.id, { title: "stale" }, teacher())
      ).rejects.toThrow();
      expect(
        await db.assignment.count({
          where: { id: a.id, ...studentAssignment() },
        })
      ).toBe(0);
      expect(
        await db.submissionVersion.findUnique({ where: { id: original.id } })
      ).toMatchObject({ textContent: "First" });
      expect(
        await db.auditLog.findFirst({
          where: {
            targetId: a.id,
            actorId: ctx.teacherUserId,
            action:
              intent === "cancel"
                ? "ASSIGNMENT_CANCELLED"
                : "ASSIGNMENT_DELETED",
          },
        })
      ).toMatchObject({
        targetLabel: a.title,
        before: { title: a.title },
        after: {
          [intent === "cancel" ? "cancelledAt" : "deletedAt"]:
            expect.any(String),
        },
      });
    }
  );
});
