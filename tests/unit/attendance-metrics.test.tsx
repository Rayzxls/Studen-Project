import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StudentAttendanceStatsView } from "@/components/attendance/student-stats";
import { buildTeacherAttendanceCsv } from "@/lib/report/teacher-course";
import {
  attendanceSummary,
  courseAttendanceMetrics,
} from "@/lib/attendance/metrics";

describe("attendance metrics (T05)", () => {
  it("counts late arrivals in both the student view and the teacher CSV", () => {
    const counts = { PRESENT: 2, LATE: 1, EXCUSED: 1, ABSENT: 1 };
    const stats = { totalSessions: 6, ...attendanceSummary(counts, 6) };
    render(<StudentAttendanceStatsView stats={stats} sessions={[]} />);
    expect(screen.getByText("60")).toBeInTheDocument();
    expect(screen.getByText("ยังไม่เช็ค 1 คาบ")).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAccessibleName(
      "มา 2 สาย 1 ลา 1 ขาด 1 จากที่เช็คแล้ว 5 คาบ"
    );
    const csv = buildTeacherAttendanceCsv({
      totalSessions: 6,
      rows: [
        {
          enrollmentId: "e1",
          student: { firstName: "ก", lastName: "ข" },
          counts,
        },
      ],
    });
    expect(csv).toContain('"2","1","1","1","1","5","6","60.00"');
  });

  it("shows a dash, not 0%, until a session is explicitly marked", () => {
    const counts = { PRESENT: 0, LATE: 0, EXCUSED: 0, ABSENT: 0 };
    const stats = { totalSessions: 1, ...attendanceSummary(counts, 1) };
    render(<StudentAttendanceStatsView stats={stats} sessions={[]} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(attendanceSummary({ ...counts, ABSENT: 1 }, 1).attendanceRate).toBe(
      0
    );
  });

  it("combines marks, not percentages, and keeps missing marks separate", () => {
    const totals = courseAttendanceMetrics({
      totalSessions: 4,
      rows: [
        { counts: { PRESENT: 1, LATE: 0, EXCUSED: 0, ABSENT: 0 } },
        { counts: { PRESENT: 1, LATE: 1, EXCUSED: 1, ABSENT: 1 } },
      ],
    });
    expect(totals).toMatchObject({
      counts: { PRESENT: 2, LATE: 1, EXCUSED: 1, ABSENT: 1 },
      attended: 3,
      marked: 5,
      notMarkedYet: 3,
      attendanceRate: 60,
    });
  });
});
