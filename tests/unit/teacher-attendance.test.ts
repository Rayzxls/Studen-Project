// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { getTeacherAttendanceReport } from "@/lib/dashboard/teacher-attendance";
import { bangkokRange } from "@/lib/dashboard/dates";
import { Forbidden } from "@/lib/errors";

const { guard, read } = vi.hoisted(() => ({ guard: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireRole: guard }));
vi.mock("@/lib/db/client", () => ({
  db: { courseOffering: { findUnique: read } },
}));

beforeEach(() => {
  vi.resetAllMocks();
  guard.mockResolvedValue({ user: { id: "owner" } });
});

it("rejects another role before loading names and scopes every read to the owner", async () => {
  guard.mockRejectedValueOnce(new Forbidden());
  await expect(getTeacherAttendanceReport("c", null)).rejects.toBeInstanceOf(
    Forbidden
  );
  expect(guard).toHaveBeenCalledWith(["TEACHER"]);
  expect(read).not.toHaveBeenCalled();
  read.mockResolvedValueOnce(null);
  expect(await getTeacherAttendanceReport("c", null)).toBeNull();
  expect(read.mock.calls[0][0]).toMatchObject({
    where: { id: "c", teacherId: "owner" },
    select: {
      enrollments: { where: { removedAt: null } },
      sessions: { where: { cancelledAt: null } },
    },
  });
});

it("does not turn invalid ranges into unbounded queries", async () => {
  await expect(
    getTeacherAttendanceReport("c", {
      from: new Date(1),
      toExclusive: new Date(1),
    })
  ).rejects.toThrow("invalid_dashboard_range");
  expect(read).not.toHaveBeenCalled();
});

const enrollments = ["a", "b"].map((id) => ({
  id,
  student: { firstName: "มาลี", lastName: "ใจดี" },
}));
const session = {
  id: "s",
  scheduledStart: new Date("2026-01-01T00:00:00+07:00"),
  records: [],
};

it("keeps missing marks separate from absent and returns a null rate without checked rows", async () => {
  read.mockResolvedValue({ enrollments, sessions: [session] });
  const report = await getTeacherAttendanceReport("c", null);
  expect(report).toMatchObject({
    attendanceRate: null,
    roundedRate: null,
    marked: 0,
    notMarkedYet: 2,
    counts: { ABSENT: 0 },
    rows: [{ status: "UNCHECKED", name: "มาลี ใจดี" }, { status: "UNCHECKED" }],
  });
  expect(new Set(report?.rows.map((r) => r.id)).size).toBe(2);
});

it("combines counts before division, even if individual students have unequal marked counts", async () => {
  const range = bangkokRange({ preset: "today" }, session.scheduledStart);
  read.mockResolvedValue({
    enrollments,
    sessions: [
      {
        ...session,
        records: [
          { enrollmentId: "a", status: "LATE" },
          { enrollmentId: "b", status: "ABSENT" },
        ],
      },
      {
        ...session,
        id: "t",
        records: [{ enrollmentId: "a", status: "PRESENT" }],
      },
    ],
  });
  const report = await getTeacherAttendanceReport("c", range);
  expect(report).toMatchObject({
    totalSessions: 2,
    marked: 3,
    attended: 2,
    roundedRate: 67,
    notMarkedYet: 1,
  });
  expect(read.mock.calls[0][0].select.sessions.where).toEqual({
    cancelledAt: null,
    scheduledStart: { gte: range.from, lt: range.toExclusive },
  });
  expect(report?.rows[0]).toEqual({
    id: "s:a",
    sessionId: "s",
    enrollmentId: "a",
    startsAt: session.scheduledStart,
    name: "มาลี ใจดี",
    status: "LATE",
  });
});
