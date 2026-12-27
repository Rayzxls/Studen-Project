// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { auditExport } from "@/lib/dashboard/export-audit";
import { auditFilters, auditOrder } from "@/lib/audit/filters";
import { ExportLimit } from "@/lib/dashboard/export-model";
import { Forbidden } from "@/lib/errors";

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  events: vi.fn(),
  users: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/db/client", () => ({
  db: {
    $transaction: (run: (tx: unknown) => unknown) =>
      run({
        auditLog: { findMany: mocks.events },
        user: { findMany: mocks.users },
      }),
  },
}));

const now = new Date("2026-01-31T17:00:00Z");
const event = {
  id: "event",
  actorId: "u1",
  actorRole: "ADMIN",
  timestamp: now,
  action: "COMMENT_MODERATED",
  targetType: "Comment",
  targetId: "c1",
  before: { scope: "PRIVATE", message: "secret" },
  after: { message: "secret" },
  reason: "secret",
  ipAddress: "secret",
  userAgent: "secret",
  targetLabel: "secret",
};

beforeEach(() => vi.resetAllMocks());

it("requires ADMIN and rejects invalid time or tier before loading any events", async () => {
  mocks.role.mockRejectedValueOnce(new Forbidden());
  await expect(auditExport({}, now, 100)).rejects.toBeInstanceOf(Forbidden);
  expect(mocks.role).toHaveBeenCalledWith(["ADMIN"]);
  expect(await auditExport({ tier: "NOT_A_TIER" }, now, 100)).toBeNull();
  expect(
    await auditExport(
      { from: "2026-02-07T12:00", to: "2026-02-06T12:00" },
      now,
      100
    )
  ).toBeNull();
  expect(mocks.events).not.toHaveBeenCalled();
});

it("exports every page in audit order with Bangkok minutes and contextual severity, not private content", async () => {
  const params = {
    tier: "critical",
    actor: "secret@test.invalid",
    target: "secret",
    page: "2",
    action: "COMMENT_MODERATED",
    from: "2026-02-01T00:00",
    to: "2026-02-01T23:59",
  };
  const filters = auditFilters(params)!;
  mocks.events.mockResolvedValue(
    Array.from({ length: 26 }, (_, n) => ({
      ...event,
      id: "log" + n,
      targetId: "c" + n,
    }))
  );
  mocks.users.mockResolvedValue([{ id: "u1", identifier: "001234" }]);
  const sheet = await auditExport(params, now, 26);
  expect(mocks.events).toHaveBeenCalledWith({
    where: filters.where,
    orderBy: auditOrder,
    take: 27,
    select: expect.any(Object),
  });
  expect(sheet?.rows).toHaveLength(26);
  expect(sheet?.rows[25]).toEqual([
    expect.stringContaining("00:00:00"),
    "CRITICAL",
    "ลบข้อความโดยผู้ดูแล",
    "COMMENT_MODERATED",
    "ผู้ดูแลระบบ",
    "001234",
    "Comment",
    "c25",
  ]);
  expect(sheet?.version).toMatch(/^[a-f0-9]{64}$/);
  expect((await auditExport({ ...params, page: "1" }, now, 26))?.version).toBe(
    sheet?.version
  );
  mocks.events.mockResolvedValueOnce([event]);
  expect((await auditExport(params, now, 26))?.version).not.toBe(
    sheet?.version
  );
  expect(JSON.stringify(sheet)).not.toContain("secret");
});

it("hides email logins, unknown login attempts and deleted or anonymized targets", async () => {
  mocks.events.mockResolvedValue([
    {
      ...event,
      targetType: "User",
      targetId: "secret@test.invalid",
      action: "LOGIN_FAILED",
    },
    {
      ...event,
      targetType: "ConsentAcceptance",
      targetId: "secret",
      actorId: "secret",
    },
    {
      ...event,
      targetType: "PROFILE_IMAGE",
      targetId: "secret",
      actorId: null,
    },
  ]);
  mocks.users.mockResolvedValue([
    { id: "u1", identifier: "secret@test.invalid" },
  ]);
  const sheet = await auditExport({}, now, 3);
  expect(mocks.users).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        accountStatus: { notIn: ["ANONYMIZED", "TERMINATED"] },
        deletedAt: null,
        anonymizedAt: null,
        OR: [{ student: null }, { student: { anonymized: false } }],
      }),
    })
  );
  expect(sheet?.rows[0][5]).toBe("u1");
  expect(sheet?.rows[1][5]).toBe("ไม่ระบุตัวตน");
  expect(sheet?.rows[2][5]).toBeNull();
  expect(JSON.stringify(sheet)).not.toContain("secret");
});

it("keeps a valid empty result and refuses overflow rather than truncating", async () => {
  mocks.events.mockResolvedValueOnce([]).mockResolvedValueOnce([event, event]);
  const empty = await auditExport({}, now, 1);
  expect(empty?.rows).toEqual([]);
  expect(empty?.version).toMatch(/^[a-f0-9]{64}$/);
  await expect(auditExport({}, now, 1)).rejects.toBeInstanceOf(ExportLimit);
  expect(mocks.users).not.toHaveBeenCalled();
});

it("invalidates an unchanged result count and head when a linked user changes or disappears", async () => {
  mocks.events.mockResolvedValue([
    event,
    { ...event, id: "other", targetType: "User", targetId: "student" },
  ]);
  mocks.users
    .mockResolvedValueOnce([{ id: "student", identifier: "0001" }])
    .mockResolvedValueOnce([{ id: "student", identifier: "0002" }])
    .mockResolvedValueOnce([]);
  const first = await auditExport({}, now, 10);
  const changed = await auditExport({}, now, 10);
  const hidden = await auditExport({}, now, 10);
  expect(first?.rows[1][7]).toBe("0001");
  expect(changed?.rows[1][7]).toBe("0002");
  expect(hidden?.rows[1][7]).toBe("ไม่ระบุตัวตน");
  expect(
    new Set([first?.version, changed?.version, hidden?.version]).size
  ).toBe(3);
});
