import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countCourses: vi.fn(),
  countTeachers: vi.fn(),
  countStudents: vi.fn(),
  countAudits: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({
  db: {
    courseOffering: { count: mocks.countCourses },
    teacher: { count: mocks.countTeachers },
    student: { count: mocks.countStudents },
    auditLog: { count: mocks.countAudits },
  },
}));

import { getAdminStats } from "@/lib/dashboard/queries";
import { directoryWhere } from "@/lib/admin/user-directory";
import { auditFilters } from "@/lib/audit/filters";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.countCourses.mockResolvedValue(1);
  mocks.countTeachers.mockResolvedValue(2);
  mocks.countStudents.mockResolvedValue(3);
  mocks.countAudits.mockResolvedValue(0);
});

describe("getAdminStats account visibility", () => {
  it("uses the same active-identity filters as the Admin user lists", async () => {
    await expect(getAdminStats()).resolves.toMatchObject({
      courseCount: 1,
      teacherCount: 2,
      studentCount: 3,
    });

    expect(mocks.countCourses).toHaveBeenCalledWith({
      where: { archivedAt: null },
    });
    expect(mocks.countTeachers).toHaveBeenCalledWith({
      where: { user: directoryWhere({ search: "", role: "TEACHER" }) },
    });
    expect(mocks.countStudents).toHaveBeenCalledWith({
      where: { user: directoryWhere({ search: "", role: "STUDENT" }) },
    });
  });

  it("links to the exact critical filter counted at midnight Bangkok on Feb 1", async () => {
    const stats = await getAdminStats(new Date("2026-01-31T17:00:00Z"));
    const url = new URL(stats.criticalAuditHref, "https://example.test");
    expect(url.pathname).toBe("/admin/audit");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tier: "CRITICAL",
      from: "2026-01-26T00:00",
      to: "2026-02-01T23:59",
    });
    expect(mocks.countAudits).toHaveBeenCalledWith({
      where: auditFilters(url.searchParams)?.where,
    });
  });
});
