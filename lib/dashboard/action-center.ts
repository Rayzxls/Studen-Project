/**
 * Dashboard Action Center reads — Phase 11 dashboard reshape.
 *
 * Answers each role's first question of the day in one Server Component
 * pass:
 *   Student — "วันนี้ต้องจัดการอะไร" (returned work, due work, fresh scores)
 *   Teacher — "ห้องไหนต้องดูแลตอนนี้" (review queue, attendance today,
 *             class health)
 *
 * Same posture as `lib/dashboard/queries.ts`: authorization lives in the
 * caller (the dashboard page resolves the session + role first); every
 * query here is scoped to the actor's own enrollments / own CourseOfferings
 * so nothing widens visibility beyond what the role already sees.
 */

import { db } from "@/lib/db/client";
import { attendanceSessions } from "@/lib/attendance/queries";
import { bangkokDateTimeToUtc } from "@/lib/attendance/format";
import { checkSubmissionWindow } from "@/lib/assignment/status";
import { teacherOverview } from "./submissions";
import { studentMembership } from "./membership";
import { requiredPair } from "./submission-metrics";
import { bangkokDayKey, bangkokWeekday, bangkokRange } from "./dates";
import { courseLearnerGroup } from "@/lib/course/display";
import { studentAssignment } from "@/lib/publishing/visibility";

// ─────────────────────────────────────────────────────────────
// Student — Action Center
// ─────────────────────────────────────────────────────────────

export interface StudentReturnedItem {
  assignmentId: string;
  courseId: string;
  courseName: string;
  title: string;
  dueAt: Date | null;
  /** Submission.updatedAt — when the RETURN landed (status write time). */
  returnedAt: Date;
}

export interface StudentDueItem {
  assignmentId: string;
  courseId: string;
  courseName: string;
  title: string;
  dueAt: Date | null;
  /** Includes work withdrawn to a draft after an earlier submission. */
  hasDraft: boolean;
  /** dueAt passed but the submission window is still open. */
  isOverdue: boolean;
}

export interface StudentRecentScore {
  scoreItemId: string;
  courseId: string;
  courseName: string;
  itemName: string;
  /** Own value — null when the teacher published the item without an entry. */
  value: number | null;
  fullScore: number;
  publishedAt: Date;
}

export interface StudentActionCenter {
  returned: StudentReturnedItem[];
  due: StudentDueItem[];
  recentScores: StudentRecentScore[];
}

/** The KPI and the two previews use the same uncapped set of actionable work. */
export async function getStudentWork(studentUserId: string, now = new Date()) {
  const member = studentMembership(studentUserId);
  const memberships = await db.enrollment.findMany({
    where: { ...member, course: { archivedAt: null } },
    select: {
      id: true,
      enrolledAt: true,
      course: {
        select: {
          id: true,
          name: true,
          assignments: {
            where: {
              ...studentAssignment(now),
              submissionClosed: false,
              submissions: {
                none: {
                  enrollment: member,
                  status: { in: ["SUBMITTED", "LATE_SUBMITTED", "GRADED"] },
                },
              },
            },
            select: {
              id: true,
              title: true,
              dueAt: true,
              autoCloseAtDue: true,
              submissionClosed: true,
              submissions: {
                where: { enrollment: member },
                select: {
                  enrollmentId: true,
                  updatedAt: true,
                  status: true,
                  _count: { select: { versions: true } },
                },
              },
            },
          },
        },
      },
    },
  });

  const returned: StudentReturnedItem[] = [];
  const due: StudentDueItem[] = [];
  for (const { id, course, enrolledAt } of memberships) {
    for (const a of course.assignments) {
      const work = a.submissions.find((s) => s.enrollmentId === id);
      if (
        !requiredPair(enrolledAt, a.dueAt, work) ||
        !checkSubmissionWindow({ ...a, now }).open
      )
        continue;
      const item = {
        assignmentId: a.id,
        courseId: course.id,
        courseName: course.name,
        title: a.title,
      };
      if (work?.status === "RETURNED") {
        returned.push({ ...item, dueAt: a.dueAt, returnedAt: work.updatedAt });
      } else {
        due.push({
          ...item,
          dueAt: a.dueAt,
          hasDraft: work?.status === "DRAFT",
          isOverdue: a.dueAt !== null && a.dueAt < now,
        });
      }
    }
  }
  returned.sort(
    (a, b) =>
      +b.returnedAt - +a.returnedAt ||
      a.assignmentId.localeCompare(b.assignmentId)
  );
  due.sort(
    (a, b) =>
      (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) ||
      a.assignmentId.localeCompare(b.assignmentId)
  );
  return { due, returned };
}

export async function getStudentActionCenter(
  studentUserId: string,
  now: Date = new Date()
): Promise<StudentActionCenter> {
  const member = studentMembership(studentUserId);
  const [work, scoreRows] = await Promise.all([
    getStudentWork(studentUserId, now),
    db.scoreItem.findMany({
      where: {
        course: { archivedAt: null, enrollments: { some: member } },
        publishedAt: { lte: now },
        OR: [{ assignment: null }, { assignment: studentAssignment(now) }],
      },
      orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
      take: 5,
      select: {
        id: true,
        name: true,
        fullScore: true,
        publishedAt: true,
        course: { select: { id: true, name: true } },
        entries: {
          where: { enrollment: member },
          select: { value: true },
        },
      },
    }),
  ]);
  return {
    // The dashboard and the course cards count these same lists. Limit a
    // visible preview in the UI only, not the underlying per-course totals.
    ...work,
    recentScores: scoreRows.map((it) => ({
      scoreItemId: it.id,
      courseId: it.course.id,
      courseName: it.course.name,
      itemName: it.name,
      value: it.entries[0]?.value ?? null,
      fullScore: it.fullScore,
      publishedAt: it.publishedAt as Date,
    })),
  };
}

