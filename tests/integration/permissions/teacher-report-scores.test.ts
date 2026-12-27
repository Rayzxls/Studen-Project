// @vitest-environment node
import { expect, it, vi } from "vitest";
import { getTeacherScoreReport } from "@/lib/dashboard/teacher-scores";
import { db } from "@/lib/db/client";
import { enrollStudent, setupTestCourse } from "./_fixtures";

const guard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/guards", () => ({ requireRole: guard }));

it("T06/T09: an archived class is readable only by its teacher; history, draft scores and notes stay out of the report", async () => {
  const ctx = await setupTestCourse();
  const { courseOfferingId, teacherUserId, studentUserId, otherStudentUserId } =
    ctx;
  try {
    vi.stubEnv("GRADE_PUBLICATION_ENABLED", "true");
    const current = await enrollStudent(courseOfferingId, studentUserId);
    const former = await enrollStudent(courseOfferingId, otherStudentUserId);
    const now = new Date();
    for (const publishedAt of [now, null]) {
      await db.scoreItem.create({
        data: {
          courseOfferingId,
          name: publishedAt ? "ข้อสอบ" : "draft-title",
          fullScore: 50,
          publishedAt,
          entries: {
            create: [current, former].map(({ id }) => ({
              enrollmentId: id,
              markedById: teacherUserId,
              value: 40,
              note: "private-note",
            })),
          },
        },
      });
    }
    await db.enrollment.update({
      where: { id: former.id },
      data: { removedAt: now },
    });
    await db.courseOffering.update({
      where: { id: courseOfferingId },
      data: { archivedAt: now },
    });

    guard.mockResolvedValueOnce({ user: { id: ctx.otherTeacherUserId } });
    expect(await getTeacherScoreReport(courseOfferingId)).toBeNull();
    guard.mockResolvedValueOnce({ user: { id: teacherUserId } });
    const report = await getTeacherScoreReport(courseOfferingId);
    expect(report).toMatchObject({
      published: false,
      drafts: 1,
      official: { active: 1, graded: 0, excluded: 1 },
      rows: [
        {
          enrollmentId: current.id,
          marks: [40],
          earned: 40,
          possible: 50,
          percent: 80,
          previewGrade: 4,
          grade: null,
        },
      ],
    });
    expect(JSON.stringify(report)).not.toMatch(/draft-title|private-note/);
  } finally {
    vi.unstubAllEnvs();
    await ctx.cleanup();
  }
}, 30000);
