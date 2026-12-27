// @vitest-environment node
import { expect, it, vi } from "vitest";
import { GET } from "@/app/admin/audit/export/route";
import { auditFilters, auditOrder } from "@/lib/audit/filters";
import { Forbidden, Unauthorized } from "@/lib/errors";

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  findMany: vi.fn(),
  users: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/db/client", () => ({
  db: {
    $transaction: (run: (tx: unknown) => unknown) =>
      run({
        auditLog: { findMany: mocks.findMany },
        user: { findMany: mocks.users },
      }),
  },
}));
vi.mock("@/lib/audit/log", () => ({ audit: mocks.audit }));
vi.mock("@/lib/utils/request", () => ({ getRequestMeta: async () => ({}) }));

const url =
  "https://example.test/admin/audit/export?tier=CRITICAL&action=COMMENT_MODERATED&target=วิชา";

it("rejects duplicate filters and oversized exports instead of broadening or truncating them", async () => {
  mocks.role.mockResolvedValue({ user: { id: "admin" } });
  expect((await GET(new Request(url + "&tier=IMPORTANT"))).status).toBe(400);
  mocks.findMany.mockResolvedValueOnce(new Array(50_001).fill({ id: "record" }));
  expect((await GET(new Request(url))).status).toBe(413);
  expect(mocks.audit).not.toHaveBeenCalled();
  vi.clearAllMocks();
});
it.each([
  [new Unauthorized(), 401],
  [new Forbidden(), 403],
] as const)("denies %s before reading the audit log", async (error, status) => {
  mocks.role.mockRejectedValueOnce(error);
  expect((await GET(new Request(url))).status).toBe(status);
  expect(mocks.findMany).not.toHaveBeenCalled();
});

it("exports the filtered tier without raw snapshots and logs the export only after reading", async () => {
  mocks.role.mockResolvedValue({ user: { id: "admin" } });
  mocks.findMany.mockResolvedValueOnce([
    {
      id: "record",
      timestamp: new Date("2026-01-31T17:00:00Z"),
      actorRole: "ADMIN",
      action: "COMMENT_MODERATED",
      before: { scope: "PRIVATE", message: "secret" },
      after: { message: "secret" },
      reason: "secret",
      userAgent: "secret",
      ipAddress: "secret",
      targetId: "=formula",
      targetType: "Comment",
    },
  ]);
  const response = await GET(new Request(url));
  expect(mocks.role).toHaveBeenCalledWith(["ADMIN"]);
  expect(mocks.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: auditFilters(new URL(url).searchParams)?.where,
      orderBy: auditOrder,
    })
  );
  const csv = await response.text();
  expect(csv).toContain("CRITICAL");
  expect(csv).toContain("'=formula");
  expect(csv).not.toContain("secret");
  expect(mocks.audit.mock.invocationCallOrder[0]).toBeGreaterThan(
    mocks.findMany.mock.invocationCallOrder[0]
  );
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "ADMIN_AUDIT_EXPORTED",
      after: expect.objectContaining({ rowCount: 1 }),
    })
  );
});

it("masks login identifiers and redacts free text filters from the legacy CSV audit trail", async () => {
  mocks.role.mockResolvedValue({ user: { id: "admin" } });
  mocks.findMany.mockResolvedValueOnce([
    {
      id: "record",
      timestamp: new Date(),
      action: "LOGIN_FAILED",
      targetType: "User",
      targetId: "unknown@example.test",
      actorId: "admin",
    },
  ]);
  mocks.users.mockResolvedValueOnce([
    { id: "admin", identifier: "admin@example.test" },
  ]);
  const response = await GET(
    new Request(
      "https://example.test/admin/audit/export?actor=admin@example.test&target=unknown@example.test&sort=timestamp&dir=asc"
    )
  );
  expect(response.status).toBe(200);
  const csv = await response.text();
  expect(csv).not.toContain("@example.test");
  expect(csv).toContain("ไม่ระบุตัวตน");
  expect(JSON.stringify(mocks.audit.mock.lastCall)).not.toContain(
    "@example.test"
  );
  expect(mocks.findMany).toHaveBeenLastCalledWith(
    expect.objectContaining({ orderBy: [{ timestamp: "asc" }, { id: "asc" }] })
  );
});

it("refuses a legacy CSV if permissions are withdrawn during generation", async () => {
  mocks.role
    .mockResolvedValueOnce({ user: { id: "admin" } })
    .mockRejectedValueOnce(new Forbidden());
  mocks.findMany.mockResolvedValueOnce([]);
  expect((await GET(new Request(url))).status).toBe(403);
});
