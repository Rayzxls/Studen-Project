// @vitest-environment node
import { it, expect, vi } from "vitest";
import { getSchoolMetrics } from "@/lib/dashboard/admin-school";
import { Forbidden } from "@/lib/errors";

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  userGroups: vi.fn(),
  courseCount: vi.fn(),
  users: vi.fn(),
  courses: vi.fn(),
  anonymous: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/db/client", () => ({
  db: {
    user: {
      groupBy: mocks.userGroups,
      findMany: mocks.users,
      count: mocks.anonymous,
    },
    courseOffering: { count: mocks.courseCount, findMany: mocks.courses },
  },
}));

it("blocks an unauthorized school request before querying", async () => {
  mocks.role.mockRejectedValueOnce(new Forbidden());
  await expect(getSchoolMetrics()).rejects.toBeInstanceOf(Forbidden);
  expect(mocks.userGroups).not.toHaveBeenCalled();
});

it("keeps current account and course totals separate from creation dates and exposes anonymous users as a total only", async () => {
  mocks.userGroups.mockResolvedValue([
    { role: "STUDENT", accountStatus: "SUSPENDED", _count: { _all: 4 } },
  ]);
  mocks.anonymous.mockResolvedValue(2);
  mocks.courseCount.mockResolvedValue(3);
  mocks.users.mockResolvedValue([
    { createdAt: new Date("2026-01-31T17:00Z") },
    { createdAt: new Date("2026-02-01T16:59Z") },
  ]);
  mocks.courses.mockResolvedValue([
    { createdAt: new Date("2026-02-01T17:00Z") },
  ]);
  const result = await getSchoolMetrics({
    role: "STUDENT",
    status: "SUSPENDED",
    lifecycle: "archive",
    period: { preset: "custom", from: "2026-02-01", to: "2026-02-02" },
  });
  expect(result).toEqual({
    accounts: [{ role: "STUDENT", status: "SUSPENDED", count: 4 }],
    anonymizedTotal: 2,
    courses: { active: 0, archive: 3 },
    created: [
      { day: "2026-02-01", accounts: 2, courses: 0 },
      { day: "2026-02-02", accounts: 0, courses: 1 },
    ],
  });
});
