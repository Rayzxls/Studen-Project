// @vitest-environment node
import { vi, it, beforeEach, expect } from "vitest";
import Papa from "papaparse";
import { POST } from "@/app/api/dashboard/export/route";
import { Forbidden, Unauthorized } from "@/lib/errors";
import { dashboardCsv, validateSize } from "@/lib/dashboard/export-file";
import {
  ExportLimit,
  MAX_EXPORT_ROWS,
  type ExportSheet,
} from "@/lib/dashboard/export-model";

const mocks = vi.hoisted(() => ({
  account: vi.fn(),
  role: vi.fn(),
  audit: vi.fn(),
  reader: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/db/client", () => ({
  db: { user: { findUnique: mocks.account } },
}));
vi.mock("@/lib/audit/log", () => ({ audit: mocks.audit }));
vi.mock("@/lib/utils/request", () => ({ getRequestMeta: async () => ({}) }));
vi.mock("@/lib/dashboard/export-teacher", () => ({
  teacherExport: mocks.reader,
}));
vi.mock("@/lib/dashboard/export-school", () => ({
  schoolExport: mocks.reader,
}));
vi.mock("@/lib/dashboard/export-audit", () => ({ auditExport: mocks.reader }));

const version = "a".repeat(64);
const sheet: ExportSheet = {
  title: "รายงานทดสอบ",
  headers: ["ชื่อ", "คะแนน", "รหัส"],
  widths: [6, 2, 2],
  filters: ["เวลาไทย"],
  summary: ["พบ 29 รายการ"],
  version,
  rows: Array.from({ length: 29 }, (_, i) => [
    "วิชาคำนวณ " + i,
    i || 0,
    "00100",
  ]),
};
const base = "http://localhost/api/dashboard/export?kind=";
function request(
  kind = "teacher",
  format = "csv",
  body = "course=course1&report=scores",
  hash = version
) {
  return new Request(base + kind + "&format=" + format, {
    method: "POST",
    headers: { "X-Report-Version": hash },
    body,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.account.mockResolvedValue({ id: "u" });
  mocks.role.mockImplementation(async ([role]) => ({
    user: { role, id: "u", sessionVersion: 3 },
  }));
  mocks.reader.mockResolvedValue(sheet);
});

it.each(["teacher", "school", "audit"])(
  "checks %s before reading and before releasing content",
  async (kind) => {
    const res = await POST(request(kind));
    expect(res.status).toBe(200);
    const role = kind === "teacher" ? "TEACHER" : "ADMIN";
    expect(mocks.role).toHaveBeenCalledWith([role]);
    expect(mocks.account).toHaveBeenCalledTimes(2);
    expect(mocks.account).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "u",
          role,
          sessionVersion: 3,
          deletedAt: null,
          accountStatus: "ACTIVE",
          isActive: true,
          ...(kind === "teacher"
            ? { teacher: { courses: { some: { id: "course1" } } } }
            : {}),
        }),
      })
    );
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("X-Report-Row-Count")).toBe("29");
    expect(mocks.audit.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.account.mock.invocationCallOrder[1]
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("วิชาคำนวณ");
    expect(mocks.audit.mock.calls[0][0].action).toBe(
      kind === "audit" ? "ADMIN_AUDIT_EXPORTED" : "CLASS_ANALYTICS_EXPORTED"
    );
  }
);

it("blocks expired, forbidden and changed access, including a mid-export revocation", async () => {
  for (const e of [new Forbidden(), new Unauthorized()]) {
    mocks.role.mockRejectedValueOnce(e);
    expect((await POST(request())).status).toBe(e.status);
  }
  mocks.account.mockResolvedValueOnce(null);
  expect((await POST(request())).status).toBe(403);
  expect(mocks.reader).not.toHaveBeenCalled();
  mocks.account.mockResolvedValueOnce({ id: "u" }).mockResolvedValueOnce(null);
  const res = await POST(request());
  expect(res.status).toBe(403);
  expect(await res.text()).toBe("");
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("rejects duplicate filters, altered versions, out-of-scope formats and unsupported reports", async () => {
  for (const req of [
    request("teacher", "csv", "course=a&course=b"),
    request("teacher", "pdf", "report=scores"),
    request("student"),
    request("teacher", "xlsx"),
    request("audit", "csv", "", ""),
  ]) {
    expect((await POST(req)).status).toBe(400);
  }
  expect(mocks.reader).not.toHaveBeenCalled();
  expect(
    (await POST(request("school", "pdf", "", "b".repeat(64)))).status
  ).toBe(409);
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("fails closed on excessive rows, size limits or audit failure", async () => {
  mocks.reader.mockResolvedValueOnce({
    ...sheet,
    rows: new Array(MAX_EXPORT_ROWS + 1),
  });
  expect((await POST(request())).status).toBe(413);
  expect(() => validateSize({ ...sheet, rows: [["x".repeat(33000)]] })).toThrow(
    ExportLimit
  );
  mocks.reader.mockRejectedValueOnce(new ExportLimit());
  expect((await POST(request())).status).toBe(413);
  expect(mocks.audit).not.toHaveBeenCalled();
  mocks.audit.mockRejectedValueOnce(new Error("secret"));
  const r = await POST(request());
  expect(r.status).toBe(500);
  expect(await r.text()).toBe("");
});

it("returns a Thai multipage PDF, not a print URL", async () => {
  const r = await POST(request("teacher", "pdf"));
  const file = Buffer.from(await r.arrayBuffer()).toString("latin1");
  expect(r.headers.get("content-type")).toBe("application/pdf");
  expect(file.startsWith("%PDF-")).toBe(true);
  expect(file.match(/\/Type \/Page\b/g)?.length).toBeGreaterThan(1);
  expect(file).toContain("Sarabun");
});

it("keeps Thai, quotes, line breaks, zeroes and empty cells while neutralizing formulas", () => {
  const raw = dashboardCsv(
    {
      ...sheet,
      rows: [
        ['วิชา, "ทดสอบ"\nไทย', 0, "001234"],
        ["\n =1+2", null, "\u200B@x"],
      ],
    },
    new Date()
  );
  expect(raw.charCodeAt(0)).toBe(0xfeff);
  const rows = Papa.parse<string[]>(raw).data;
  expect(rows[1].slice(0, 3)).toEqual(['วิชา, "ทดสอบ"\nไทย', "0", "'001234"]);
  expect(rows[2].slice(0, 3)).toEqual(["'\n =1+2", "", "'\u200B@x"]);
  expect(rows.every((row) => row.length === 6)).toBe(true);
});
