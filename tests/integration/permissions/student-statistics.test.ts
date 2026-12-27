// @vitest-environment node
import { expect, it, vi } from "vitest";
import {
  readStudentReport,
  studentReportCourses,
} from "@/lib/dashboard/student-reports";
import { db } from "@/lib/db/client";
import { Forbidden, Unauthorized } from "@/lib/errors";
import { enrollStudent, setupTestCourse } from "./_fixtures";

// Only substitute the identity provider: keep the real role and revocation checks.
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth }));

function asStudent(id: string) {
  auth.mockResolvedValue({ user: { id, role: "STUDENT", sessionVersion: 0 } });
}

it("T07: switching classmates changes all three datasets; drafts, private details and simulated grades stay out", async () => {
  const ctx = await setupTestCourse("private-classmate");
  const { courseOfferingId, teacherUserId, studentUserId, otherStudentUserId } =
    ctx;
  try {
    vi.stubEnv("GRADE_PUBLICATION_ENABLED", "true");
    const own = await enrollStudent(courseOfferingId, studentUserId);
    const peer = await enrollStudent(courseOfferingId, otherStudentUserId);
    const now = new Date();
    const base = { courseOfferingId, createdById: teacherUserId };
    await db.assignment.create({
      data: {
        ...base,
        title: "โจทย์",
        description: "",
        submissions: {
          create: {
            enrollmentId: peer.id,
            status: "SUBMITTED",
            versions: {
              create: {
                links: [],
                isLate: false,
                versionNumber: 1,
                textContent: "private-answer",
              },
            },
          },
        },
      },
    });
    await db.assignment.create({
      data: {
        ...base,
        title: "private-draft",
        description: "",
        draftedAt: now,
      },
    });
    await db.session.create({
      data: {
        ...base,
        scheduledStart: now,
        scheduledEnd: new Date(+now + 3600000),
        records: {
          create: {
            enrollmentId: peer.id,
            markedById: teacherUserId,
            status: "ABSENT",
            note: "private-absence",
          },
        },
      },
    });
    for (const publishedAt of [now, null]) {
      await db.scoreItem.create({
        data: {
          courseOfferingId,
          publishedAt,
          name: publishedAt ? "สอบ" : "private-score",
          fullScore: 50,
          entries: {
            create: [own, peer].map(({ id }) => ({
              enrollmentId: id,
              markedById: teacherUserId,
              value: id === own.id ? 40 : 0,
              note: "private-note",
            })),
          },
        },
      });
    }

    const report = () => readStudentReport(courseOfferingId, { preset: "all" });
    asStudent(studentUserId);
    const first = await report();
    expect(first).toMatchObject({
      submissions: {
        required: 1,
        submitted: 0,
        rows: [{ status: "NOT_SUBMITTED", submittedAt: null }],
      },
      attendance: { marked: 0, notMarkedYet: 1, attendanceRate: null },
      scores: {
        earned: 40,
        possible: 50,
        percent: 80,
        grade: null,
        state: "unpublished",
        rows: [{ title: "สอบ", value: 40 }],
      },
    });
    const payload = JSON.stringify(first);
    expect(payload).not.toMatch(/private-|previewGrade|enrollmentId|studentId/); // dependency-gate-allow(student-id-symbol-review): reject leaked enrollment keys in the response
    expect(payload).not.toContain(peer.id);
    expect(payload).not.toContain(otherStudentUserId);

    asStudent(otherStudentUserId);
    const second = await report();
    expect(second).toMatchObject({
      submissions: { required: 1, submitted: 1, submitRate: 100 },
      attendance: {
        marked: 1,
        attendanceRate: 0,
        rows: [{ status: "ABSENT" }],
      },
      scores: { earned: 0, percent: 0, grade: null, rows: [{ value: 0 }] },
    });
    expect(JSON.stringify(second)).not.toMatch(/private-|previewGrade/);

    // Disabling grade publication must not re-enable the old computed grade.
    vi.stubEnv("GRADE_PUBLICATION_ENABLED", "false");
    asStudent(studentUserId);
    expect((await report())?.scores).toMatchObject({
      percent: 80,
      grade: null,
    });
  } finally {
    vi.unstubAllEnvs();
    await ctx.cleanup();
  }
}, 30000);

