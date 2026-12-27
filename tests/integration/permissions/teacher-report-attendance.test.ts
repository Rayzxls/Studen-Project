// @vitest-environment node
import { expect, it, vi } from "vitest";
import { getAttendanceSummaryForTeacher } from "@/lib/attendance/queries";
import { getTeacherAttendanceReport } from "@/lib/dashboard/teacher-attendance";
import { bangkokRange } from "@/lib/dashboard/dates";
import { db } from "@/lib/db/client";
import { enrollStudent, setupTestCourse } from "./_fixtures";

const role = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/guards", () => ({ requireRole: role }));

it("T05: dashboard details match teacher totals on archived courses, excluding former members, cancelled and out-of-range sessions", async () => {
  const ctx = await setupTestCourse();
  const { courseOfferingId, teacherUserId } = ctx;
  try {
    const member = await enrollStudent(courseOfferingId, ctx.studentUserId);
    const former = await enrollStudent(
      courseOfferingId,
      ctx.otherStudentUserId
    );
    const range = bangkokRange({
      preset: "custom",
      from: "2026-04-13",
      to: "2026-04-13",
    });
    const marks = [
      "PRESENT",
      "LATE",
      "EXCUSED",
      "ABSENT",
      null,
      "PRESENT",
      "ABSENT",
      "ABSENT",
    ] as const;
    for (const [i, status] of marks.entries()) {
      const scheduledStart = new Date(
        range.from.getTime() + (i === 7 ? 86400000 : i * 3600000)
      );
      await db.session.create({
        data: {
          courseOfferingId,
          scheduledStart,
          scheduledEnd: new Date(+scheduledStart + 1800000),
          createdById: teacherUserId,
          cancelledAt: i === 6 ? new Date() : null,
          records: {
            create: [
              {
                enrollmentId: former.id,
                status: "ABSENT",
                markedById: teacherUserId,
              },
              ...(status
                ? [
                    {
                      enrollmentId: member.id,
                      status,
                      markedById: teacherUserId,
                      note: "private",
                    },
                  ]
                : []),
            ],
          },
        },
      });
    }
    await db.enrollment.update({
      where: { id: former.id },
      data: { removedAt: new Date() },
    });
    await db.courseOffering.update({
      where: { id: courseOfferingId },
      data: { archivedAt: new Date() },
    });
    role.mockResolvedValue({ user: { id: teacherUserId } });
    const report = await getTeacherAttendanceReport(courseOfferingId, range);
    const summary = await getAttendanceSummaryForTeacher(
      courseOfferingId,
      teacherUserId,
      range
    );
    expect(report).toMatchObject({
      ...summary.totals,
      totalSessions: 6,
      attendanceRate: 60,
      notMarkedYet: 1,
    });
    expect(report?.rows).toHaveLength(6);
    expect(report?.rows.filter((r) => r.status === "UNCHECKED")).toHaveLength(
      1
    );
    expect(JSON.stringify(report)).not.toContain("private");
    role.mockResolvedValue({ user: { id: ctx.otherTeacherUserId } });
    expect(
      await getTeacherAttendanceReport(courseOfferingId, range)
    ).toBeNull();
  } finally {
    await ctx.cleanup();
  }
}, 30000);
