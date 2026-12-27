import "server-only";
import {
  attendanceSummary,
  emptyAttendanceCounts,
} from "@/lib/attendance/metrics";
import { attendanceSessions } from "@/lib/attendance/queries";
import { requireRole } from "@/lib/auth/guards";
import type { SessionUser } from "@/lib/auth/permissions";
import { db } from "@/lib/db/client";
import { studentAssignment } from "@/lib/publishing/visibility";
import { gradesEnabled, studentGrade } from "@/lib/scoring/grade-service";
import { ownReview } from "@/lib/scoring/legacy";
import { bangkokRange, type DashboardPeriod } from "./dates";
import { courseScoreMetrics } from "./scores";
import { submissionSnapshot } from "./submission-metrics";

const courseFields = {
  id: true,
  name: true,
  subjectCode: true,
  learnerGroupLabel: true,
  academicPeriodLabel: true,
  archivedAt: true,
} as const;

// The course picker and every deep link use the same active membership.
// Archived courses are read-only. Removed enrollments belong to Terms only.
function membership(user: SessionUser) {
  return {
    studentId: user.id, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to the signed-in User.id
    removedAt: null,
    student: {
      anonymized: false,
      user: {
        role: "STUDENT" as const,
        isActive: true,
        accountStatus: "ACTIVE" as const,
        deletedAt: null,
        sessionVersion: user.sessionVersion ?? 0,
      },
    },
  };
}

export async function studentReportCourses() {
  const { user } = await requireRole(["STUDENT"]);
  const rows = await db.enrollment.findMany({
    where: membership(user),
    select: { course: { select: courseFields } },
    orderBy: [{ course: { name: "asc" } }, { courseOfferingId: "asc" }],
  });
  return rows
    .map(({ course }) => course)
    .sort(
      (a, b) =>
        Number(!!a.archivedAt) - Number(!!b.archivedAt) ||
        a.name.localeCompare(b.name, "th") ||
        a.id.localeCompare(b.id)
    );
}

export type StudentReportCourse = Awaited<
  ReturnType<typeof studentReportCourses>
>[number];

/** One student's report, never a filtered copy of a teacher's report.
 * A single snapshot keeps marks, published grades and membership consistent.
 * The period applies to due dates and session starts, not course scores.
 */
export async function readStudentReport(
  courseId: string,
  period: DashboardPeriod = { preset: "30d" },
  now = new Date(),
  undatedOnly = false
) {
  const { user } = await requireRole(["STUDENT"]);
  if (!courseId) return null;
  const range = bangkokRange(period, now);
  const enrollment = { ...membership(user), courseOfferingId: courseId };
  return db.$transaction(
    async (tx) => {
      const member = await tx.enrollment.findFirst({
        where: enrollment,
        select: {
          id: true,
          enrolledAt: true,
          student: { select: { firstName: true, lastName: true } },
          course: { select: courseFields },
        },
      });
      if (!member) return null;
      const { course } = member;
      // An assignment scheduled after the course closed never became visible.
      const visibleAt =
        course.archivedAt && course.archivedAt < now ? course.archivedAt : now;
      const live = studentAssignment(visibleAt);
      const { assignments, sessions, scoreItems } =
        await tx.courseOffering.findUniqueOrThrow({
          where: { id: course.id },
          select: {
            assignments: {
              where: {
                ...live,
                dueAt: undatedOnly
                  ? null
                  : range
                    ? { gte: range.from, lt: range.toExclusive }
                    : undefined,
              },
              orderBy: [{ dueAt: "desc" }, { id: "asc" }],
              select: {
                id: true,
                title: true,
                dueAt: true,
                submissions: {
                  where: { enrollmentId: member.id },
                  select: {
                    enrollmentId: true,
                    status: true,
                    _count: { select: { versions: true } },
                    versions: {
                      orderBy: { versionNumber: "desc" },
                      take: 1,
                      select: { submittedAt: true, isLate: true },
                    },
                  },
                },
              },
            },
            sessions: {
              where: attendanceSessions(range),
              orderBy: [{ scheduledStart: "desc" }, { id: "asc" }],
              select: {
                id: true,
                scheduledStart: true,
                records: {
                  where: { enrollmentId: member.id },
                  select: { status: true },
                },
              },
            },
            scoreItems: {
              where: {
                publishedAt: { lte: visibleAt },
                OR: [{ assignment: null }, { assignment: live }],
              },
              orderBy: [{ position: "asc" }, { id: "asc" }],
              select: {
                id: true,
                name: true,
                fullScore: true,
                publishedAt: true,
                entries: {
                  where: { enrollmentId: member.id },
                  select: { value: true },
                },
              },
            },
          },
        });
      const work = submissionSnapshot([member], assignments, now);
      const counts = emptyAttendanceCounts();
      const attendanceRows = sessions.map(({ id, scheduledStart, records }) => {
        const mark = records[0];
        if (mark) counts[mark.status]++;
        return {
          id,
          startsAt: scheduledStart,
          status: mark ? mark.status : ("UNCHECKED" as const),
        };
      });

      const official = gradesEnabled()
        ? await studentGrade(tx, courseId, user.id)
        : null;
      // Do not substitute current marks for protected totals awaiting evidence.
      const review = official?.reviewing
        ? await ownReview(tx, courseId, user.id)
        : null;
      const original = review?.pending ? review.original : null;
      const historicalTotals = original?.needsProof
        ? null
        : original?.removed
          ? { earned: original.earned, possible: original.possible }
          : undefined;
      const scoreRows = scoreItems.flatMap(
        ({ id, name, fullScore, publishedAt, entries }) =>
          publishedAt
            ? [
                {
                  id,
                  title: name,
                  fullScore,
                  publishedAt,
                  value: entries[0]?.value ?? null,
                },
              ]
            : []
      );
      const { earned, possible, percent, grade } = courseScoreMetrics({
        items: scoreRows,
        entries: scoreRows.flatMap((item) =>
          item.value === null
            ? []
            : [{ scoreItemId: item.id, value: item.value }]
        ),
        historicalTotals,
        // Explicit null prevents the legacy fallback from exposing a simulated grade.
        officialGrade: official?.state === "PUBLISHED" ? official.grade : null,
        reviewing: official?.reviewing,
        waitingPolicy: official?.waitingPolicy,
      });
      const state =
        official?.reviewing || official?.waitingPolicy
          ? ("reviewing" as const)
          : official?.state === "WITHDRAWN"
            ? ("withdrawn" as const)
            : grade !== null
              ? ("published" as const)
              : ("unpublished" as const);
      return {
        course,
        range,
        submissions: {
          required: work.required,
          submitted: work.submitted,
          pendingReview: work.pendingReview,
          submitRate: work.submitRate,
          byStatus: work.byStatus,
          rows: work.rows.map(
            ({
              assignmentId,
              title,
              dueAt,
              status,
              submittedAt,
              isLate,
              isOverdue,
            }) => ({
              assignmentId,
              title,
              dueAt,
              status,
              submittedAt,
              isLate,
              isOverdue,
            })
          ),
        },
        attendance: {
          ...attendanceSummary(counts, sessions.length),
          totalSessions: sessions.length,
          rows: attendanceRows,
        },
        scores: {
          earned,
          possible,
          percent,
          grade,
          state,
          rows: historicalTotals === undefined ? scoreRows : [],
        },
      };
    },
    { isolationLevel: "RepeatableRead" }
  );
}

export type StudentReport = NonNullable<
  Awaited<ReturnType<typeof readStudentReport>>
>;
