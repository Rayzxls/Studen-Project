// @vitest-environment node
import { afterEach, beforeEach, expect, it } from "vitest";
import { db } from "@/lib/db/client";
import { getStudentStats } from "@/lib/dashboard/queries";
import {
  getStudentSubmissionStats,
  getTeacherStats,
  getTeacherSubmissionSnapshot,
} from "@/lib/dashboard/submissions";
import {
  getStudentActionCenter,
  getStudentWork,
  getTeacherClassHealth,
  getTeacherReviewQueue,
} from "@/lib/dashboard/action-center";
import { setupTestCourse, type TestCourseContext } from "./_fixtures";

let ctx: TestCourseContext;
const now = new Date("2026-07-01T00:00:00Z");
const before = new Date(+now - 1);
const later = new Date(+now + 1);
beforeEach(async () => {
  ctx = await setupTestCourse();
});
afterEach(async () => {
  await ctx.cleanup();
});

it("keeps owner, membership, publication, deadlines and status consistent across live queries", async () => {
  const { courseOfferingId, teacherUserId, studentUserId } = ctx;
  const member = await db.enrollment.create({
    data: { courseOfferingId, studentId: studentUserId, enrolledAt: before }, // dependency-gate-allow(student-id-symbol-review): fixture links Enrollment to Student.userId
  });
  const former = await db.enrollment.create({
    data: {
      courseOfferingId,
      studentId: ctx.otherStudentUserId, // dependency-gate-allow(student-id-symbol-review): removed member's account FK
      removedAt: now,
    },
  });
  const base = {
    courseOfferingId,
    createdById: teacherUserId,
    description: "",
  };
  const assignments = await Promise.all(
    [
      { title: "unscored", dueAt: now, publishAt: now },
      { title: "late", isScored: true },
      { title: "returned", submissionClosed: true },
      { title: "withdrawn" },
      { title: "draft", draftedAt: now },
      { title: "scheduled", publishAt: later },
      { title: "cancelled", cancelledAt: now },
      { title: "deleted", deletedAt: now },
    ].map((fields) => db.assignment.create({ data: { ...base, ...fields } }))
  );
  const statuses = [
    "SUBMITTED",
    "LATE_SUBMITTED",
    "RETURNED",
    "DRAFT",
  ] as const;
  await Promise.all(
    assignments.map((a, i) =>
      db.submission.create({
        data: {
          assignmentId: a.id,
          enrollmentId: member.id,
          status: statuses[i] ?? "SUBMITTED",
          versions: {
            create: [
              {
                versionNumber: 1,
                links: [],
                submittedAt: before,
                isLate: true,
                isCurrent: false,
              },
              {
                versionNumber: 2,
                links: [],
                submittedAt: now,
                isLate: i === 1,
                isCurrent: i !== 3,
              },
            ],
          },
        },
      })
    )
  );
  await db.submission.create({
    data: {
      assignmentId: assignments[0].id,
      enrollmentId: former.id,
      status: "SUBMITTED",
    },
  });
  const second = await db.courseOffering.create({
    data: {
      teacherId: teacherUserId,
      name: "second",
      classCode: ctx.prefix + "-second",
      enrollments: { create: { studentId: studentUserId } }, // dependency-gate-allow(student-id-symbol-review): same account in a second course
    },
  });
  try {
    expect(await getTeacherStats(teacherUserId, now)).toMatchObject({
      courseCount: 2,
      studentCount: 1,
      enrollmentCount: 2,
      ungradedSubmissions: 2,
    });
    const health = await getTeacherClassHealth(teacherUserId, now);
    expect(health.find((c) => c.courseId === courseOfferingId)).toMatchObject({
      activeStudents: 1,
      pendingReview: 2,
      submitRate: 75,
    });
    const queue = await getTeacherReviewQueue(teacherUserId, now);
    expect(queue.map((q) => q.title).sort()).toEqual(["late", "unscored"]);
    expect(queue.map((q) => q.pendingCount)).toEqual([1, 1]);
    const snapshot = await getTeacherSubmissionSnapshot(
      teacherUserId,
      courseOfferingId,
      {
        status: "SUBMITTED",
      },
      now
    );
    expect(snapshot).toMatchObject({
      required: 4,
      submitted: 3,
      submitRate: 75,
      matched: 1,
      rows: [{ submittedAt: now, isLate: false }],
    });
    expect(
      await getTeacherSubmissionSnapshot(
        teacherUserId,
        courseOfferingId,
        {
          due: "none",
        },
        now
      )
    ).toMatchObject({ required: 3 });
    expect(
      await getTeacherSubmissionSnapshot(
        teacherUserId,
        courseOfferingId,
        {
          due: { from: now, toExclusive: later },
          assignmentId: assignments[0].id,
        },
        now
      )
    ).toMatchObject({ required: 1 });
    expect(
      await getTeacherSubmissionSnapshot(
        ctx.otherTeacherUserId,
        courseOfferingId,
        {},
        now
      )
    ).toBeNull();
    expect(
      await getTeacherSubmissionSnapshot(
        teacherUserId,
        second.id,
        {
          assignmentId: assignments[0].id,
        },
        now
      )
    ).toMatchObject({ required: 0 });
    expect(await getStudentWork(studentUserId, now)).toMatchObject({
      returned: [],
      due: [{ title: "withdrawn", hasDraft: true }],
    });
    expect(await getStudentWork(ctx.otherStudentUserId, now)).toEqual({
      returned: [],
      due: [],
    });
    expect(
      await getStudentSubmissionStats(ctx.otherStudentUserId, now)
    ).toEqual([]);

    // T07: reactivate a classmate with a different history. Neither student's
    // per-course base can pick up the other's rows, even for closed work.
    await db.enrollment.update({
      where: { id: former.id },
      data: { removedAt: null, enrolledAt: before },
    });
    const own = await getStudentSubmissionStats(studentUserId, now);
    expect(own).toHaveLength(2);
    expect(own.find((row) => row.courseId === courseOfferingId)).toEqual({
      courseId: courseOfferingId,
      courseName: expect.any(String),
      required: 4,
      submitted: 3,
      submitRate: 75,
      byStatus: {
        NOT_SUBMITTED: 0,
        DRAFT: 1,
        SUBMITTED: 1,
        LATE_SUBMITTED: 1,
        RETURNED: 1,
        GRADED: 0,
      },
    });
    expect(own.find((row) => row.courseId === second.id)).toMatchObject({
      required: 0,
      submitted: 0,
      submitRate: null,
    });
    expect(
      await getStudentSubmissionStats(ctx.otherStudentUserId, now)
    ).toMatchObject([
      { courseId: courseOfferingId, required: 4, submitted: 1, submitRate: 25 },
    ]);
  } finally {
    await db.courseOffering.delete({ where: { id: second.id } });
  }
});

