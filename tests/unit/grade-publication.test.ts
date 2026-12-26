import { describe, expect, it } from "vitest";
import {
  previewPublication,
  publicationBlocker,
  resolveThresholds,
  standardPolicy,
  type GradePolicy,
  type PublicationPreviewInput,
} from "@/lib/scoring/publication";
import { DEFAULT_GRADE_THRESHOLDS, scoreTotal } from "@/lib/scoring/calc";

const now = new Date("2026-01-01T00:00:00Z");
const item = { id: "x", name: "งาน", fullScore: 100, publishedAt: now };
const draft = { ...item, id: "y", publishedAt: null };
const row = (enrollmentId: string, value?: number) => ({
  enrollmentId,
  removedAt: null,
  entries: value === undefined ? [] : [{ scoreItemId: "x", value }],
});
const input: PublicationPreviewInput = {
  board: { items: [item], rows: [row("a", 82)] },
  archivedAt: null,
  policy: standardPolicy,
  published: null,
  revising: false,
};
const custom: GradePolicy = {
  mode: "CUSTOM",
  bounds: [0, 50, 55, 60, 65, 70, 75, 85],
  rounding: "NONE",
};
const rounded = { ...standardPolicy, rounding: "HALF_UP" } as const;
function result(value: number, fullScore: number, policy: GradePolicy) {
  return previewPublication({
    ...input,
    policy,
    board: { items: [{ ...item, fullScore }], rows: [row("a", value)] },
  }).rows[0].result!;
}

describe("grade policy", () => {
  it("matches the existing standard and allows a custom 100% threshold", () => {
    expect(resolveThresholds(standardPolicy)).toEqual(DEFAULT_GRADE_THRESHOLDS);
    expect(
      result(100, 100, { ...custom, bounds: [0, 1, 2, 3, 4, 5, 6, 100] }).grade
    ).toBe(4);
  });
  it.each(
    [
      [0, 50],
      [1, 50, 55, 60, 65, 70, 75, 80],
      [0, 50, 55, 60, 65, 70, 75, 101],
      [0, 50, 55, 60, 65, 70, 75, 75],
      [0, 50, 55, 60, 65, 70, 75, 74],
      [0, 50, 55, 60, 65, 70, 75, 79.5],
      [0, 50, 55, 60, 65, 70, 75, NaN],
    ].map((bounds) => ({ bounds }))
  )("rejects invalid bounds $bounds", ({ bounds }) => {
    expect(() => resolveThresholds({ ...custom, bounds })).toThrow(
      "invalid_bounds"
    );
  });
  it("rejects invalid modes and disguised custom thresholds", () => {
    expect(() => resolveThresholds({ ...custom, mode: "STANDARD" })).toThrow(
      "invalid_standard"
    );
    expect(() =>
      resolveThresholds({ ...custom, rounding: "UP" } as unknown as GradePolicy)
    ).toThrow("invalid_rounding");
    expect(() =>
      resolveThresholds({ ...custom, mode: "OTHER" } as unknown as GradePolicy)
    ).toThrow("invalid_mode");
  });
  it.each(DEFAULT_GRADE_THRESHOLDS.slice(0, -1))(
    "checks both sides of $minPercent%",
    ({ minPercent, grade }) => {
      const lower = DEFAULT_GRADE_THRESHOLDS.find(
        (t) => t.minPercent < minPercent
      )!.grade;
      expect(result(minPercent, 100, standardPolicy).grade).toBe(grade);
      expect(result(minPercent * 100 - 1, 10000, standardPolicy).grade).toBe(
        lower
      );
      expect(result(minPercent * 100 - 50, 10000, rounded).grade).toBe(grade);
      expect(result(minPercent * 100 - 51, 10000, rounded).grade).toBe(lower);
    }
  );
  it.each([
    [7949, 79],
    [7950, 80],
    [7989, 80],
    [0, 0],
    [10000, 100],
  ])("rounds %i only for grading", (v, want) => {
    const r = result(v, 10000, rounded);
    expect(r.gradePercent).toBe(want);
    expect(r.rawPercent).toBe(v / 100);
    expect(
      scoreTotal([{ ...item, fullScore: 10000 }], row("a", v).entries)
    ).toBeCloseTo(r.rawPercent);
  });
  it("never rounds a formatted string or a binary approximation at a cut", () => {
    expect(result(794999, 1000000, rounded).gradePercent).toBe(79);
    expect(
      result(57, 100, { ...custom, bounds: [0, 57, 60, 65, 70, 75, 80, 90] })
        .grade
    ).toBe(1);
    expect(result(169, 200, { ...custom, rounding: "HALF_UP" }).grade).toBe(4);
  });
});

