// @vitest-environment node
import { it, expect, vi } from "vitest";
import { auditFilters, auditSegments } from "@/lib/audit/filters";
import { auditSnapshot, readAuditExport } from "@/lib/audit/report";
import { auditRowTier } from "@/lib/audit/tier";
import { getAdminStats } from "@/lib/dashboard/admin-metrics";
import { getSchoolMetrics } from "@/lib/dashboard/admin-school";
import { db } from "@/lib/db/client";
import { setupTestCourse } from "./permissions/_fixtures";

// The route/guard boundary is tested separately; exercise the actual data queries here.
vi.mock("@/lib/auth/guards", () => ({
  requireRole: async () => ({ user: { role: "ADMIN" } }),
}));

it("filters current school totals independently of Bangkok creation dates and anonymization", async () => {
  const ctx = await setupTestCourse();
  try {
    const day = "2042-02-01";
    const filters = {
      role: "STUDENT",
      status: "SUSPENDED",
      lifecycle: "archive",
      period: { preset: "custom", from: day, to: day },
    } as const;
    const baseline = await getSchoolMetrics(filters);
    const createdAt = new Date("2042-01-31T17:00:00Z");
    await db.user.updateMany({
      where: {
        id: {
          in: [ctx.studentUserId, ctx.otherStudentUserId, ctx.teacherUserId],
        },
      },
      data: { accountStatus: "SUSPENDED", isActive: false, createdAt },
    });
    await db.student.update({
      where: { userId: ctx.otherStudentUserId },
      data: { anonymized: true },
    });
    await db.courseOffering.update({
      where: { id: ctx.courseOfferingId },
      data: { createdAt, archivedAt: new Date("2042-02-01T17:00:00Z") },
    });
    const report = await getSchoolMetrics(filters);
    expect(report.accounts).toEqual([
      {
        role: "STUDENT",
        status: "SUSPENDED",
        count: (baseline.accounts[0]?.count ?? 0) + 1,
      },
    ]);
    expect(report.anonymizedTotal).toBe(baseline.anonymizedTotal + 1);
    expect(report.courses.archive).toBe(baseline.courses.archive + 1);
    expect(report.created).toEqual([
      {
        day,
        accounts: (baseline.created[0]?.accounts ?? 0) + 1,
        courses: (baseline.created[0]?.courses ?? 0) + 1,
      },
    ]);
    const next = await getSchoolMetrics({
      ...filters,
      period: { preset: "custom", from: "2042-02-02", to: "2042-02-02" },
    });
    expect(next.accounts).toEqual(report.accounts);
    expect(next.courses).toEqual(report.courses);
  } finally {
    await ctx.cleanup();
  }
});

it("counts and selects the same tiers for Bangkok boundaries, escalations and legacy snapshots", async () => {
  const ctx = await setupTestCourse();
  try {
    const now = new Date("2042-01-31T17:00:00Z");
    const baseline = await getAdminStats(now);
    const common = {
      targetId: ctx.courseOfferingId,
      targetLabel: "วิชาไทย",
      timestamp: now,
    };
    const moderation = {
      ...common,
      action: "COMMENT_MODERATED",
      actorRole: "ADMIN" as const,
    };
    await db.auditLog.createMany({
      data: [
        {
          ...common,
          action: "ROLE_CHANGE",
          timestamp: new Date("2042-01-25T16:59:59.999Z"),
        },
        {
          ...common,
          action: "ROLE_CHANGE",
          timestamp: new Date("2042-01-25T17:00:00Z"),
        },
        {
          ...moderation,
          before: { scope: "PRIVATE" },
          timestamp: new Date("2042-02-01T16:59:59.999Z"),
        },
        {
          ...common,
          action: "USER_LOCKED",
          timestamp: new Date("2042-02-01T17:00:00Z"),
        },
        { ...moderation, before: { scope: "CLASS_WIDE" } },
        { ...moderation, actorRole: "TEACHER", before: { scope: "PRIVATE" } },
        { ...moderation, actorRole: null, before: { scope: "PRIVATE" } },
        { ...moderation, before: {} },
        moderation,
        { ...common, action: "LEGACY" },
        { ...common, action: "ACCOUNT_SUSPENDED" },
        { ...common, action: "ACCOUNT_REACTIVATED" },
      ],
    });
    const stats = await getAdminStats(now);
    expect(stats.criticalAuditsLast7d - baseline.criticalAuditsLast7d).toBe(4);
    const params = new URL(stats.criticalAuditHref, "https://example.test")
      .searchParams;
    params.set("target", "วิชาไทย");
    const read = async () => {
      const filters = auditFilters(params);
      if (!filters) throw new Error("invalid audit parameters");
      return db.auditLog.findMany({
        where: { ...filters.where, targetId: ctx.courseOfferingId },
      });
    };
    for (const [tier, count] of [
      ["CRITICAL", 4],
      ["IMPORTANT", 5],
      ["VERBOSE", 1],
    ] as const) {
      params.set("tier", tier);
      const rows = await read();
      expect(rows).toHaveLength(count);
      expect(rows.every((row) => auditRowTier(row) === tier)).toBe(true);
    }
    params.set("tier", "CRITICAL");
    params.set("action", "COMMENT_MODERATED");
    expect(await read()).toHaveLength(1);
    for (const dir of ["asc", "desc"]) {
      const filters = auditFilters({
        sort: "tier",
        dir,
        target: ctx.courseOfferingId,
      })!;
      const { events } = await readAuditExport(filters, 50);
      const sorted = events.map(auditRowTier);
      if (dir === "asc") sorted.reverse();
      expect(sorted).toEqual([
        ...Array(6).fill("CRITICAL"),
        ...Array(5).fill("IMPORTANT"),
        "VERBOSE",
      ]);
      const ids = await db.$transaction(async (tx) => {
        const parts = await auditSegments(tx, filters, 4, 4);
        return (
          await Promise.all(
            parts.map((q) =>
              tx.auditLog.findMany({ ...q, select: { id: true } })
            )
          )
        ).flat();
      });
      expect(ids.map((r) => r.id)).toEqual(events.slice(4, 8).map((r) => r.id));
    }
  } finally {
    await ctx.cleanup();
  }
});

it("changes the Audit Log page/export version after linked account anonymization with no new events", async () => {
  const ctx = await setupTestCourse();
  try {
    await db.auditLog.create({
      data: {
        actorId: ctx.teacherUserId,
        action: "ACCOUNT_REACTIVATED",
        targetType: "User",
        targetId: ctx.studentUserId,
        targetLabel: ctx.prefix,
      },
    });
    const filters = auditFilters({ target: ctx.prefix })!;
    const active = await readAuditExport(filters, 50);
    const opened = await db.$transaction((tx) =>
      auditSnapshot(tx, filters, active.events.length)
    );
    expect(active.version).toBe(opened);
    await db.student.update({
      where: { userId: ctx.studentUserId },
      data: { anonymized: true },
    });
    const now = await readAuditExport(filters, 50);
    expect(now.events[0].targetId).toBe("ไม่ระบุตัวตน");
    expect(now.version).not.toBe(opened);
    expect(now.events.length).toBe(active.events.length);
  } finally {
    await ctx.cleanup();
  }
});
