import "server-only";
import { cache } from "react";
import type { SubmissionStatus } from "@prisma/client";
import { db } from "@/lib/db/client";
import {
  activeScoreItem,
  studentAssignment,
} from "@/lib/publishing/visibility";
import { slotMinutes, type DateRange } from "./dates";
import { studentMembership } from "./membership";
import { submissionSnapshot, summarizeSubmissions } from "./submission-metrics";

export interface TeacherStats {
  courseCount: number;
  /** Distinct students, even when enrolled in several courses. */
  studentCount: number;
  enrollmentCount: number;
  /** Includes assignments without a score item. */
  ungradedSubmissions: number;
  weeklyTeachingMinutes: number;
}

const submissionFields = {
  enrollmentId: true,
  status: true,
  _count: { select: { versions: true } },
} as const;

/** Use the signed-in account's User.id. Closed work still belongs in the
 * history; unlike the action center this has no submission-window filter. */
export async function getStudentSubmissionStats(
  studentUserId: string,
  now = new Date()
) {
  const membership = studentMembership(studentUserId);
  const enrollments = await db.enrollment.findMany({
    where: { ...membership, course: { archivedAt: null } },
    orderBy: [{ course: { name: "asc" } }, { courseOfferingId: "asc" }],
    select: {
      id: true,
      enrolledAt: true,
      course: {
        select: {
          id: true,
          name: true,
          assignments: {
            where: studentAssignment(now),
            select: {
              id: true,
              title: true,
              dueAt: true,
              submissions: {
                where: { enrollment: membership },
                select: submissionFields,
              },
            },
          },
        },
      },
    },
  });
  return enrollments.map(({ course, ...member }) => {
    const { required, submitted, submitRate, byStatus } = summarizeSubmissions(
      [member],
      course.assignments
    );
    return {
      courseId: course.id,
      courseName: course.name,
      required,
      submitted,
      submitRate,
      byStatus,
    };
  });
}

// React's request-local cache shares the exact same read between the hero,
// review queue and health cards. No work grid, version history or student names.
export const teacherOverview = cache(
  async (teacherId: string, now = new Date()) => {
    const courses = await db.courseOffering.findMany({
      where: { teacherId, archivedAt: null },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        learnerGroupLabel: true,
        academicPeriodLabel: true,
        timetableSlots: { select: { startTime: true, endTime: true } },
        _count: {
          select: {
            scoreItems: { where: { ...activeScoreItem, publishedAt: null } },
          },
        },
        enrollments: {
          where: { removedAt: null },
          select: {
            id: true,
            studentId: true, // dependency-gate-allow(student-id-symbol-review): enrollment account FK for distinct head count
            enrolledAt: true,
          },
        },
        assignments: {
          where: studentAssignment(now),
          select: {
            id: true,
            title: true,
            dueAt: true,
            submissions: {
              where: { enrollment: { removedAt: null } },
              select: submissionFields,
            },
          },
        },
      },
    });
    const students = new Set<string>();
    const stats: TeacherStats = {
      courseCount: courses.length,
      enrollmentCount: 0,
      studentCount: 0,
      ungradedSubmissions: 0,
      weeklyTeachingMinutes: 0,
    };
    const summaries = courses.map(
      ({ enrollments, assignments, timetableSlots, _count, ...course }) => {
        const metrics = summarizeSubmissions(enrollments, assignments);
        for (const member of enrollments) {
          students.add(member.studentId); // dependency-gate-allow(student-id-symbol-review): count each internal User.id once across courses
        }
        for (const slot of timetableSlots) {
          stats.weeklyTeachingMinutes += slotMinutes(
            slot.startTime,
            slot.endTime
          );
        }
        stats.enrollmentCount += enrollments.length;
        stats.ungradedSubmissions += metrics.pendingReview;
        return {
          ...course,
          ...metrics,
          activeStudents: enrollments.length,
          draftScoreItems: _count.scoreItems,
        };
      }
    );
    stats.studentCount = students.size;
    return { stats, courses: summaries };
  }
);

export async function getTeacherStats(
  teacherId: string,
  now?: Date
): Promise<TeacherStats> {
  return (await teacherOverview(teacherId, now)).stats;
}

export interface SubmissionFilters {
  assignmentId?: string;
  /** No filter includes undated assignments; "none" selects only those. */
  due?: DateRange | "none" | null;
  status?: SubmissionStatus;
}

/** One owned course, including archived courses when explicitly selected.
 * Caller authorizes the teacher; the read never accepts a free-standing assignment ID. */
export async function getTeacherSubmissionSnapshot(
  teacherId: string,
  courseId: string,
  filters: SubmissionFilters = {},
  now = new Date()
) {
  const { due } = filters;
  const course = await db.courseOffering.findUnique({
    where: { id: courseId, teacherId },
    select: {
      id: true,
      name: true,
      archivedAt: true,
      enrollments: {
        where: { removedAt: null },
        orderBy: { id: "asc" },
        select: {
          id: true,
          enrolledAt: true,
          student: { select: { firstName: true, lastName: true } },
        },
      },
      assignments: {
        where: {
          ...studentAssignment(now),
          id: filters.assignmentId,
          dueAt:
            due === "none"
              ? null
              : due
                ? { gte: due.from, lt: due.toExclusive }
                : undefined,
        },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          title: true,
          dueAt: true,
          submissions: {
            where: {
              enrollment: { removedAt: null, courseOfferingId: courseId },
            },
            select: {
              ...submissionFields,
              id: true,
              versions: {
                orderBy: { versionNumber: "desc" },
                take: 1,
                select: { submittedAt: true, isLate: true },
              },
            },
          },
        },
      },
    },
  });
  if (!course) return null;
  const { enrollments, assignments, ...metadata } = course;
  return {
    course: metadata,
    ...submissionSnapshot(enrollments, assignments, now, filters.status),
  };
}
