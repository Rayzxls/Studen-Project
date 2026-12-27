// @vitest-environment node
import { it, expect, vi } from "vitest";
import { POST } from "@/app/api/dashboard/export/route";
import { db } from "@/lib/db/client";
import { teacherExport } from "@/lib/dashboard/export-teacher";
import { enrollStudent, setupTestCourse } from "./_fixtures";

const role = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/guards", () => ({ requireRole: role }));
vi.mock("@/lib/utils/request", () => ({ getRequestMeta: async () => ({}) }));

it("revalidates live ownership, suspension, data changes and session version when exporting an archived course", async () => {
  const ctx = await setupTestCourse();
  const { teacherUserId, otherTeacherUserId, courseOfferingId: course } = ctx;
  const where = { id: teacherUserId };
  const params = { course, report: "attendance", period: "all" };
  const run = (version: string) =>
    POST(
      new Request(
        "http://localhost/api/dashboard/export?kind=teacher&format=csv",
        {
          method: "POST",
          body: new URLSearchParams(params),
          headers: { "X-Report-Version": version },
        }
      )
    );
  try {
    role.mockResolvedValue({
      user: { id: teacherUserId, role: "TEACHER", sessionVersion: 0 },
    });
    await enrollStudent(course, ctx.studentUserId);
    await db.courseOffering.update({
      where: { id: course },
      data: { archivedAt: new Date() },
    });
    const sheet = await teacherExport(params, new Date(), 5000);
    expect(sheet).not.toBeNull();
    const version = sheet!.version;
    const exported = await run(version);
    expect(exported.status).toBe(200);
    expect(exported.headers.get("X-Report-Row-Count")).toBe("0");
    await db.courseOffering.update({
      where: { id: course },
      data: { name: "ชื่อใหม่" },
    });
    expect((await run(version)).status).toBe(409);
    await db.courseOffering.update({
      where: { id: course },
      data: { teacherId: otherTeacherUserId },
    });
    expect((await run(version)).status).toBe(403);
    await db.courseOffering.update({
      where: { id: course },
      data: { teacherId: teacherUserId },
    });
    await db.user.update({ where, data: { accountStatus: "SUSPENDED" } });
    expect((await run(version)).status).toBe(403);
    await db.user.update({
      where,
      data: { accountStatus: "ACTIVE", sessionVersion: 1 },
    });
    expect((await run(version)).status).toBe(403);
    const events = await db.auditLog.findMany({
      where: { actorId: teacherUserId, action: "CLASS_ANALYTICS_EXPORTED" },
    });
    expect(events).toHaveLength(1);
    expect(events[0].after).toEqual({
      reportType: "dashboard_attendance_csv",
      rowCount: 0,
      truncated: false,
    });
  } finally {
    await ctx.cleanup();
  }
});
