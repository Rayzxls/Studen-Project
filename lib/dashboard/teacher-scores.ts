import "server-only";
import { requireRole } from "@/lib/auth/guards";
import { Forbidden, NotFound, Unauthorized } from "@/lib/errors";
import { gradeReport, roundingLabel } from "@/lib/report/grades";
import { DEFAULT_GRADE_THRESHOLDS } from "@/lib/scoring/constants";
import {
  readTeacherReport,
  type TeacherScoreboard,
} from "@/lib/scoring/queries";
import { courseScoreMetrics } from "./scores";

export type TeacherScoreRow = {
  enrollmentId: string;
  name: string;
  earned: number | null;
  possible: number | null;
  percent: number | null;
  gradePercent: number | null;
  grade: number | null;
  previewGrade: number | null;
  state: "published" | "preview" | "waiting" | "reviewing" | "none";
  marks: (number | null)[];
  missing: number;
  rounding: string;
};

function projectScores(board: TeacherScoreboard) {
  // Use exactly the same snapshot checks, preserved grades and policy as PDF/CSV.
  // A legacy deployment without publication metadata has no official grades.
  const report = board.gradeReport ? gradeReport(board) : null;
  const published = report?.published ?? false;
  const items = board.items
    .filter((item) => item.publishedAt !== null)
    .map(({ id, name, fullScore }) => ({ id, name, fullScore }));
  const results = new Map(
    report?.rows.map(({ person, result }) => [person.enrollmentId, result])
  );
  const rounding = report?.rounding ?? roundingLabel("NONE");

  const rows = board.rows
    .filter((person) => person.removedAt === null)
    .map((person): TeacherScoreRow => {
      const result = results.get(person.enrollmentId);
      const legacy = report
        ? null
        : courseScoreMetrics({
            items: board.items,
            entries: person.entries,
          });
      const held = person.waitingPolicy || person.reviewing;
      const grade = !held && published ? (result?.grade ?? null) : null;
      const previewGrade =
        !held && !published ? (result?.grade ?? legacy?.grade ?? null) : null;
      const entries = new Map(
        person.entries.map((e) => [e.scoreItemId, e.value])
      );
      const marks = items.map(({ id }) => entries.get(id) ?? null);
      return {
        enrollmentId: person.enrollmentId,
        name: [person.firstName, person.lastName].join(" ").trim(),
        earned: result?.earned ?? legacy?.earned ?? null,
        possible: result?.possible ?? legacy?.possible ?? null,
        percent: result?.rawPercent ?? legacy?.percent ?? null,
        gradePercent: result?.gradePercent ?? legacy?.percent ?? null,
        grade,
        previewGrade,
        state: person.waitingPolicy
          ? "waiting"
          : person.reviewing
            ? "reviewing"
            : grade !== null
              ? "published"
              : previewGrade !== null
                ? "preview"
                : "none",
        marks,
        missing: marks.filter((mark) => mark === null).length,
        rounding:
          grade !== null && person.preserved
            ? roundingLabel(person.preserved.policy.rounding)
            : rounding,
      };
    });

  return {
    rows,
    items,
    published,
    rounding,
    status: report?.status ?? "ยังไม่เปิดใช้ระบบประกาศเกรด",
    revision: report?.revision ?? "ยังไม่มีรุ่น",
    publishedAt: report?.publishedAt ?? "—",
    originalRounding: report?.originalRounding ?? null,
    drafts: board.items.length - items.length,
    official: report?.official ?? {
      active: rows.length,
      graded: 0,
      excluded: rows.length,
      distribution: DEFAULT_GRADE_THRESHOLDS.map(({ grade }) => ({
        grade,
        count: 0,
        percent: null,
      })),
    },
  };
}

export type TeacherScoreReport = ReturnType<typeof projectScores>;

/** Whole-course read. No assignment, date, status or pagination may affect a grade. */
export async function getTeacherScoreReport(
  courseId: string
): Promise<TeacherScoreReport | null> {
  try {
    const session = await requireRole(["TEACHER"]);
    // This repeatable-read query checks ownership even for archived courses.
    return projectScores(await readTeacherReport(courseId, session.user.id));
  } catch (error) {
    if (
      error instanceof Unauthorized ||
      error instanceof Forbidden ||
      error instanceof NotFound
    )
      return null;
    throw error;
  }
}
