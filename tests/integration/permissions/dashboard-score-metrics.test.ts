// @vitest-environment node
import { it, expect } from "vitest";
import { db } from "@/lib/db/client";
import { courseScoreMetrics } from "@/lib/dashboard/scores";
import { getTeacherClassHealth } from "@/lib/dashboard/action-center";
import {
  listStudentLearningResults,
  getScoreboardForTeacher,
} from "@/lib/scoring/queries";
import { buildTeacherScoreCsv } from "@/lib/report/teacher-course";
import { setupTestCourse, enrollStudent } from "./_fixtures";

it("T06: only live published marks enter teacher CSV and personal results; cancelled drafts do not count", async () => {
  const ctx = await setupTestCourse();
  const { courseOfferingId, teacherUserId, studentUserId } = ctx;
  try {
    const member = await enrollStudent(courseOfferingId, studentUserId);
    const now = new Date();
    for (const name of ["visible", "draft", "deleted", "cancelled draft"]) {
      const item = await db.scoreItem.create({
        data: {
          courseOfferingId,
          name,
          fullScore: 50,
          publishedAt: name.includes("draft") ? null : now,
          entries: {
            create: {
              enrollmentId: member.id,
              markedById: teacherUserId,
              value: 40,
            },
          },
        },
      });
      if (name === "deleted" || name === "cancelled draft")
        await db.assignment.create({
          data: {
            courseOfferingId,
            title: name,
            description: "",
            createdById: teacherUserId,
            scoreItemId: item.id,
            ...(name === "deleted" ? { deletedAt: now } : { cancelledAt: now }),
          },
        });
    }
    const board = await getScoreboardForTeacher(
      courseOfferingId,
      teacherUserId
    );
    expect(board.items).toHaveLength(2);
    expect(buildTeacherScoreCsv(board)).toContain('"40","50","80.00"');
    const [row] = await listStudentLearningResults(studentUserId);
    expect(courseScoreMetrics(row)).toMatchObject({
      earned: 40,
      possible: 50,
      percent: 80,
      grade: null,
      totalItems: 2,
    });
    expect(row.entries).toHaveLength(1); // No draft score values sent to the learner.
    expect(
      (await getTeacherClassHealth(teacherUserId))[0].draftScoreItems
    ).toBe(1);
  } finally {
    await ctx.cleanup();
  }
}, 30000);
