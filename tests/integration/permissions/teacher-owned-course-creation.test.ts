import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db/client";
import {
  createCourseOffering,
  updateCourseOffering,
} from "@/lib/course/create-course";
import { getCourseOfferingForStudent } from "@/lib/course/queries";
import { archiveCourseOffering } from "@/lib/course/archive";
import { setupTestCourse, type TestCourseContext } from "./_fixtures";

describe("teacher-owned CourseOffering creation", () => {
  let ctx: TestCourseContext;
  const createdCourseIds: string[] = [];

  beforeEach(async () => {
    ctx = await setupTestCourse();
  });

  afterEach(async () => {
    if (!ctx) return;

    if (createdCourseIds.length > 0) {
      await db.auditLog.deleteMany({
        where: { targetId: { in: createdCourseIds } },
      });
      await db.courseOffering.deleteMany({
        where: { id: { in: createdCourseIds } },
      });
      createdCourseIds.length = 0;
    }

    await ctx.cleanup();
  });

  it("creates standalone courses without hidden Class or Term dependencies", async () => {
    const nameOnly = await createCourseOffering({
      teacherUserId: ctx.teacherUserId,
      name: `Independent Course ${ctx.prefix}`,
    });
    createdCourseIds.push(nameOnly.id);

    const withMetadata = await createCourseOffering({
      teacherUserId: ctx.teacherUserId,
      name: `Teacher Metadata ${ctx.prefix}`,
      subjectCode: "ENG-201",
      description: "  สนทนาภาษาอังกฤษ  ",
      learnerGroupLabel: "Conversation Group A",
      academicPeriodLabel: "Summer 2026",
      creditHours: 1.5,
    });
    createdCourseIds.push(withMetadata.id);

    const courses = await db.courseOffering.findMany({
      where: { id: { in: createdCourseIds } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        description: true,
        learnerGroupLabel: true,
        academicPeriodLabel: true,
        creditHours: true,
      },
    });

    expect(courses).toHaveLength(2);
    expect(courses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: nameOnly.id,
          description: null,
          learnerGroupLabel: null,
          academicPeriodLabel: null,
          creditHours: null,
        }),
        expect.objectContaining({
          id: withMetadata.id,
          description: "สนทนาภาษาอังกฤษ",
          learnerGroupLabel: "Conversation Group A",
          academicPeriodLabel: "Summer 2026",
          creditHours: 1.5,
        }),
      ])
    );

    const audits = await db.auditLog.findMany({
      where: {
        targetId: { in: createdCourseIds },
        action: "COURSE_OFFERING_CREATED",
      },
      select: { targetId: true },
    });
    expect(audits).toHaveLength(2);
  });

  it("updates an existing course, keeps its join code and members and can clear optional fields", async () => {
    const courseOfferingId = ctx.courseOfferingId;
    const teacherUserId = ctx.teacherUserId;
    await db.enrollment.create({
      data: {
        courseOfferingId,
        studentId: ctx.studentUserId, // dependency-gate-allow(student-id-symbol-review): fixture uses the internal Enrollment FK to User.id
      },
    });
    const input = {
      courseOfferingId,
      teacherUserId,
      name: " วิทยาศาสตร์ ",
      description: "  การทดลอง\nบทแรก ",
      learnerGroupLabel: "ม.4/1",
      academicPeriodLabel: "2/2569",
      subjectCode: "ว101",
      creditHours: 1.5,
    };
    await updateCourseOffering(input);
    const course = await getCourseOfferingForStudent(
      courseOfferingId,
      ctx.studentUserId
    );
    expect(course).toMatchObject({
      name: "วิทยาศาสตร์",
      description: "การทดลอง\nบทแรก",
      learnerGroupLabel: "ม.4/1",
      academicPeriodLabel: "2/2569",
      subjectCode: "ว101",
      creditHours: 1.5,
    });
    expect(course).not.toHaveProperty("classCode");
    expect(
      await db.auditLog.count({
        where: {
          targetId: courseOfferingId,
          actorId: teacherUserId,
          action: "COURSE_OFFERING_UPDATED",
        },
      })
    ).toBe(1);
    await updateCourseOffering({
      courseOfferingId,
      teacherUserId,
      name: "วิชาใหม่",
      description: "  ",
      creditHours: 0,
    });
    expect(
      await db.courseOffering.findUnique({ where: { id: courseOfferingId } })
    ).toMatchObject({
      name: "วิชาใหม่",
      description: null,
      learnerGroupLabel: null,
      academicPeriodLabel: null,
      subjectCode: null,
      classCode: ctx.classCode,
      teacherId: teacherUserId,
      creditHours: 0,
    });
  });

  it("rejects non-owners, invalid input and archived courses without logging a successful edit", async () => {
    const id = ctx.courseOfferingId;
    const input = {
      courseOfferingId: id,
      teacherUserId: ctx.teacherUserId,
      name: "ห้ามบันทึก",
    };
    for (const teacherUserId of [ctx.otherTeacherUserId, ctx.studentUserId]) {
      await expect(
        updateCourseOffering({ ...input, teacherUserId })
      ).rejects.toMatchObject({ code: "course_not_found" });
    }
    await expect(
      updateCourseOffering({ ...input, name: " " })
    ).rejects.toThrow();
    await archiveCourseOffering({
      courseOfferingId: id,
      actorUserId: ctx.teacherUserId,
      reason: "สิ้นสุดการเรียน",
    });
    await expect(updateCourseOffering(input)).rejects.toMatchObject({
      code: "course_not_found",
    });
    expect(
      (await db.courseOffering.findUniqueOrThrow({ where: { id } })).name
    ).toBe(`Test Course ${ctx.prefix}`);
    expect(
      await db.auditLog.count({
        where: { targetId: id, action: "COURSE_OFFERING_UPDATED" },
      })
    ).toBe(0);
  });
});
