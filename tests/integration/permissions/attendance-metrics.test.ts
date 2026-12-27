// @vitest-environment node
import { expect, it } from "vitest";
import {
  getAttendanceStatsForStudent,
  getAttendanceSummaryForTeacher,
} from "@/lib/attendance/queries";
import { getStudentAttendanceRate } from "@/lib/dashboard/attendance";
import { bangkokRange } from "@/lib/dashboard/dates";
import { db } from "@/lib/db/client";
import { Forbidden } from "@/lib/errors";
import { buildTeacherAttendanceCsv } from "@/lib/report/teacher-course";
import { enrollStudent, setupTestCourse } from "./_fixtures";

it("T05: only own in-range marks from active memberships contribute to current attendance", async () => {
  const ctx = await setupTestCourse();
  const { courseOfferingId, teacherUserId, studentUserId, otherStudentUserId } =
    ctx;
  try {
    const own = await enrollStudent(courseOfferingId, studentUserId);
    const peer = await enrollStudent(courseOfferingId, otherStudentUserId);
    const range = bangkokRange({
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-01",
    });
    const marks = [
      ["2026-05-31T23:59:59.999", "ABSENT"],
      ["2026-06-01T00:00:00", "PRESENT"],
      ["2026-06-01T08:00:00", "LATE"],
      ["2026-06-01T09:00:00", "EXCUSED"],
      ["2026-06-01T10:00:00", "ABSENT"],
      ["2026-06-01T11:00:00", null],
      ["2026-06-01T12:00:00", "ABSENT", "cancelled"],
      ["2026-06-01T23:59:59.999", "PRESENT"],
      ["2026-06-02T00:00:00", "ABSENT"],
    ] as const;
    for (const [start, status, cancelled] of marks) {
      const scheduledStart = new Date(start + "+07:00");
      await db.session.create({
        data: {
          courseOfferingId,
          scheduledStart,
          scheduledEnd: new Date(scheduledStart.getTime() + 1_800_000),
          createdById: teacherUserId,
          cancelledAt: cancelled ? new Date() : null,
          records: {
            create: [
              {
                enrollmentId: peer.id,
                status: "ABSENT",
                markedById: teacherUserId,
              },
              ...(status
                ? [{ enrollmentId: own.id, status, markedById: teacherUserId }]
                : []),
            ],
          },
        },
      });
    }
    expect(await getStudentAttendanceRate(studentUserId, range)).toBe(60);
    const stats = await getAttendanceStatsForStudent({
      courseOfferingId,
      studentUserId,
      range,
    });
    expect(stats).toMatchObject({
      totalSessions: 6,
      attended: 3,
      marked: 5,
      attendanceRate: 60,
      notMarkedYet: 1,
      counts: { PRESENT: 2, LATE: 1, EXCUSED: 1, ABSENT: 1 },
    });
    await db.enrollment.update({
      where: { id: peer.id },
      data: { removedAt: new Date() },
    });
    expect(
      await getStudentAttendanceRate(otherStudentUserId, range)
    ).toBeNull();
    const report = await getAttendanceSummaryForTeacher(
      courseOfferingId,
      teacherUserId,
      range
    );
    expect(report.rows).toHaveLength(1);
    expect({ ...report.totals, totalSessions: report.totalSessions }).toEqual(
      stats
    );
    expect(buildTeacherAttendanceCsv(report)).toContain(
      '"2","1","1","1","1","5","6","60.00"'
    );
    await expect(
      getAttendanceSummaryForTeacher(
        courseOfferingId,
        ctx.otherTeacherUserId,
        range
      )
    ).rejects.toBeInstanceOf(Forbidden);
    await db.courseOffering.update({
      where: { id: courseOfferingId },
      data: { archivedAt: new Date() },
    });
    expect(await getStudentAttendanceRate(studentUserId, range)).toBeNull();
  } finally {
    await ctx.cleanup();
  }
}, 30_000);
