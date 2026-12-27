import { attendanceMetrics } from "@/lib/attendance/metrics";
import {
  attendanceSessions,
  countAttendanceMarks,
} from "@/lib/attendance/queries";
import type { DateRange } from "./dates";

/** Combine own marks across active courses before rounding the dashboard KPI. */
export async function getStudentAttendanceRate(
  studentUserId: string,
  range?: DateRange | null
): Promise<number | null> {
  const counts = await countAttendanceMarks({
    enrollment: {
      studentId: studentUserId,
      removedAt: null,
      course: { archivedAt: null },
    },
    session: attendanceSessions(range),
  });
  return attendanceMetrics(counts).roundedRate;
}
