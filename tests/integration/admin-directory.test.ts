// @vitest-environment node
import { it, expect } from "vitest";
import { setupTestCourse } from "./permissions/_fixtures";
import { listDirectory, directoryParams } from "@/lib/admin/user-directory";
import { listTeachers } from "@/lib/admin/teachers-list";
import { listStudents } from "@/lib/admin/students-list";
import { db } from "@/lib/db/client";

it("combines role, email, full name and lifecycle status in the admin directory", async () => {
  const ctx = await setupTestCourse();
  try {
    const { prefix, studentUserId, teacherUserId } = ctx;
    await db.user.update({
      where: { id: studentUserId },
      data: {
        email: prefix + "@example.com",
        isActive: false,
        accountStatus: "SUSPENDED",
      },
    });
    const search = (query: Record<string, string>) =>
      listDirectory(directoryParams(query));
    const all = await search({ search: prefix });
    expect(all.total).toBe(4);
    expect(
      (
        await search({ search: prefix + " Test TeacherOne", role: "TEACHER" })
      ).items.map((r) => r.id)
    ).toEqual([teacherUserId]);
    expect(
      (
        await search({ search: prefix, status: "SUSPENDED", role: "STUDENT" })
      ).items.map((r) => r.id)
    ).toEqual([studentUserId]);
    expect(
      (await search({ search: prefix, status: "SUSPENDED", role: "TEACHER" }))
        .total
    ).toBe(0);
    expect(
      (
        await listStudents({
          search: prefix.toUpperCase() + "@example.com",
          status: "SUSPENDED",
        })
      ).total
    ).toBe(1);
    expect(
      (await listTeachers({ search: prefix, status: "ACTIVE" })).total
    ).toBe(2);
    await db.student.update({
      where: { userId: studentUserId },
      data: { anonymized: true },
    });
    expect((await search({ search: prefix })).total).toBe(3);
    expect((await listStudents({ search: prefix })).total).toBe(1);
  } finally {
    await ctx.cleanup();
  }
});
