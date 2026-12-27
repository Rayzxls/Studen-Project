import "server-only";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { studentAssignment } from "@/lib/publishing/visibility";
import { getTeacherSubmissionSnapshot } from "./submissions";
import { getTeacherAttendanceReport } from "./teacher-attendance";
import { getTeacherScoreReport } from "./teacher-scores";
import { ExportLimit, snapshot as digest } from "./export-model";
import {
  attendanceLabels,
  gradeLabels,
  teacherPage,
  teacherRange,
  teacherRows,
  workFilterLabels,
  workFlags,
  workLabels,
  type ReportRecord,
  type TeacherQuery,
} from "./teacher-insights";

export async function teachingCourses(courseId?: string) {
  const { user } = await requireRole(["TEACHER"]);
  return db.courseOffering.findMany({
    where: { teacherId: user.id, id: courseId },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      subjectCode: true,
      learnerGroupLabel: true,
      academicPeriodLabel: true,
      archivedAt: true,
    },
  });
}
export type TeachingCourse = Awaited<
  ReturnType<typeof teachingCourses>
>[number];

export async function readTeacherInsights(
  q: TeacherQuery,
  now = new Date(),
  exportLimit?: number
) {
  const { user } = await requireRole(["TEACHER"]);
  const courseId = q.course;
  if (!courseId) return null;
  const range = teacherRange(q, now);

  // Hash every matching record, including rows outside the visible page.
  // Only retain the current page for the screen; never sign a truncated export.
  function reportRows<T extends ReportRecord & { row: unknown }>(rows: T[]) {
    const all = teacherRows(rows, q, true);
    if (exportLimit !== undefined && all.total > exportLimit)
      throw new ExportLimit();
    const version = digest([
      user.id,
      { ...q, page: 1 },
      range,
      all.rows.map((entry) => entry.row),
    ]);
    const page = exportLimit === undefined ? teacherPage(all.rows, q) : all;
    return { ...page, version };
  }

  if (q.report === "scores") {
    const data = await getTeacherScoreReport(courseId);
    if (!data) return null;
    const { rows, ...stats } = data;
    const page = reportRows(
      rows.map((row) => ({
        id: row.enrollmentId,
        search: row.name,
        status: row.state,
        flags: row.grade === null ? [] : ["grade:" + row.grade],
        values: {
          name: row.name,
          earned: row.earned,
          percent: row.percent,
          grade: row.grade ?? row.previewGrade,
          status: gradeLabels[row.state],
        },
        row,
      }))
    );
    return { kind: "scores", stats, page } as const;
  }
  if (q.report === "attendance") {
    const data = await getTeacherAttendanceReport(courseId, range);
    if (!data) return null;
    const { rows, ...stats } = data;
    const page = reportRows(
      rows.map((row) => ({
        id: row.id,
        search: row.name,
        status: row.status,
        values: {
          name: row.name,
          start: +row.startsAt,
          status: attendanceLabels[row.status],
        },
        row,
      }))
    );
    return { kind: "attendance", stats, page } as const;
  }
  const assignments = await db.assignment.findMany({
    where: {
      ...studentAssignment(now),
      courseOfferingId: courseId,
      course: { teacherId: user.id },
    },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true },
  });
  if (q.assignment && !assignments.some((a) => a.id === q.assignment))
    return null;
  const snapshot = await getTeacherSubmissionSnapshot(
    user.id,
    courseId,
    { assignmentId: q.assignment, due: q.period === "none" ? "none" : range },
    now
  );
  if (!snapshot) return null;
  const { rows, ...stats } = snapshot;
  const page = reportRows(
    rows.map((row) => {
      const name = [row.firstName, row.lastName].join(" ").trim();
      return {
        id: row.enrollmentId + ":" + row.assignmentId,
        search: name + " " + row.title,
        status: row.status,
        flags: workFlags(row),
        values: {
          name,
          title: row.title,
          due: row.dueAt?.getTime() ?? null,
          submitted: row.submittedAt?.getTime() ?? null,
          status: workLabels[row.status],
          late: row.isLate === null ? null : Number(row.isLate),
        },
        row,
      };
    })
  );
  return { kind: "submissions", stats, page, assignments } as const;
}
export type TeacherReport = NonNullable<
  Awaited<ReturnType<typeof readTeacherInsights>>
>;

export function teacherLabels(data: TeacherReport): Record<string, string> {
  if (data.kind === "attendance") return attendanceLabels;
  if (data.kind === "submissions") return workFilterLabels;
  return {
    ...gradeLabels,
    ...Object.fromEntries(
      data.stats.official.distribution.map((g) => [
        "grade:" + g.grade,
        "เกรด " + g.grade + " (ประกาศแล้ว)",
      ])
    ),
  };
}
