// @vitest-environment node
import { describe, expect, it } from "vitest";
import { auditFilters } from "@/lib/audit/filters";
import { auditRowTier } from "@/lib/audit/tier";

it("retains action, target and tier together when passing the viewer filter to CSV", () => {
  const values = {
    tier: "critical",
    action: "COMMENT_MODERATED",
    target: "วิชา",
  };
  const filters = auditFilters(values);
  expect(filters?.where.action).toBe("COMMENT_MODERATED");
  expect(filters?.where.OR).toContainEqual({
    targetLabel: { contains: "วิชา", mode: "insensitive" },
  });
  expect(filters?.where).toEqual(
    auditFilters(new URLSearchParams(values))?.where
  );
  expect(filters?.where).not.toEqual(
    auditFilters({ ...values, tier: "IMPORTANT" })?.where
  );
});

it("applies escalation only to the admin's PRIVATE snapshot", () => {
  const row = { action: "COMMENT_MODERATED", actorRole: "ADMIN" as const };
  expect(auditRowTier({ ...row, before: { scope: "PRIVATE" } })).toBe(
    "CRITICAL"
  );
  expect(auditRowTier({ ...row, before: null })).toBe("IMPORTANT");
  expect(auditRowTier({ ...row, before: { scope: "CLASS_WIDE" } })).toBe(
    "IMPORTANT"
  );
});

describe("Audit Log time filter", () => {
  it("includes the whole final minute of a Thai date, up to but excluding the next midnight", () => {
    const filters = auditFilters({
      from: "2026-01-26T00:00",
      to: "2026-02-01T23:59",
    });
    expect(filters?.where.timestamp).toEqual({
      gte: new Date("2026-01-25T17:00:00Z"),
      lt: new Date("2026-02-01T17:00:00Z"),
    });
  });

  it.each([
    { from: "2026-02-29T12:00" },
    { to: "2026-03-01T24:00" },
    { from: "2026-03-01T00:00", to: "2026-02-28T23:59" },
    { tier: "CRITICLA" },
    { sort: "password" },
    { dir: "backwards" },
    { dir: ["desc", "asc"] },
    { action: ["LOGIN_SUCCESS", "LOGIN_FAILED"] },
  ])(
    "rejects invalid or ambiguous filters instead of widening the export: %j",
    (params) => {
      expect(auditFilters(params)).toBeNull();
    }
  );
});

it("retains a stable id tie-breaker for every supported Audit Log column in both directions", () => {
  for (const sort of ["timestamp", "action", "actor", "target", "tier", "ip"]) {
    for (const dir of ["asc", "desc"]) {
      const filters = auditFilters({
        sort,
        dir,
        page: "2",
        action: "LOGIN_SUCCESS",
      });
      expect(filters?.orderBy.at(-1)).toEqual({ id: "asc" });
      expect(filters?.values).toMatchObject({
        sort,
        dir,
        action: "LOGIN_SUCCESS",
      });
      expect(filters?.values).not.toHaveProperty("page");
    }
  }
});
