// @vitest-environment node
import { it, expect, vi } from "vitest";
import { auditFilters } from "@/lib/audit/filters";
import {
  getAuditSummary,
  getSchoolDetails,
} from "@/lib/dashboard/admin-details";
import { bangkokRange } from "@/lib/dashboard/dates";
import { db } from "@/lib/db/client";
import { setupTestCourse } from "./permissions/_fixtures";

vi.mock("@/lib/auth/guards", () => ({
  requireRole: async () => ({ user: { role: "ADMIN" } }),
}));

it("T02–T03: separates current and created cohorts, supports Thai search, hides anonymized profiles and join codes", async () => {
  const ctx = await setupTestCourse();
  try {
    const created = bangkokRange({
      preset: "custom",
      from: "2042-01-01",
      to: "2042-01-01",
    });
    const end = new Date(+created.toExclusive - 1);
    await db.user.updateMany({
      where: { id: { in: [ctx.studentUserId, ctx.otherStudentUserId] } },
      data: {
        accountStatus: "SUSPENDED",
        isActive: false,
        createdAt: created.from,
      },
    });
    await db.student.updateMany({
      where: { userId: { in: [ctx.studentUserId, ctx.otherStudentUserId] } },
      data: { firstName: "กานต์", lastName: "ตัวอย่าง" },
    });
    const filters = {
      view: "users",
      role: "STUDENT",
      status: "SUSPENDED",
      search: ctx.prefix + " กานต์",
      created,
    } as const;
    const byId = [ctx.studentUserId, ctx.otherStudentUserId].sort();
    const results = await getSchoolDetails(filters);
    expect(results.rows.map((row) => row.id)).toEqual(byId);
    expect(results.rows.map((row) => row.name)).toEqual([
      "กานต์ ตัวอย่าง",
      "กานต์ ตัวอย่าง",
    ]);
    expect(JSON.stringify(results)).not.toContain("@test.local");
    await db.student.update({
      where: { userId: ctx.otherStudentUserId },
      data: { anonymized: true },
    });
    expect(
      await getSchoolDetails({ ...filters, sort: "name", dir: "asc" })
    ).toMatchObject({
      total: 1,
      rows: [
        { id: ctx.studentUserId, href: "/admin/users/" + ctx.studentUserId },
      ],
    });
    await db.user.update({
      where: { id: ctx.studentUserId },
      data: { createdAt: created.toExclusive },
    });
    expect((await getSchoolDetails(filters)).total).toBe(0);
    expect((await getSchoolDetails({ ...filters, created: null })).total).toBe(
      1
    );

    await db.courseOffering.update({
      where: { id: ctx.courseOfferingId },
      data: {
        subjectCode: "ท_%" + ctx.prefix,
        createdAt: end,
        archivedAt: end,
      },
    });
    const courses = {
      view: "courses",
      search: "ท_%" + ctx.prefix,
      created,
      sort: "name",
      dir: "asc",
    } as const;
    const page = await getSchoolDetails({ ...courses, lifecycle: "archive" });
    expect(page).toMatchObject({
      total: 1,
      page: 1,
      rows: [
        {
          status: "archive",
          createdAt: end,
          href: "/admin/courses/" + ctx.courseOfferingId,
        },
      ],
    });
    expect(JSON.stringify(page)).not.toContain(ctx.classCode);
    expect(
      (await getSchoolDetails({ ...courses, lifecycle: "active" })).total
    ).toBe(0);
  } finally {
    await ctx.cleanup();
  }
});

it("T02: each audit card opens the exact tier and Bangkok event window it counted", async () => {
  const ctx = await setupTestCourse();
  try {
    const period = {
      preset: "custom",
      from: "2042-02-03",
      to: "2042-02-03",
    } as const;
    const { from, toExclusive } = bangkokRange(period);
    const baseline = await getAuditSummary(period);
    const common = {
      timestamp: from,
      targetType: "CourseOffering",
      targetId: ctx.courseOfferingId,
    };
    await db.auditLog.createMany({
      data: [
        {
          ...common,
          action: "COMMENT_MODERATED",
          actorRole: "ADMIN",
          before: { scope: "PRIVATE" },
        },
        {
          ...common,
          action: "COMMENT_MODERATED",
          actorRole: "TEACHER",
          before: { scope: "PRIVATE" },
        },
        {
          ...common,
          action: "OLD_EVENT",
          timestamp: new Date(+toExclusive - 1),
        },
        { ...common, action: "USER_LOCKED", timestamp: toExclusive },
      ],
    });
    const summary = await getAuditSummary(period);
    for (const tier of ["CRITICAL", "IMPORTANT", "VERBOSE"] as const) {
      const params = new URL(summary.links[tier], "https://example.test")
        .searchParams;
      const filter = auditFilters(params)!;
      expect(summary.counts[tier]).toBe(baseline.counts[tier] + 1);
      expect(await db.auditLog.count({ where: filter.where })).toBe(
        summary.counts[tier]
      );
    }
  } finally {
    await ctx.cleanup();
  }
});
