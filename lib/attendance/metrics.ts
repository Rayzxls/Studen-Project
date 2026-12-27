import type { AttendanceStatus } from "@prisma/client";

export type AttendanceCounts = Record<AttendanceStatus, number>;

export function emptyAttendanceCounts(): AttendanceCounts {
  return { PRESENT: 0, LATE: 0, EXCUSED: 0, ABSENT: 0 };
}

/** Sparse marks (ADR-0016): an unmarked session is neither attended nor absent. */
export function attendanceMetrics(counts: AttendanceCounts) {
  const attended = counts.PRESENT + counts.LATE;
  const marked = attended + counts.EXCUSED + counts.ABSENT;
  const attendanceRate = marked === 0 ? null : (attended / marked) * 100;
  return {
    counts,
    attended,
    marked,
    attendanceRate,
    roundedRate: attendanceRate === null ? null : Math.round(attendanceRate),
  };
}

/** A slot is a single enrollment × non-cancelled session. */
export function attendanceSummary(counts: AttendanceCounts, slots: number) {
  const metrics = attendanceMetrics(counts);
  return { ...metrics, notMarkedYet: Math.max(0, slots - metrics.marked) };
}

/** Use the complete, scoped teacher table before pagination. */
export function courseAttendanceMetrics(summary: {
  totalSessions: number;
  rows: readonly { counts: AttendanceCounts }[];
}) {
  const counts = emptyAttendanceCounts();
  for (const row of summary.rows) {
    counts.PRESENT += row.counts.PRESENT;
    counts.LATE += row.counts.LATE;
    counts.EXCUSED += row.counts.EXCUSED;
    counts.ABSENT += row.counts.ABSENT;
  }
  return attendanceSummary(counts, summary.totalSessions * summary.rows.length);
}
