// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import {
  getAuditSummary,
  getSchoolDetails,
} from "@/lib/dashboard/admin-details";
import { getSchoolMetrics } from "@/lib/dashboard/admin-school";
import { schoolExport, schoolSnapshot } from "@/lib/dashboard/export-school";
import { ExportLimit, MAX_EXPORT_ROWS } from "@/lib/dashboard/export-model";
import { Forbidden } from "@/lib/errors";

const m = vi.hoisted(() => ({
  guard: vi.fn(),
  users: vi.fn(),
  userCount: vi.fn(),
  courses: vi.fn(),
  courseCount: vi.fn(),
  groups: vi.fn(),
  events: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: m.guard }));
vi.mock("@/lib/db/client", () => ({
  db: {
    user: { count: m.userCount, findMany: m.users, groupBy: m.groups },
    courseOffering: { count: m.courseCount, findMany: m.courses },
    auditLog: { count: m.events },
  },
}));

const now = new Date("2026-12-31T17:00Z");
const people = Array.from({ length: 26 }, (_, i) => ({
  id: "user-" + String(i).padStart(2, "0"),
  identifier: "private@example.test",
  student: { firstName: i === 25 ? "กานต์" : "ศรี", lastName: "ตัวอย่าง" },
  role: "STUDENT",
  accountStatus: i === 25 ? "SUSPENDED" : "ACTIVE",
  createdAt: new Date(+now + i * 86400000),
})).reverse();
beforeEach(() => {
  vi.resetAllMocks();
  m.userCount.mockImplementation(({ where }) => (where.OR ? 3 : 26));
  m.users.mockImplementation(({ select }) =>
    select.id ? people : [{ createdAt: now }]
  );
  m.groups.mockResolvedValue([
    { role: "STUDENT", accountStatus: "ACTIVE", _count: { _all: 25 } },
    { role: "STUDENT", accountStatus: "SUSPENDED", _count: { _all: 1 } },
  ]);
  m.courses.mockResolvedValue([]);
  m.courseCount.mockResolvedValue(0);
  m.events.mockResolvedValue(1);
});

it("T08: keeps the Thai sort across 25+1 rows without publishing directory identities", async () => {
  const filters = {
    view: "users",
    sort: "name",
    dir: "asc",
    role: "STUDENT",
    search: "private@example.test",
  } as const;
  const period = { preset: "today" } as const;
  const sheet = await schoolExport(
    { ...filters, page: "2", period: "today" },
    now,
    26
  );
  expect(sheet?.rows).toHaveLength(26);
  expect(sheet?.summary).toContain("แยกตามประเภท: นักเรียน 26");
  expect(sheet?.rows[0]).toEqual([
    1,
    "นักเรียน",
    "ระงับชั่วคราว",
    "26 ม.ค. 2570",
  ]);
  expect(sheet?.rows[1]).toEqual([2, "นักเรียน", "ใช้งาน", "1 ม.ค. 2570"]);
  expect(sheet?.rows[25]).toEqual([26, "นักเรียน", "ใช้งาน", "25 ม.ค. 2570"]);
  expect(JSON.stringify(sheet)).not.toMatch(
    /กานต์|ตัวอย่าง|user-|private@|\/admin/
  );
  expect(sheet?.summary.join(" ")).toMatch(
    /บัญชีปัจจุบัน 26.*ระงับชั่วคราว 1.*นิรนามทั้งระบบ 3.*บัญชี 1 · รายวิชา 0/
  );
  expect(m.users.mock.calls[0][0].where).not.toHaveProperty("createdAt");
  const page = await getSchoolDetails({ ...filters, page: 2 });
  expect(page.rows).toHaveLength(1);
  const metrics = await getSchoolMetrics({ period, role: "STUDENT" }, now);
  const audit = await getAuditSummary(period, now);
  expect(schoolSnapshot(metrics, page, audit)).toBe(sheet?.version);
  // A change on the other page (same totals) must invalidate the download.
  m.users.mockResolvedValueOnce(
    people.map((v, i) => (i === 0 ? { ...v, accountStatus: "ACTIVE" } : v))
  );
  const changed = await getSchoolDetails({ ...filters, page: 2 });
  expect(changed.rows).toEqual(page.rows);
  expect(schoolSnapshot(metrics, changed, audit)).not.toBe(sheet?.version);
});