it("T07: archived statistics freeze assignment visibility at closure, including linked marks", async () => {
  const ctx = await setupTestCourse();
  const { courseOfferingId, studentUserId, teacherUserId } = ctx;
  try {
    asStudent(studentUserId);
    const member = await enrollStudent(courseOfferingId, studentUserId);
    const closed = new Date();
    const now = new Date(+closed + 86400000);
    const edges = [
      { title: "visible", publishAt: closed },
      { title: "private-scheduled", publishAt: new Date(+closed + 1) },
      { title: "private-draft", draftedAt: closed },
    ];
    for (const fields of edges) {
      const item = await db.scoreItem.create({
        data: {
          courseOfferingId,
          name: fields.title,
          fullScore: 20,
          source: "ASSIGNMENT_LINKED",
          publishedAt: new Date(+closed - 1),
          entries: {
            create: {
              enrollmentId: member.id,
              value: 14,
              markedById: teacherUserId,
            },
          },
        },
      });
      await db.assignment.create({
        data: {
          ...fields,
          courseOfferingId,
          createdById: teacherUserId,
          description: "",
          isScored: true,
          scoreItemId: item.id,
        },
      });
    }
    await db.scoreItem.create({
      data: {
        courseOfferingId,
        name: "private-future",
        fullScore: 20,
        publishedAt: new Date(+now + 1),
      },
    });
    await db.courseOffering.update({
      where: { id: courseOfferingId },
      data: { archivedAt: closed },
    });
    const report = await readStudentReport(
      courseOfferingId,
      { preset: "all" },
      now
    );
    expect(report).toMatchObject({
      submissions: { required: 1, rows: [{ title: "visible" }] },
      scores: {
        earned: 14,
        possible: 20,
        grade: null,
        rows: [{ title: "visible" }],
      },
    });
    expect(JSON.stringify(report)).not.toContain("private-");
  } finally {
    await ctx.cleanup();
  }
}, 30000);

it("T09: picker and deep link both recheck enrollment, role, account and session on every read", async () => {
  const ctx = await setupTestCourse();
  const { courseOfferingId, studentUserId, otherStudentUserId, teacherUserId } =
    ctx;
  try {
    const own = await enrollStudent(courseOfferingId, studentUserId);
    const report = () => readStudentReport(courseOfferingId);
    const denied = async () => {
      expect(await studentReportCourses()).toEqual([]);
      expect(await report()).toBeNull();
    };

    const invalidSession = async () => {
      await expect(studentReportCourses()).rejects.toBeInstanceOf(Unauthorized);
      await expect(report()).rejects.toBeInstanceOf(Unauthorized);
    };
    auth.mockResolvedValue(null);
    await invalidSession();
    auth.mockResolvedValue({
      user: { id: teacherUserId, role: "TEACHER", sessionVersion: 0 },
    });
    await expect(studentReportCourses()).rejects.toBeInstanceOf(Forbidden);
    await expect(report()).rejects.toBeInstanceOf(Forbidden);
    asStudent(otherStudentUserId);
    await denied();

    asStudent(studentUserId);
    expect(await studentReportCourses()).toMatchObject([
      { id: courseOfferingId },
    ]);
    const archivedAt = new Date();
    await db.courseOffering.update({
      where: { id: courseOfferingId },
      data: { archivedAt },
    });
    expect(await studentReportCourses()).toMatchObject([{ archivedAt }]);
    expect((await report())?.course).toMatchObject({
      id: courseOfferingId,
      archivedAt,
    });

    const where = { id: studentUserId };
    await db.user.update({ where, data: { accountStatus: "SUSPENDED" } });
    await invalidSession();
    await db.user.update({
      where,
      data: { accountStatus: "ACTIVE", isActive: false },
    });
    await invalidSession();
    await db.user.update({ where, data: { isActive: true } });
    expect(await report()).not.toBeNull();
    await db.enrollment.update({
      where: { id: own.id },
      data: { removedAt: new Date() },
    });
    await denied();
    await db.user.update({ where, data: { sessionVersion: { increment: 1 } } });
    await invalidSession();
  } finally {
    await ctx.cleanup();
  }
}, 30000);
