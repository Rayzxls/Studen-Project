/** Dashboard reads are scoped to the authorized actor by the calling page. */
import { db } from "@/lib/db/client";
import { courseLearnerGroup } from "@/lib/course/display";
import { bangkokWeekday } from "./dates";
import { getStudentAttendanceRate } from "./attendance";
import { getStudentWork } from "./action-center";

export { getAdminStats, type AdminStats } from "./admin-metrics";
export { getTeacherStats, type TeacherStats } from "./submissions";

export interface StudentStats {
  courseCount: number;
  attendanceRate: number | null;
  /** Visible, open, unsent assignments. Returned work is a separate queue. */
  pendingAssignments: number;
}

export async function getStudentStats(
  studentUserId: string,
  now = new Date()
): Promise<StudentStats> {
  const [courseCount, attendanceRate, work] = await Promise.all([
    db.enrollment.count({
      where: {
        studentId: studentUserId,
        removedAt: null,
        course: { archivedAt: null },
      },
    }),
    getStudentAttendanceRate(studentUserId),
    getStudentWork(studentUserId, now),
  ]);
  return { courseCount, attendanceRate, pendingAssignments: work.due.length };
}

export interface TodayClass {
  /** CourseOffering id — link target for the row. */
  courseId: string;
  /** Stable key that drives the course identity colour. */
  courseVisualKey: string;
  /** Display name of the CourseOffering ("คณิตศาสตร์"). */
  courseName: string;
  /** Teacher-provided learner group label ("ม.4/2"). */
  className: string;
  /** "HH:mm" start. */
  startTime: string;
  /** "HH:mm" end. */
  endTime: string;
  /** Room / location free text. Optional. */
  location: string | null;
}

/**
 * Today's timetable rows for a teacher's active CourseOfferings.
 * Reads TimetableSlot only (no Session materialization required) —
 * the dashboard hero just shows the planned timetable for today regardless
 * of whether the teacher has opened a Session yet.
 *
 * Returns [] when there are no slots today.
 */
export async function getTeacherTodaySchedule(
  teacherUserId: string,
  now: Date = new Date()
): Promise<TodayClass[]> {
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
        },
      },
    },
  });

  return slots.map((s) => ({
    courseId: s.course.id,
    courseVisualKey: s.course.id,
    courseName: s.course.name,
    className: courseLearnerGroup(s.course) ?? "",
    startTime: s.startTime,
    endTime: s.endTime,
    location: s.location,
  }));
}

/**
 * Today's timetable rows for a student's active enrollments in the active
 * Term — same shape as the teacher variant so the UI consumer doesn't
 * branch on role.
 */
export async function getStudentTodaySchedule(
  studentUserId: string,
  now: Date = new Date()
): Promise<TodayClass[]> {
  const dayOfWeek = bangkokWeekday(now);

  const slots = await db.timetableSlot.findMany({
    where: {
      dayOfWeek,
      course: {
        archivedAt: null,
        enrollments: { some: { studentId: studentUserId, removedAt: null } },
      },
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
        },
      },
    },
  });

  return slots.map((s) => ({
    courseId: s.course.id,
    courseVisualKey: s.course.id,
    courseName: s.course.name,
    className: courseLearnerGroup(s.course) ?? "",
    startTime: s.startTime,
    endTime: s.endTime,
    location: s.location,
  }));
}
