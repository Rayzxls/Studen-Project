// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import {
  getAuditSummary,
  getSchoolDetails,
} from "@/lib/dashboard/admin-details";
import { auditFilters } from "@/lib/audit/filters";
import { Forbidden } from "@/lib/errors";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  users: vi.fn(),
  userCount: vi.fn(),
  courses: vi.fn(),
  courseCount: vi.fn(),
  auditCount: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: mocks.guard }));
vi.mock("@/lib/db/client", () => ({
  db: {
    user: { count: mocks.userCount, findMany: mocks.users },
    courseOffering: { count: mocks.courseCount, findMany: mocks.courses },
    auditLog: { count: mocks.auditCount },
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
});

it("checks ADMIN on every read before loading rows or audit totals", async () => {
  mocks.guard.mockRejectedValue(new Forbidden());
  await expect(getSchoolDetails({ view: "users" })).rejects.toBeInstanceOf(
    Forbidden
  );
  await expect(getSchoolDetails({ view: "courses" })).rejects.toBeInstanceOf(
    Forbidden
  );
  await expect(getAuditSummary({ preset: "all" })).rejects.toBeInstanceOf(
    Forbidden
  );
  expect(mocks.guard.mock.calls).toEqual([
    [["ADMIN"]],
    [["ADMIN"]],
    [["ADMIN"]],
  ]);
  for (const fn of [
    mocks.users,
    mocks.userCount,
    mocks.courses,
    mocks.courseCount,
    mocks.auditCount,
  ])
    expect(fn).not.toHaveBeenCalled();
});

it("fails closed for an invalid status or reversed drilldown", async () => {
  await expect(
    getSchoolDetails({ view: "users", status: "ANONYMIZED" as never })
  ).rejects.toThrow("invalid_school_filters");
  await expect(
    getSchoolDetails({
      view: "courses",
      created: { from: new Date(1), toExclusive: new Date(0) },
    })
  ).rejects.toThrow("invalid_school_filters");
  expect(mocks.userCount).not.toHaveBeenCalled();
  expect(mocks.courseCount).not.toHaveBeenCalled();
});

it("sorts by the displayed role profile name before paging; does not return emails", async () => {
  const users = Array.from({ length: 26 }, (_, i) => ({
    id: String(i).padStart(2, "0"),
    role: "TEACHER",
    accountStatus: "ACTIVE",
    identifier: "private@example.test",
    teacher: { firstName: i === 25 ? "กานต์" : "ศรี", lastName: "ครู" },
    createdAt: new Date(1),
  })).reverse();
  mocks.users.mockResolvedValue(users);
  mocks.userCount.mockResolvedValue(26);
  const filters = { view: "users", sort: "name", dir: "asc" } as const;
  const a = await getSchoolDetails(filters);
  const b = await getSchoolDetails({ ...filters, page: 40 });
  expect(a.total).toBe(26);
  expect(a.rows).toHaveLength(25);
  expect(a.rows[0]).toMatchObject({
    name: "กานต์ ครู",
    detail: "",
    href: "/admin/users/25",
    role: "TEACHER",
    status: "ACTIVE",
  });
  expect(a.rows[1].id).toBe("00");
  expect(b).toMatchObject({ page: 2, total: 26, rows: [{ id: "24" }] });
  expect(JSON.stringify(a)).not.toContain("private@example.test");
});

it("uses the same inclusive Bangkok dates and tier filters for full totals and links", async () => {
  mocks.auditCount
    .mockResolvedValueOnce(2)
    .mockResolvedValueOnce(10)
    .mockResolvedValueOnce(48);
  const now = new Date("2026-01-01T17:00:00Z");
  const result = await getAuditSummary({ preset: "7d" }, now);
  expect(result.counts).toEqual({ CRITICAL: 2, IMPORTANT: 10, VERBOSE: 48 });
  const base = new URL(result.href, "https://example.test");
  expect(base.pathname).toBe("/admin/audit");
  expect(Object.fromEntries(base.searchParams)).toEqual({
    from: "2025-12-27T00:00",
    to: "2026-01-02T23:59",
  });
  for (const [tier, href] of Object.entries(result.links)) {
    const params = new URL(href, "https://example.test").searchParams;
    expect(params.get("tier")).toBe(tier);
    const filter = auditFilters(params)!;
    expect(filter.where.timestamp).toEqual({
      gte: new Date("2025-12-26T17:00Z"),
      lt: new Date("2026-01-02T17:00Z"),
    });
    expect(mocks.auditCount).toHaveBeenCalledWith({ where: filter.where });
  }
  expect((await getAuditSummary({ preset: "all" })).href).toBe("/admin/audit");
});
