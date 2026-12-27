// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { getTeacherScoreReport } from "@/lib/dashboard/teacher-scores";
import { Forbidden, NotFound, Unauthorized } from "@/lib/errors";
import { standardPolicy } from "@/lib/scoring/publication";
import type { TeacherScoreboard } from "@/lib/scoring/queries";

const { guard, read } = vi.hoisted(() => ({
  guard: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: guard }));
vi.mock("@/lib/scoring/queries", () => ({ readTeacherReport: read }));

const now = new Date("2026-01-02T01:00:00Z");
function sample(state = "PUBLISHED"): TeacherScoreboard {
  return {
    gradeReport: {
      courseName: "ภาษาไทย",
      version: 3,
      state,
      issuedAt: now,
      publishedAt: state === "PUBLISHED" ? now : null,
      policy: standardPolicy,
    },
    items: [
      {
        id: "live",
        name: "ข้อสอบ",
        fullScore: 50,
        position: 1,
        publishedAt: now,
      },
      {
        id: "hidden",
        name: "draft-title",
        fullScore: 50,
        position: 2,
        publishedAt: null,
      },
    ],
    rows: [
      {
        enrollmentId: "active",
        studentUserId: "private-id",
        firstName: "นที",
        lastName: "มิตรดี",
        removedAt: null,
        officialGrade: state === "PUBLISHED" ? 4 : null,
        entries: [
          { scoreItemId: "live", value: 40, note: "private-note" },
          { scoreItemId: "hidden", value: 50, note: null },
        ],
      },
    ],
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  guard.mockResolvedValue({ user: { id: "teacher" } });
});

it("refuses non-teachers before any data read, and uses the authenticated owner for the selected course", async () => {
  for (const error of [new Unauthorized(), new Forbidden()]) {
    guard.mockRejectedValueOnce(error);
    expect(await getTeacherScoreReport("course")).toBeNull();
  }
  expect(read).not.toHaveBeenCalled();
  expect(guard).toHaveBeenCalledWith(["TEACHER"]);
  for (const error of [new Forbidden(), new NotFound()]) {
    read.mockRejectedValueOnce(error);
    expect(await getTeacherScoreReport("course")).toBeNull();
  }
  expect(read).toHaveBeenCalledWith("course", "teacher");
  read.mockRejectedValueOnce(Error("database unavailable"));
  await expect(getTeacherScoreReport("course")).rejects.toThrow(
    "database unavailable"
  );
});

it("T06: 40/50 is 80%, with no drafts, notes, removed members or private user IDs in the output", async () => {
  const b = sample();
  b.rows.push({ ...b.rows[0], enrollmentId: "former", removedAt: now });
  read.mockResolvedValue(b);
  const report = await getTeacherScoreReport("course");
  expect(report).toMatchObject({
    items: [{ name: "ข้อสอบ", fullScore: 50 }],
    drafts: 1,
    revision: "3",
    rows: [
      {
        name: "นที มิตรดี",
        earned: 40,
        possible: 50,
        percent: 80,
        grade: 4,
        previewGrade: null,
        state: "published",
        marks: [40],
      },
    ],
    official: { active: 1, graded: 1, excluded: 0 },
  });
  expect(JSON.stringify(report)).not.toMatch(
    /draft-title|private-note|private-id|former/
  );
});

it("counts a real grade zero while distinguishing blank cells, explicit zeros, pending review and missing legacy grades", async () => {
  const b = sample();
  const zero = {
    ...b.rows[0],
    enrollmentId: "zero",
    officialGrade: 0,
    entries: [{ scoreItemId: "live", value: 0, note: null }],
  };
  b.rows.push(
    zero,
    { ...zero, enrollmentId: "blank", entries: [] },
    { ...zero, enrollmentId: "review", reviewing: true },
    { ...zero, enrollmentId: "policy", waitingPolicy: true, reviewing: true },
    { ...zero, enrollmentId: "none", legacyFrozen: true, officialGrade: null }
  );
  read.mockResolvedValue(b);
  const report = await getTeacherScoreReport("course");
  expect(report?.official).toMatchObject({ active: 6, graded: 3, excluded: 3 });
  expect(report?.official.distribution.find((d) => d.grade === 0)?.count).toBe(
    2
  );
  expect(report?.rows.slice(1)).toMatchObject([
    { marks: [0], missing: 0, earned: 0, grade: 0 },
    { marks: [null], missing: 1, earned: 0, grade: 0 },
    { state: "reviewing", grade: null, previewGrade: null },
    { state: "waiting", grade: null, previewGrade: null },
    { state: "none", grade: null, previewGrade: null },
  ]);
});

it.each(["PENDING", "WITHDRAWN"])(
  "never puts a %s simulation into the official chart",
  async (state) => {
    const b = sample(state);
    b.gradeReport!.policy = {
      mode: "CUSTOM",
      bounds: [0, 50, 55, 60, 65, 70, 75, 81],
      rounding: "HALF_UP",
    };
    read.mockResolvedValue(b);
    const r = await getTeacherScoreReport("course");
    expect(r?.rows[0]).toMatchObject({
      previewGrade: 3.5,
      grade: null,
      state: "preview",
    });
    expect(r?.official).toMatchObject({ active: 1, graded: 0, excluded: 1 });
    expect(
      r?.official.distribution.every((d) => d.count === 0 && d.percent === null)
    ).toBe(true);
  }
);

it("keeps archived grades and original rounding, and rejects changed evidence", async () => {
  const b = sample();
  b.gradeReport!.archived = true;
  b.gradeReport!.policy = { ...standardPolicy, rounding: "HALF_UP" };
  b.items[0].fullScore = 44;
  const student = b.rows[0];
  student.entries[0].value = 35;
  student.officialGrade = 3.5;
  student.preserved = {
    grade: 3.5,
    earned: 35,
    possible: 44,
    policy: standardPolicy,
  };
  read.mockResolvedValue(b);
  const r = await getTeacherScoreReport("course");
  expect(r?.rows[0]).toMatchObject({
    grade: 3.5,
    gradePercent: 3500 / 44,
    rounding: "ไม่ปัดเศษ",
  });
  expect(r?.rounding).not.toBe(r?.originalRounding);
  student.entries[0].value = 34;
  await expect(getTeacherScoreReport("course")).rejects.toThrow(
    "grade_snapshot_mismatch"
  );
});

it("uses null rather than 0 without published items, with or without the publication feature", async () => {
  const b = sample("PENDING");
  b.items[0].publishedAt = null;
  read.mockResolvedValue(b);
  for (const meta of [b.gradeReport, undefined]) {
    b.gradeReport = meta;
    const r = await getTeacherScoreReport("course");
    expect(r?.rows[0]).toMatchObject({
      earned: null,
      possible: null,
      percent: null,
      grade: null,
      previewGrade: null,
      state: "none",
    });
    expect(r?.official.graded).toBe(0);
  }
});

it("treats legacy calculations without publication metadata as previews only", async () => {
  const b = sample();
  b.gradeReport = undefined;
  b.items = b.items.slice(0, 1);
  read.mockResolvedValue(b);
  const r = await getTeacherScoreReport("course");
  expect(r?.rows[0]).toMatchObject({
    previewGrade: 4,
    grade: null,
    percent: 80,
  });
  expect(r?.official).toMatchObject({ active: 1, graded: 0, excluded: 1 });
});
