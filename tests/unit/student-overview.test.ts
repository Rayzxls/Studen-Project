// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { getStudentOverview } from "@/lib/dashboard/student-overview";

const queries = vi.hoisted(() => ({
  enrollment: { findMany: vi.fn() },
  scoreItem: { findMany: vi.fn() },
  timetableSlot: { findMany: vi.fn() },
  session: { findMany: vi.fn() },
}));
vi.mock("@/lib/db/client", () => ({ db: queries }));

// Monday 00:15 in Bangkok, still Sunday in UTC.
const now = new Date("2026-01-04T17:15:00Z");
const course = { id: "course", name: "ภาษาไทย", learnerGroupLabel: " ม.1 " };
const membershipFor = (userId: string) => ({
  studentId: userId, // dependency-gate-allow(student-id-symbol-review): expect Enrollment FK to match the signed-in user
  removedAt: null,
});
const member = membershipFor("mine");
const live = {
  cancelledAt: null,
  deletedAt: null,
  AND: [
    {
      draftedAt: null,
      deletedAt: null,
      OR: [{ publishAt: null }, { publishAt: { lte: now } }],
    },
  ],
};
const assignment = (id: string, dueAt: Date | null = null) => ({
  id,
  title: id,
  dueAt,
  autoCloseAtDue: false,
  submissionClosed: false,
  submissions: [],
});
const submission = (status: string, versions = 1) => ({
  status,
  enrollmentId: "mine-row",
  updatedAt: now,
  _count: { versions },
});
function enrolled(assignments: unknown[]) {
  return {
    id: "mine-row",
    enrolledAt: new Date(+now - 60000),
    course: { ...course, assignments },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const model of Object.values(queries))
    model.findMany.mockResolvedValue([]);
});

it("uses only active memberships and this student's submissions, including when switching accounts", async () => {
  expect(await getStudentOverview("mine", now)).toEqual({
    due: [],
    returned: [],
    recentScores: [],
    today: [],
  });
  expect(queries.session.findMany).not.toHaveBeenCalled();
  const work = queries.enrollment.findMany.mock.lastCall![0];
  expect(work.where).toEqual({ ...member, course: { archivedAt: null } });
  const load = work.select.course.select.assignments;
  expect(load.where).toMatchObject({
    ...live,
    submissionClosed: false,
    submissions: {
      none: {
        enrollment: member,
        status: { in: ["SUBMITTED", "LATE_SUBMITTED", "GRADED"] },
      },
    },
  });
  expect(load.select.submissions.where).toEqual({ enrollment: member });
  await getStudentOverview("next", now);
  const nextMember = membershipFor("next");
  expect(queries.enrollment.findMany.mock.lastCall![0].where).toMatchObject(
    nextMember
  );
  expect(
    queries.scoreItem.findMany.mock.lastCall![0].select.entries.where.enrollment
  ).toEqual(nextMember);
  expect(
    queries.timetableSlot.findMany.mock.lastCall![0].where.course.enrollments
      .some
  ).toEqual(nextMember);
});

it("does not cap actionable lists or count returned work twice", async () => {
  queries.enrollment.findMany.mockResolvedValue([
    enrolled([
      ...Array.from({ length: 10 }, (_, i) =>
        assignment("due-" + i, new Date(+now + 10 - i))
      ),
      ...Array.from({ length: 6 }, (_, i) => ({
        ...assignment("return-" + i, now),
        submissions: [
          { ...submission("RETURNED"), updatedAt: new Date(+now - 6 + i) },
        ],
      })),
    ]),
  ]);
  const { due, returned } = await getStudentOverview("mine", now);
  expect(due).toHaveLength(10);
  expect(due[0].assignmentId).toBe("due-9");
  expect(returned).toHaveLength(6);
  expect(returned[0]).toMatchObject({ assignmentId: "return-5", dueAt: now });
});

it("excludes closed and non-required work; open late work sorts before future and undated work", async () => {
  const beforeJoining = new Date(+now - 60001);
  queries.enrollment.findMany.mockResolvedValue([
    enrolled([
      { ...assignment("auto", now), autoCloseAtDue: true },
      { ...assignment("manual"), submissionClosed: true },
      {
        ...assignment("returned closed", now),
        autoCloseAtDue: true,
        submissions: [submission("RETURNED")],
      },
      {
        ...assignment("viewed", beforeJoining),
        submissions: [submission("DRAFT", 0)],
      },
      {
        ...assignment("withdrawn", beforeJoining),
        submissions: [submission("DRAFT")],
      },
      assignment("undated"),
      assignment("tomorrow", new Date(+now + 86400000)),
      assignment("late", new Date(+now - 1)),
    ]),
  ]);
  const { due, returned } = await getStudentOverview("mine", now);
  expect(returned).toEqual([]);
  expect(due.map((d) => [d.title, d.isOverdue, d.hasDraft])).toEqual([
    ["withdrawn", true, true],
    ["late", true, false],
    ["tomorrow", false, false],
    ["undated", false, false],
  ]);
});

it("keeps distinct timetable periods and excludes only the cancelled occurrence on the Thai day", async () => {
  const slot = {
    course,
    startTime: "09:00",
    endTime: "10:00",
    location: "ห้อง 2",
  };
  queries.timetableSlot.findMany.mockResolvedValue([
    slot,
    { ...slot, startTime: "11:00", endTime: "12:00" },
    { ...slot, course: { ...course, id: "second" } },
  ]);
  queries.session.findMany.mockResolvedValue([
    {
      courseOfferingId: course.id,
      scheduledStart: new Date("2026-01-05T02:00:00Z"),
    },
  ]);
  const { today } = await getStudentOverview("mine", now);
  expect(queries.timetableSlot.findMany.mock.lastCall![0].where).toEqual({
    dayOfWeek: 1,
    course: { archivedAt: null, enrollments: { some: member } },
  });
  expect(queries.session.findMany.mock.lastCall![0].where).toEqual({
    courseOfferingId: { in: [course.id, "second"] },
    cancelledAt: { not: null },
    scheduledStart: {
      gte: new Date("2026-01-04T17:00:00Z"),
      lt: new Date("2026-01-05T17:00:00Z"),
    },
  });
  expect(today).toMatchObject([
    { courseId: "second", className: "ม.1", startTime: "09:00" },
    { courseId: course.id, startTime: "11:00", endTime: "12:00" },
  ]);
  expect(today[0].slotId).not.toBe(today[1].slotId);
});

it("restricts recent published scores and their entries, keeping a real zero distinct from an empty score", async () => {
  const item = {
    id: "one",
    name: "ใบงาน",
    publishedAt: now,
    fullScore: 20,
    course,
  };
  queries.scoreItem.findMany.mockResolvedValue([
    { ...item, entries: [{ value: 0 }] },
    { ...item, id: "two", entries: [] },
  ]);
  const { recentScores } = await getStudentOverview("mine", now);
  const read = queries.scoreItem.findMany.mock.lastCall![0];
  expect(read.where).toEqual({
    course: { archivedAt: null, enrollments: { some: member } },
    publishedAt: { lte: now },
    OR: [{ assignment: null }, { assignment: live }],
  });
  expect(read.select.entries).toEqual({
    where: { enrollment: member },
    select: { value: true },
  });
  expect(read.orderBy).toEqual([{ publishedAt: "desc" }, { id: "asc" }]);
  expect(read.take).toBe(5);
  expect(recentScores.map((s) => [s.scoreItemId, s.value])).toEqual([
    ["one", 0],
    ["two", null],
  ]);
});
