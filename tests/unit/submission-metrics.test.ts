import { expect, it } from "vitest";
import type { SubmissionStatus } from "@prisma/client";
import {
  submissionSnapshot,
  summarizeSubmissions,
} from "@/lib/dashboard/submission-metrics";

const enrolledAt = new Date("2026-01-01T00:00:00Z");
const members = [{ id: "current", enrolledAt }];
function submission(status: SubmissionStatus, versions = 1) {
  return { enrollmentId: "current", status, _count: { versions } };
}
function assignment(id: string, status: SubmissionStatus, versions = 1) {
  return {
    id,
    title: id,
    dueAt: null,
    submissions: [submission(status, versions)],
  };
}

const work = [
  assignment("on time", "SUBMITTED", 2),
  assignment("late", "LATE_SUBMITTED"),
  assignment("returned", "RETURNED"),
  assignment("withdrawn", "DRAFT"),
];

it("counts each assignment/member pair once, including returned but not withdrawn work (T04)", () => {
  expect(summarizeSubmissions(members, work)).toMatchObject({
    required: 4,
    submitted: 3,
    pendingReview: 2,
    submitRate: 75,
    byStatus: { SUBMITTED: 1, LATE_SUBMITTED: 1, RETURNED: 1, DRAFT: 1 },
    queue: [
      { assignmentId: "on time", pendingCount: 1 },
      { assignmentId: "late", pendingCount: 1 },
    ],
  });
});

it("skips foreign members and work due before joining unless a real submission exists", () => {
  const beforeJoin = new Date(+enrolledAt - 1);
  const assignments = [
    { ...assignment("old", "DRAFT", 0), dueAt: beforeJoin },
    { ...assignment("old withdrawn", "DRAFT"), dueAt: beforeJoin },
    { ...assignment("old graded", "GRADED"), dueAt: beforeJoin },
    {
      id: "at join",
      title: "at join",
      dueAt: enrolledAt,
      submissions: [{ ...submission("SUBMITTED"), enrollmentId: "former" }],
    },
  ];
  expect(summarizeSubmissions(members, assignments)).toMatchObject({
    required: 3,
    submitted: 1,
    pendingReview: 0,
    submitRate: 33,
    byStatus: { NOT_SUBMITTED: 1, DRAFT: 1, GRADED: 1 },
  });
  expect(summarizeSubmissions([], assignments).submitRate).toBeNull();
});

it("filters status without changing the base, using latest version lateness and only flagging overdue drafts/missing work", () => {
  const roster = [
    { ...members[0], student: { firstName: "นิด", lastName: "ดี" } },
  ];
  const now = new Date(+enrolledAt + 1000);
  const assignments = work.map((a) => ({
    ...a,
    dueAt: enrolledAt,
    submissions: a.submissions.map((s) => ({
      ...s,
      versions: [{ submittedAt: now, isLate: s.status === "RETURNED" }],
    })),
  }));
  const filtered = submissionSnapshot(roster, assignments, now, "RETURNED");
  expect(filtered).toMatchObject({
    required: 4,
    matched: 1,
    submitRate: 75,
    rows: [
      { status: "RETURNED", submittedAt: now, isLate: true, isOverdue: false },
    ],
  });
  expect(
    submissionSnapshot(roster, assignments, now).rows.map((r) => r.isOverdue)
  ).toEqual([false, false, false, true]);
});

it("keeps summary and detail equal for missing rows, including due now, future and undated work", () => {
  const now = new Date(+enrolledAt + 1000);
  const roster = [now, enrolledAt, now].map((date, i) => ({
    id: String(i),
    enrolledAt: date,
    student: { firstName: "ก", lastName: "ข" },
  }));
  const assignments = [enrolledAt, now, new Date(+now + 1), null].map(
    (dueAt, i) => ({
      id: String(i),
      title: "work",
      dueAt,
      submissions: [],
    })
  );
  const result = submissionSnapshot(roster, assignments, now);
  expect(result).toMatchObject({
    required: 10,
    matched: 10,
    submitRate: 0,
    byStatus: { NOT_SUBMITTED: 10 },
  });
  expect(result.rows.filter((r) => r.isOverdue)).toMatchObject([
    { enrollmentId: "1", submittedAt: null, isLate: null },
  ]);
});