it("keeps all review groups, closes work exactly at the deadline and reads archived reports only explicitly", async () => {
  const { courseOfferingId, teacherUserId, studentUserId } = ctx;
  const member = await db.enrollment.create({
    data: { courseOfferingId, studentId: studentUserId, enrolledAt: before }, // dependency-gate-allow(student-id-symbol-review): fixture links Enrollment to Student.userId
  });
  const base = {
    courseOfferingId,
    createdById: teacherUserId,
    description: "",
  };
  await Promise.all(
    Array.from({ length: 7 }, (_, i) =>
      db.assignment.create({
        data: {
          ...base,
          title: String(i),
          submissions: {
            create: { enrollmentId: member.id, status: "SUBMITTED" },
          },
        },
      })
    )
  );
  await db.assignment.createMany({
    data: [
      { ...base, title: "auto", dueAt: now, autoCloseAtDue: true },
      { ...base, title: "manual", submissionClosed: true },
      { ...base, title: "too old", dueAt: new Date(+before - 1) },
      { ...base, title: "future", dueAt: later },
      { ...base, title: "no due" },
    ],
  });
  const queue = await getTeacherReviewQueue(teacherUserId, now);
  expect(queue).toHaveLength(7);
  expect(await getTeacherStats(teacherUserId, now)).toMatchObject({
    ungradedSubmissions: 7,
  });
  const [center, work, stats] = await Promise.all([
    getStudentActionCenter(studentUserId, now),
    getStudentWork(studentUserId, now),
    getStudentStats(studentUserId, now),
  ]);
  expect(center.due.map((item) => item.title)).toEqual(["future", "no due"]);
  expect(work.due).toEqual(center.due);
  expect(stats.pendingAssignments).toBe(work.due.length);
  expect(await getStudentSubmissionStats(studentUserId, now)).toMatchObject([
    { courseId: courseOfferingId, required: 11, submitted: 7 },
  ]);
  await db.courseOffering.update({
    where: { id: courseOfferingId },
    data: { archivedAt: now },
  });
  expect(await getTeacherReviewQueue(teacherUserId, now)).toEqual([]);
  expect(await getStudentSubmissionStats(studentUserId, now)).toEqual([]);
  expect(await getStudentWork(studentUserId, now)).toEqual({
    due: [],
    returned: [],
  });
  expect(await getStudentStats(studentUserId, now)).toMatchObject({
    courseCount: 0,
    pendingAssignments: 0,
  });
  const report = await getTeacherSubmissionSnapshot(
    teacherUserId,
    courseOfferingId,
    {},
    now
  );
  expect(report).toMatchObject({ required: 11, pendingReview: 7 });
});
