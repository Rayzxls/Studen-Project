// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { Forbidden } from "@/lib/errors";
import {
  readStudentReport,
  studentReportCourses,
} from "@/lib/dashboard/student-reports";

const { role, list, member, read, grade, review, enabled } = vi.hoisted(() => ({
  role: vi.fn(),
  list: vi.fn(),
  member: vi.fn(),
  read: vi.fn(),
  grade: vi.fn(),
  review: vi.fn(),
  enabled: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: role }));
vi.mock("@/lib/scoring/grade-service", () => ({
  studentGrade: grade,
  gradesEnabled: enabled,
}));
vi.mock("@/lib/scoring/legacy", () => ({ ownReview: review }));
vi.mock("@/lib/db/client", () => ({
  db: {
    enrollment: { findMany: list },
    $transaction: (fn: (tx: unknown) => unknown) =>
      fn({
        enrollment: { findFirst: member },
        courseOffering: { findUniqueOrThrow: read },
      }),
  },
}));

const now = new Date("2026-09-30T00:15:00+07:00");
const membership = {
  studentId: "self", // dependency-gate-allow(student-id-symbol-review): Enrollment FK to the session User.id
  removedAt: null,
  student: {
    anonymized: false,
    user: {
      role: "STUDENT",
      accountStatus: "ACTIVE",
      isActive: true,
      deletedAt: null,
      sessionVersion: 3,
    },
  },
};
const own = { ...membership, courseOfferingId: "c" };

