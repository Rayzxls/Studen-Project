import "server-only";
import type { AttendanceStatus } from "@prisma/client";
import {
  attendanceSummary,
  emptyAttendanceCounts,
} from "@/lib/attendance/metrics";
import { attendanceSessions } from "@/lib/attendance/queries";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import type { DateRange } from "./dates";

export type TeacherAttendanceRow = {
  id: string;
  sessionId: string;
  enrollmentId: string;
  name: string;
  startsAt: Date;
  status: AttendanceStatus | "UNCHECKED";
};

/** Same active roster × non-cancelled sessions as the teacher summary and CSV.
 * Read-only: an owner may also inspect a course after it has been archived.
 */
export async function getTeacherAttendanceReport(
  courseId: string,
  range: DateRange | null
) {
  const { user } = await requireRole(["TEACHER"]);
  if (range && !(range.from < range.toExclusive)) {
    throw new Error("invalid_dashboard_range");
  }
  const course = await db.courseOffering.findUnique({
    where: { id: courseId, teacherId: user.id },
    select: {
      enrollments: {
        where: { removedAt: null },
        orderBy: { id: "asc" },
        select: {
          id: true,
          student: { select: { firstName: true, lastName: true } },
        },
      },
      sessions: {
        where: attendanceSessions(range),
        orderBy: [{ scheduledStart: "desc" }, { id: "asc" }],
        select: {
          id: true,
          scheduledStart: true,
          records: {
            where: {
              enrollment: { courseOfferingId: courseId, removedAt: null },
            },
            select: { enrollmentId: true, status: true },
          },
        },
      },
    },
  });
  if (!course) return null;

  const roster = course.enrollments.map(({ id, student }) => ({
    enrollmentId: id,
    name: [student.firstName, student.lastName].join(" ").trim(),
  }));
  const counts = emptyAttendanceCounts();
  const rows: TeacherAttendanceRow[] = [];
  for (const session of course.sessions) {
    const marks = new Map(
      session.records.map((r) => [r.enrollmentId, r.status])
    );
    for (const member of roster) {
      const status = marks.get(member.enrollmentId) ?? "UNCHECKED";
      if (status !== "UNCHECKED") counts[status]++;
      rows.push({
        id: session.id + ":" + member.enrollmentId,
        sessionId: session.id,
        ...member,
        startsAt: session.scheduledStart,
        status,
      });
    }
  }
  return {
    rows,
    totalSessions: course.sessions.length,
    ...attendanceSummary(counts, rows.length),
  };
}
