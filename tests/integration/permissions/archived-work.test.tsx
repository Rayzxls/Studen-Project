import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { db } from "@/lib/db/client";
import { setupTestCourse, enrollStudent } from "./_fixtures";
import { archiveCourseOffering } from "@/lib/course/archive";
import { createAssignment } from "@/lib/assignment/assignment";
import { submitVersion } from "@/lib/assignment/submission";
import TeacherHistory from "@/app/teacher/courses/archived/page";
import StudentHistory from "@/app/student/courses/archived/page";
import StudentWork from "@/app/student/courses/[id]/assignments/[assignmentId]/page";
import TeacherWork from "@/app/teacher/courses/[id]/assignments/[assignmentId]/page";
import { ArchivedAssignments } from "@/components/assignment/archive";

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/components/layout/top-nav", () => ({ TopNav: () => null }));
vi.mock("@/components/layout/student-bottom-nav", () => ({
  StudentBottomNav: () => null,
}));
vi.mock("@/components/comment/comments-thread", () => ({
  CommentsThread: ({ readOnly }: { readOnly?: boolean }) =>
    readOnly ? null : <textarea />,
}));
vi.mock("@/components/assignment/review-panel", () => ({
  ReviewPanel: () => <form />,
}));
vi.mock("@/components/assignment/submit-version-form", () => ({
  SubmitVersionForm: () => <form />,
}));

it("opens an archive from either role without edits, extra drafts or peer access", async () => {
  const ctx = await setupTestCourse();
  try {
    const id = ctx.courseOfferingId;
    const teacher = { actorUserId: ctx.teacherUserId };
    await enrollStudent(id, ctx.studentUserId);
    await enrollStudent(id, ctx.otherStudentUserId);
    const work = await createAssignment(
      {
        courseOfferingId: id,
        title: "Homework history",
        description: "",
        allowText: true,
        allowLink: false,
        allowFile: false,
        isScored: true,
        fullScore: 10,
      },
      teacher
    );
    await submitVersion(
      {
        assignmentId: work.id,
        submissionId: "",
        textContent: "Original work",
        links: [],
        fileAttachmentIds: [],
      },
      { actorUserId: ctx.studentUserId }
    );
    await archiveCourseOffering({
      courseOfferingId: id,
      reason: "End of term",
      ...teacher,
    });
    const params = Promise.resolve({ id, assignmentId: work.id });
    const course = await db.courseOffering.findUniqueOrThrow({ where: { id } });
    for (const role of ["student", "teacher"] as const) {
      const isStudent = role === "student";
      auth.mockResolvedValue({
        user: {
          role: role.toUpperCase(),
          id: isStudent ? ctx.studentUserId : ctx.teacherUserId,
          sessionVersion: 0,
        },
      });
      const history = renderToStaticMarkup(
        await (isStudent ? StudentHistory() : TeacherHistory())
      );
      const path = "/" + role + "/courses/" + id + "/assignments";
      expect(history).toContain(path);
      const list = renderToStaticMarkup(
        await ArchivedAssignments({
          role,
          course: { ...course, archivedAt: course.archivedAt! },
        })
      );
      expect(list).toContain(path + "/" + work.id);
      const html = renderToStaticMarkup(
        await (isStudent
          ? StudentWork({ params })
          : TeacherWork({ params, searchParams: Promise.resolve({}) }))
      );
      expect(html).toContain("อ่านอย่างเดียว");
      expect(html).toContain("Original work");
      expect(html).not.toMatch(/<form|<textarea|ยืนยันคะแนน/);
    }
    auth.mockResolvedValue({
      user: { role: "STUDENT", id: ctx.otherStudentUserId, sessionVersion: 0 },
    });
    expect(renderToStaticMarkup(await StudentWork({ params }))).not.toContain(
      "Original work"
    );
    expect(
      await db.submission.count({ where: { assignmentId: work.id } })
    ).toBe(1);
  } finally {
    await ctx.cleanup();
  }
}, 90000);