function fixture() {
  return {
    id: "internal-enrollment",
    enrolledAt: new Date("2026-09-02T05:00:00Z"),
    student: { firstName: "private", lastName: "private" },
    course: {
      id: "c",
      name: "คณิตศาสตร์",
      archivedAt: null,
      assignments: [
        "SUBMITTED",
        "LATE_SUBMITTED",
        "RETURNED",
        "DRAFT",
        null,
      ].map((status, i) => ({
        id: String(i),
        title: "งาน " + i,
        dueAt: new Date(
          i === 4 ? "2026-09-01T07:00:00Z" : "2026-09-20T07:00:00Z"
        ),
        submissions: status
          ? [
              {
                enrollmentId: "internal-enrollment",
                status,
                _count: { versions: 2 },
                versions: [{ submittedAt: now, isLate: i === 1 }],
              },
            ]
          : [],
      })),
      sessions: ["PRESENT", "PRESENT", "LATE", "EXCUSED", "ABSENT", null].map(
        (status, i) => ({
          id: String(i),
          scheduledStart: now,
          records: status ? [{ status }] : [],
        })
      ),
      scoreItems: [
        {
          id: "exam",
          name: "สอบ",
          fullScore: 50,
          publishedAt: now,
          entries: [{ value: 40 }],
        },
      ],
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  role.mockResolvedValue({ user: { id: "self", sessionVersion: 3 } });
  setCourse(fixture());
  enabled.mockReturnValue(true);
  grade.mockResolvedValue({ state: "PENDING", grade: null });
});

function setCourse(
  row: ReturnType<typeof fixture>,
  archivedAt: Date | null = null
) {
  const { assignments, sessions, scoreItems, ...meta } = row.course;
  member.mockResolvedValue({ ...row, course: { ...meta, archivedAt } });
  read.mockResolvedValue({ assignments, sessions, scoreItems });
}

it("checks role before reading either surface; no query for a different identity", async () => {
  role.mockRejectedValue(new Forbidden());
  await expect(studentReportCourses()).rejects.toThrow(Forbidden);
  await expect(readStudentReport("c")).rejects.toThrow(Forbidden);
  expect(role).toHaveBeenCalledWith(["STUDENT"]);
  expect(member).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});

it("shows active courses before archives; no roster, student profile or grade in the picker", async () => {
  const a = { id: "a", name: "ก", archivedAt: now },
    b = { id: "b", name: "ข", archivedAt: null };
  list.mockResolvedValue([{ course: a }, { course: b }]);
  expect(await studentReportCourses()).toEqual([b, a]);
  expect(list.mock.calls[0][0].where).toEqual(membership);
  expect(
    Object.keys(list.mock.calls[0][0].select.course.select).sort()
  ).toEqual([
    "academicPeriodLabel",
    "archivedAt",
    "id",
    "learnerGroupLabel",
    "name",
    "subjectCode",
  ]);
  expect(grade).not.toHaveBeenCalled();
});

it("T09: refuses inaccessible courses before reading any grade history", async () => {
  member.mockResolvedValue(null);
  expect(await readStudentReport("c")).toBeNull();
  expect(member.mock.calls[0][0].where).toEqual(own);
  expect(read).not.toHaveBeenCalled();
  expect(grade).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
});

it("T07: keeps all nested reads private and dates local; no preview, private keys or stale pairs", async () => {
  const report = await readStudentReport("c", undefined, now);
  expect(read.mock.calls[0][0].where).toEqual({ id: "c" });
  const query = read.mock.calls[0][0].select;
  const dates = {
    gte: new Date("2026-08-31T17:00:00Z"),
    lt: new Date("2026-09-30T17:00:00Z"),
  };
  expect(query.assignments.where).toMatchObject({
    dueAt: dates,
    cancelledAt: null,
    deletedAt: null,
    AND: [
      {
        draftedAt: null,
        OR: [{ publishAt: null }, { publishAt: { lte: now } }],
      },
    ],
  });
  expect(query.sessions.where).toEqual({
    cancelledAt: null,
    scheduledStart: dates,
  });
  expect(query.scoreItems.where).toMatchObject({
    publishedAt: { lte: now },
    OR: [
      { assignment: null },
      { assignment: { cancelledAt: null, deletedAt: null } },
    ],
  });
  for (const nested of [
    query.assignments.select.submissions,
    query.sessions.select.records,
    query.scoreItems.select.entries,
  ]) {
    expect(nested.where).toEqual({ enrollmentId: "internal-enrollment" });
  }
  expect(query.assignments.select.submissions.select.versions).toMatchObject({
    orderBy: { versionNumber: "desc" },
    take: 1,
  });
  expect(grade).toHaveBeenCalledWith(expect.anything(), "c", "self");
  expect(report?.submissions).toMatchObject({
    required: 4,
    submitted: 3,
    pendingReview: 2,
    submitRate: 75,
  });
  expect(report?.submissions.rows).toHaveLength(4);
  expect(report?.submissions.rows[3]).toMatchObject({
    status: "DRAFT",
    isOverdue: true,
  });
  expect(report?.attendance).toMatchObject({
    attended: 3,
    marked: 5,
    roundedRate: 60,
    totalSessions: 6,
    notMarkedYet: 1,
  });
  expect(report?.attendance.rows.at(-1)?.status).toBe("UNCHECKED");
  expect(report?.scores).toMatchObject({
    earned: 40,
    possible: 50,
    percent: 80,
    grade: null,
    state: "unpublished",
  });
  expect(JSON.stringify(report)).not.toMatch(
    /private|internal-enrollment|firstName|enrollmentId|preview|policy|identifier/
  );
});

it("rejects reversed dates without reading data and limits undated-only to work", async () => {
  await expect(
    readStudentReport("c", {
      preset: "custom",
      from: "2026-09-30",
      to: "2026-09-01",
    })
  ).rejects.toThrow("reversed_dashboard_range");
  expect(member).not.toHaveBeenCalled();
  await readStudentReport("c", { preset: "7d" }, now, true);
  const query = read.mock.calls[0][0].select;
  expect(query.assignments.where.dueAt).toBeNull();
  expect(query.sessions.where.scheduledStart.gte).toEqual(
    new Date("2026-09-23T17:00:00Z")
  );
  const report = await readStudentReport("c", { preset: "all" });
  expect(report?.range).toBeNull();
  expect(read.mock.calls[1][0].select.assignments.where.dueAt).toBeUndefined();
});

it("retains published zero, differentiates blank marks and keeps archived official grades instead of regrading", async () => {
  const row = fixture();
  row.course.scoreItems[0].entries[0].value = 0;
  row.course.scoreItems.push({
    id: "empty",
    name: "ทดสอบ",
    fullScore: 10,
    publishedAt: now,
    entries: [],
  });
  setCourse(row);
  grade.mockResolvedValueOnce({ state: "PUBLISHED", grade: 0 });
  expect((await readStudentReport("c"))?.scores).toMatchObject({
    earned: 0,
    possible: 60,
    grade: 0,
    state: "published",
    rows: [{ value: 0 }, { value: null }],
  });
  setCourse(fixture(), now);
  grade.mockResolvedValue({ state: "PUBLISHED", grade: 3 });
  expect(
    (await readStudentReport("c", { preset: "all" }, new Date(+now + 1)))
      ?.scores
  ).toMatchObject({
    earned: 40,
    possible: 50,
    percent: 80,
    grade: 3,
    state: "published",
  });
  const query = read.mock.calls[1][0].select;
  expect(query.assignments.where.AND[0].OR[1].publishAt.lte).toEqual(now);
  expect(query.scoreItems.where.publishedAt.lte).toEqual(now);
  expect(
    query.scoreItems.where.OR[1].assignment.AND[0].OR[1].publishAt.lte
  ).toEqual(now);
});

it("distinguishes no data and no published grade from a real zero", async () => {
  enabled.mockReturnValue(false);
  expect((await readStudentReport("c"))?.scores.grade).toBeNull();
  expect(grade).not.toHaveBeenCalled();
  const row = fixture();
  row.course.sessions = [];
  row.course.assignments = [];
  row.course.scoreItems = [];
  setCourse(row);
  expect(await readStudentReport("c")).toMatchObject({
    submissions: { required: 0, submitRate: null },
    attendance: { marked: 0, attendanceRate: null },
    scores: {
      earned: null,
      possible: null,
      percent: null,
      grade: null,
      rows: [],
    },
  });
});

it("withdrawal, missing proof and protected prior totals do not expose calculated grades", async () => {
  grade.mockResolvedValueOnce({ state: "WITHDRAWN", grade: 4 });
  expect((await readStudentReport("c"))?.scores).toMatchObject({
    state: "withdrawn",
    grade: null,
  });
  grade.mockResolvedValue({ state: "PUBLISHED", grade: 4, reviewing: true });
  review.mockResolvedValueOnce({
    pending: true,
    original: { needsProof: true },
  });
  expect((await readStudentReport("c"))?.scores).toMatchObject({
    state: "reviewing",
    grade: null,
    earned: null,
    possible: null,
    percent: null,
    rows: [],
  });
  review.mockResolvedValueOnce({
    pending: true,
    original: { removed: "former", earned: 18, possible: 20 },
  });
  expect((await readStudentReport("c"))?.scores).toMatchObject({
    state: "reviewing",
    grade: null,
    earned: 18,
    possible: 20,
    percent: 90,
    rows: [],
  });
});