describe("teacher impact simulation", () => {
  it("compares unpublished projections without generating change alerts", () => {
    const p = previewPublication({
      ...input,
      previousPolicy: standardPolicy,
      policy: custom,
    });
    expect(p.baseline).toBe("PROJECTED");
    expect(p.counts.decreased).toBe(1);
    expect(p.rows[0].previousGrade).toBe(4);
    expect(p.changedEnrollmentIds).toEqual([]);
    expect(publicationBlocker(p)).toBe("invalid_reason");
  });
  it("does not replace an official grade with a projection after a score edit", () => {
    const p = previewPublication({
      ...input,
      published: new Map([["a", 3]]),
      previousPolicy: custom,
    });
    expect(p.baseline).toBe("PUBLISHED");
    expect(p.rows[0].previousGrade).toBe(3);
    expect(p.changedEnrollmentIds).toEqual(["a"]);
  });
  it("compares a frozen baseline, separates new members and skips removed members", () => {
    const board = {
      items: [item],
      rows: [
        row("a", 82),
        row("b", 90),
        row("c", 0),
        row("new"),
        { ...row("old", 99), removedAt: now },
      ],
    };
    const published = new Map([
      ["a", 4],
      ["b", 3],
      ["c", 0],
      ["old", 4],
    ]);
    const before = JSON.stringify(board);
    const p = previewPublication({
      ...input,
      board,
      policy: custom,
      published,
    });
    expect(p.counts).toEqual({
      increased: 1,
      decreased: 1,
      unchanged: 1,
      first: 1,
    });
    expect(p.changedEnrollmentIds).toEqual(["a", "b"]);
    expect(p.rows[0].result?.grade).toBe(3.5);
    expect(p.rows[2].marks.x).toBe(0);
    expect(p.rows[3].marks.x).toBeNull();
    expect(p.rows[3].result?.grade).toBe(0);
    expect(p.distribution).toHaveLength(8);
    expect(p.distribution[7]).toEqual({ grade: 0, count: 2, percent: 50 });
    expect(JSON.stringify(board)).toBe(before);
    expect(published.get("a")).toBe(4);
    expect(publicationBlocker(p)).toBe("invalid_reason");
    expect(publicationBlocker(p, { reason: "เปลี่ยนเกณฑ์" })).toBeNull();
  });
  it("counts blanks as zero, excludes drafts and historical entries and requires confirmation", () => {
    const p = previewPublication({
      ...input,
      board: {
        items: [
          { ...item, fullScore: 40 },
          { ...item, id: "z", fullScore: 10 },
          draft,
        ],
        rows: [
          {
            ...row("a"),
            entries: [
              ...row("a", 34).entries,
              { scoreItemId: "y", value: 99 },
              { scoreItemId: "cancelled", value: 80 },
            ],
          },
        ],
      },
    });
    expect(p.rows[0].result).toEqual({
      earned: 34,
      possible: 50,
      rawPercent: 68,
      gradePercent: 68,
      grade: 2.5,
    });
    expect(p.rows[0].marks).toEqual({ x: 34, z: null });
    expect(p.drafts).toEqual([{ id: "y", name: "งาน" }]);
    expect(publicationBlocker(p)).toBe("confirm_drafts");
    expect(publicationBlocker(p, { acknowledgedDrafts: true })).toBeNull();
  });
  it("blocks archived, empty and draft-only courses", () => {
    expect(
      publicationBlocker(previewPublication({ ...input, archivedAt: now }))
    ).toBe("archived_course");
    for (const items of [[], [draft]]) {
      const p = previewPublication({
        ...input,
        board: { ...input.board, items },
      });
      expect(p.rows[0].result).toBeNull();
      expect(publicationBlocker(p, { acknowledgedDrafts: true })).toBe(
        "no_published_scores"
      );
    }
    expect(
      previewPublication({ ...input, board: { items: [item], rows: [] } })
        .distribution[0].percent
    ).toBeNull();
  });
  it("requires reasons for revisions even before the first official grade", () => {
    const p = previewPublication({ ...input, revising: true });
    for (const reason of ["    ", "1234", "a".repeat(501)])
      expect(publicationBlocker(p, { reason })).toBe("invalid_reason");
    expect(publicationBlocker(p, { reason: "12345" })).toBeNull();
    expect(publicationBlocker(previewPublication(input))).toBeNull();
  });
  it("fails closed for malformed scorebooks", () => {
    for (const n of [-1, 101, 0.5, NaN])
      expect(() => result(n, 100, custom)).toThrow("invalid_mark");
    for (const n of [0, -1, 0.5])
      expect(() => result(0, n, custom)).toThrow("invalid_full_score");
    expect(() => result(0, Number.MAX_SAFE_INTEGER, custom)).toThrow(
      "total_overflow"
    );
    expect(() =>
      previewPublication({ ...input, published: new Map([["a", 0.5]]) })
    ).toThrow("invalid_previous_grade");
    const a = row("a", 1);
    for (const board of [
      { items: [item, item], rows: [a] },
      { items: [item], rows: [a, a] },
      { items: [item], rows: [{ ...a, entries: a.entries.concat(a.entries) }] },
    ])
      expect(() => previewPublication({ ...input, board })).toThrow(
        "duplicate"
      );
  });
});