// ─────────────────────────────────────────────────────────────
// Teacher — Review Queue
// ─────────────────────────────────────────────────────────────

export interface ReviewQueueItem {
  assignmentId: string;
  courseId: string;
  courseVisualKey: string;
  courseName: string;
  className: string;
  title: string;
  pendingCount: number;
}

/**
 * Assignments with submissions waiting in the review queue (SUBMITTED +
 * LATE_SUBMITTED), largest queue first. Links straight into the
 * Assignment Review Workspace.
 */
export async function getTeacherReviewQueue(
  teacherId: string,
  now?: Date
): Promise<ReviewQueueItem[]> {
  const { courses } = await teacherOverview(teacherId, now);
  return courses
    .flatMap((c) =>
      c.queue.map((item) => ({
        ...item,
        courseId: c.id,
        courseVisualKey: c.id,
        courseName: c.name,
        className: courseLearnerGroup(c) ?? "",
      }))
    )
    .sort(
      (a, b) =>
        b.pendingCount - a.pendingCount ||
        a.assignmentId.localeCompare(b.assignmentId)
    );
}

// ─────────────────────────────────────────────────────────────
// Teacher — Attendance today
// ─────────────────────────────────────────────────────────────

export type AttendanceTodayStatus = "NOT_OPENED" | "OPENED" | "MARKED";

export interface AttendanceTodayRow {
  courseId: string;
  courseVisualKey: string;
  courseName: string;
  className: string;
  startTime: string;
  endTime: string;
  location: string | null;
  /** NOT_OPENED = no Session materialised yet (lazy per ADR-0015). */
  status: AttendanceTodayStatus;
  markedCount: number;
  activeStudents: number;
}

/**
 * Today's timetable slots + whether a Session has been opened/marked for
 * that course today. Sessions are lazily materialised (ADR-0015), so
 * "no Session row" simply means the teacher hasn't opened the check-in
 * page yet — the CTA drives them there.
 */
export async function getTeacherAttendanceToday(
  teacherUserId: string,
  now: Date = new Date()
): Promise<AttendanceTodayRow[]> {
  const dayOfWeek = bangkokWeekday(now);

  const slots = await db.timetableSlot.findMany({
    where: {
      dayOfWeek,
      course: { teacherId: teacherUserId, archivedAt: null },
    },
    orderBy: { startTime: "asc" },
    select: {
      startTime: true,
      endTime: true,
      location: true,
      course: {
        select: {
          id: true,
          name: true,
          learnerGroupLabel: true,
          _count: { select: { enrollments: { where: { removedAt: null } } } },
        },
      },
    },
  });
  if (slots.length === 0) return [];

  const sessions = await db.session.findMany({
    where: {
      courseOfferingId: { in: slots.map((s) => s.course.id) },
      ...attendanceSessions(bangkokRange({ preset: "today" }, now)),
    },
    select: {
      courseOfferingId: true,
      scheduledStart: true,
      _count: {
        select: { records: { where: { enrollment: { removedAt: null } } } },
      },
    },
  });
  // Session is unique by (courseOfferingId, scheduledStart), not course/day.
  const day = bangkokDayKey(now);
  const sessionByStart = new Map(
    sessions.map((s) => [
      s.courseOfferingId + ":" + s.scheduledStart.getTime(),
      s._count.records,
    ])
  );

  return slots.map((s) => {
    const key =
      s.course.id + ":" + bangkokDateTimeToUtc(day, s.startTime).getTime();
    const hasSession = sessionByStart.has(key);
    const markedCount = sessionByStart.get(key) ?? 0;
    return {
      courseId: s.course.id,
      courseVisualKey: s.course.id,
      courseName: s.course.name,
      className: courseLearnerGroup(s.course) ?? "",
      startTime: s.startTime,
      endTime: s.endTime,
      location: s.location,
      status: !hasSession
        ? "NOT_OPENED"
        : markedCount === 0
          ? "OPENED"
          : "MARKED",
      markedCount,
      activeStudents: s.course._count.enrollments,
    };
  });
}

// ─────────────────────────────────────────────────────────────
// Teacher — Class health
// ─────────────────────────────────────────────────────────────

export interface ClassHealthRow {
  courseId: string;
  courseVisualKey: string;
  courseName: string;
  className: string;
  academicPeriodLabel: string | null;
  activeStudents: number;
  /** Submissions sitting in the review queue for this course. */
  pendingReview: number;
  /** ScoreItems still in draft (not published to students). */
  draftScoreItems: number;
  /** % of required pairs submitted; null when no work is required. */
  submitRate: number | null;
}

export async function getTeacherClassHealth(
  teacherId: string,
  now?: Date
): Promise<ClassHealthRow[]> {
  const { courses } = await teacherOverview(teacherId, now);
  return courses.map((c) => ({
    courseId: c.id,
    courseVisualKey: c.id,
    courseName: c.name,
    className: courseLearnerGroup(c) ?? "",
    academicPeriodLabel: c.academicPeriodLabel?.trim() || null,
    activeStudents: c.activeStudents,
    pendingReview: c.pendingReview,
    draftScoreItems: c.draftScoreItems,
    submitRate: c.submitRate,
  }));
}
