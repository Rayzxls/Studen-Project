// @vitest-environment node
import { expect, it, vi } from "vitest";
import { getStudentAttendanceRate } from "@/lib/dashboard/attendance";
import { getTeacherAttendanceToday } from "@/lib/dashboard/action-center";
import {
  getAttendanceStatsForStudent,
  getAttendanceSummaryForTeacher,
} from "@/lib/attendance/queries";

const { groupBy, count } = vi.hoisted(() => ({
  groupBy: vi.fn(),
  count: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({
  db: {
    attendanceRecord: { groupBy },
    courseOffering: { findUnique: async () => ({ teacherId: "teacher" }) },
    enrollment: {
      findUnique: async () => ({ id: "e1" }),
      findMany: async () => [
        { id: "e1", student: { firstName: "ก", lastName: "ข" } },
      ],
    },
    timetableSlot: {
      findMany: async () =>
        ["08:00", "11:00"].map((startTime) => ({
          id: startTime,
          startTime,
          course: { id: "course", name: "English", _count: { enrollments: 2 } },
        })),
    },
    session: {
      count,
      findMany: async () => [
        {
          courseOfferingId: "course",
          timetableSlotId: "08:00",
          scheduledStart: new Date("2026-06-01T08:00+07:00"),
          _count: { records: 2 },
        },
        {
          courseOfferingId: "course",
          timetableSlotId: null,
          scheduledStart: new Date("2026-06-01T09:00+07:00"),
          _count: { records: 1 },
        },
      ],
    },
  },
}));

const range = {
  from: new Date("2026-06-01T00:00:00+07:00"),
  toExclusive: new Date("2026-06-02T00:00:00+07:00"),
};

it("does not combine multiple same-day meetings into each scheduled class", async () => {
  expect(await getTeacherAttendanceToday("teacher", range.from)).toMatchObject([
    { startTime: "08:00", status: "MARKED", markedCount: 2 },
    { startTime: "11:00", status: "NOT_OPENED", markedCount: 0 },
  ]);
});

it("limits the dashboard rate to own active marks on non-cancelled sessions by scheduled start", async () => {
  groupBy.mockResolvedValueOnce([
    { status: "LATE", _count: { _all: 1 } },
    { status: "ABSENT", _count: { _all: 2 } },
  ]);
  expect(await getStudentAttendanceRate("me", range)).toBe(33);
  expect(groupBy).toHaveBeenCalledWith({
    by: ["status"],
    where: {
      enrollment: {
        studentId: "me", // dependency-gate-allow(student-id-symbol-review): expect the authenticated account FK in the attendance filter
        removedAt: null,
        course: { archivedAt: null },
      },
      session: {
        cancelledAt: null,
        scheduledStart: { gte: range.from, lt: range.toExclusive },
      },
    },
    _count: { _all: true },
  });
});

it("retains cancellation filtering for all dates and returns null without marks", async () => {
  groupBy.mockResolvedValueOnce([]);
  expect(await getStudentAttendanceRate("me", null)).toBeNull();
  expect(groupBy).toHaveBeenLastCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ session: { cancelledAt: null } }),
    })
  );
});

it("scopes course sessions and marks identically for both roles", async () => {
  const session = {
    courseOfferingId: "course",
    cancelledAt: null,
    scheduledStart: { gte: range.from, lt: range.toExclusive },
  };
  count.mockResolvedValue(1);
  groupBy.mockResolvedValue([]);
  const teacher = await getAttendanceSummaryForTeacher(
    "course",
    "teacher",
    range
  );
  expect(count).toHaveBeenLastCalledWith({ where: session });
  expect(groupBy).toHaveBeenLastCalledWith(
    expect.objectContaining({
      where: {
        session,
        enrollment: { courseOfferingId: "course", removedAt: null },
      },
    })
  );
  expect(teacher.totals).toMatchObject({
    attendanceRate: null,
    notMarkedYet: 1,
  });
  const own = await getAttendanceStatsForStudent({
    courseOfferingId: "course",
    studentUserId: "me",
    range,
  });
  expect(count).toHaveBeenLastCalledWith({ where: session });
  expect(groupBy).toHaveBeenLastCalledWith(
    expect.objectContaining({
      where: { enrollmentId: "e1", session },
    })
  );
  expect(own).toMatchObject({ attendanceRate: null, notMarkedYet: 1 });
});