it("T02/T03: limits the course table to the selected cohort and retains the code, not the join secret", async () => {
  m.courseCount.mockResolvedValue(1);
  m.courses.mockResolvedValue([
    {
      id: "internal",
      name: "ภาษาไทย",
      subjectCode: "00123",
      learnerGroupLabel: "ม.1",
      academicPeriodLabel: null,
      archivedAt: now,
      createdAt: now,
      classCode: "secret",
    },
  ]);
  const sheet = await schoolExport(
    {
      view: "courses",
      scope: "created",
      lifecycle: "archive",
      period: "today",
      search: "ภาษา",
      sort: "name",
      dir: "asc",
    },
    now,
    1
  );
  expect(m.courses.mock.calls[0][0]).toMatchObject({
    where: {
      archivedAt: { not: null },
      createdAt: { gte: now, lt: new Date(+now + 86400000) },
      OR: expect.arrayContaining([
        { name: { contains: "ภาษา", mode: "insensitive" } },
      ]),
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  expect(sheet?.rows).toEqual([
    [1, "ภาษาไทย", "00123", "ม.1", null, "สิ้นสุดแล้ว", "1 ม.ค. 2570"],
  ]);
  expect(sheet?.filters.join(" ")).toMatch(
    /1 ม.ค. 2570.*สิ้นสุดแล้ว.*สร้างใหม่.*ภาษา/
  );
  expect(JSON.stringify(sheet)).not.toMatch(/secret|internal/);
});

it("refuses stale limits before rendering and after a concurrent insert, but keeps the UI paged", async () => {
  m.courseCount.mockResolvedValue(MAX_EXPORT_ROWS + 1);
  await expect(
    schoolExport({ view: "courses" }, now, MAX_EXPORT_ROWS)
  ).rejects.toBeInstanceOf(ExportLimit);
  expect(m.courses).not.toHaveBeenCalled();
  await getSchoolDetails({ view: "courses", page: 3 });
  expect(m.courses.mock.calls[0][0]).toMatchObject({ skip: 50, take: 25 });
  m.userCount.mockResolvedValueOnce(25);
  await expect(schoolExport({}, now, 25)).rejects.toBeInstanceOf(ExportLimit);
  expect(m.users.mock.calls[0][0].take).toBe(26);
  expect(m.events).not.toHaveBeenCalled();
});

it("rejects unauthorized and malformed requests before querying", async () => {
  expect(await schoolExport({ status: "ANONYMIZED" }, now, 10)).toBeNull();
  m.guard.mockRejectedValueOnce(new Forbidden());
  await expect(schoolExport({}, now, 10)).rejects.toBeInstanceOf(Forbidden);
  expect(m.guard).toHaveBeenCalledWith(["ADMIN"]);
  expect(m.userCount).not.toHaveBeenCalled();
  expect(m.groups).not.toHaveBeenCalled();
});

it("represents a failed search as an empty detail table, not an empty school", async () => {
  m.userCount.mockResolvedValueOnce(0);
  m.users.mockResolvedValueOnce([]);
  const result = await schoolExport({ search: "ไม่พบ" }, now, 10);
  expect(result?.rows).toEqual([]);
  expect(result?.summary[0]).toContain("บัญชีปัจจุบัน 26");
  expect(result?.summary[1]).toBe(
    "แยกตามประเภท: ครู 0 · นักเรียน 26 · ผู้ดูแลระบบ 0"
  );
});
