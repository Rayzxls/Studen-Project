import { expect, it } from "vitest";
import type { TeacherScoreboard } from "@/lib/scoring/queries";
import { standardPolicy } from "@/lib/scoring/publication";
import { gradeReport } from "@/lib/report/grades";
import { buildTeacherScoreCsv } from "@/lib/report/teacher-course";
function sample(state: string): TeacherScoreboard {
  const now = new Date("2026-12-01T00:00:00Z");
  return {
    gradeReport: {
      courseName: "Example",
      state,
      version: 3,
      issuedAt: now,
      publishedAt: state === "PUBLISHED" ? now : null,
      policy: { ...standardPolicy, rounding: "HALF_UP" },
    },
    items: [
      { id: "x", name: "Test", fullScore: 200, position: 1, publishedAt: now },
      { id: "d", name: "Draft", fullScore: 50, position: 2, publishedAt: null },
    ],
    rows: [
      {
        enrollmentId: "e",
        studentUserId: "s",
        firstName: "=test",
        lastName: "S",
        removedAt: null,
        officialGrade: state === "PUBLISHED" ? 4 : null,
        entries: [{ scoreItemId: "x", value: 159, note: null }],
      },
    ],
  };
}
it("uses published marks before and after rounding for both formats", () => {
  const board = sample("PUBLISHED");
  const report = gradeReport(board);
  expect(report.rows[0].result).toMatchObject({
    rawPercent: 79.5,
    gradePercent: 80,
    grade: 4,
  });
  expect(report.summary).toContain("เกรด 4: 1 คน");
  const csv = buildTeacherScoreCsv(board);
  expect(csv).toContain('"4.0","79.5","80",,');
  expect(csv).toContain(report.publishedAt);
  expect(csv).toContain("'=test");
});
it.each(["PENDING", "WITHDRAWN"])(
  "only exports projections as drafts for %s",
  (state) => {
    const csv = buildTeacherScoreCsv(sample(state));
    expect(csv).toContain(',"79.50",,"79.5","80","4",');
    expect(csv).toContain("ฉบับร่าง");
  }
);
it("does not print a stale projection as official", () => {
  const b = sample("PUBLISHED");
  b.rows[0].officialGrade = 3;
  expect(() => buildTeacherScoreCsv(b)).toThrow("grade_snapshot_mismatch");
});
it("keeps metadata even without learners", () => {
  const b = sample("PENDING");
  b.rows = [];
  expect(buildTeacherScoreCsv(b)).toContain("เกรด 4: 0 คน");
});

function reviewedArchive() {
  const b = sample("PUBLISHED");
  b.gradeReport!.archived = true;
  b.items = [{ ...b.items[0], fullScore: 44 }];
  b.rows[0].entries[0].value = 35;
  b.rows[0].officialGrade = 3.5;
  b.rows[0].preserved = {
    grade: 3.5,
    earned: 35,
    possible: 44,
    policy: standardPolicy,
  };
  return b;
}
it("keeps the original rounding and grade together in the PDF and CSV", () => {
  const b = reviewedArchive();
  const r = gradeReport(b);
  expect(r.rows[0].result).toMatchObject({
    grade: 3.5,
    gradePercent: 3500 / 44,
  });
  expect(r.distribution.find((d) => d.grade === 3.5)).toMatchObject({
    count: 1,
    percent: 100,
  });
  expect(r.distribution.find((d) => d.grade === 4)).toMatchObject({
    count: 0,
    percent: 0,
  });
  expect(buildTeacherScoreCsv(b)).toContain('"ไม่ปัดเศษ');
});
it("rejects a changed total or grade even if a prior result exists", () => {
  const b = reviewedArchive();
  b.rows[0].entries[0].value = 34;
  expect(() => gradeReport(b)).toThrow("grade_snapshot_mismatch");
  b.rows[0].entries[0].value = 35;
  b.rows[0].officialGrade = 2;
  expect(() => buildTeacherScoreCsv(b)).toThrow("grade_snapshot_mismatch");
});
it("does not count a pending review as a published grade, including zero", () => {
  const b = sample("PUBLISHED");
  b.rows.push({
    ...b.rows[0],
    enrollmentId: "hold",
    reviewing: true,
    officialGrade: null,
  });
  const r = gradeReport(b);
  expect(r.rows[1].result?.grade).toBeNull();
  expect(r.distribution.find((d) => d.grade === 4)?.percent).toBe(100);
  expect(r.distribution.find((d) => d.grade === 0)?.count).toBe(0);
});

it("uses only real published grades for the dashboard and explains the denominator", () => {
  const b = sample("PUBLISHED");
  const active = b.rows[0];
  b.rows.push(
    { ...active, enrollmentId: "zero", officialGrade: 0, entries: [] },
    { ...active, enrollmentId: "review", reviewing: true, officialGrade: null },
    { ...active, enrollmentId: "former", removedAt: new Date() }
  );
  const r = gradeReport(b);
  expect(r.official).toMatchObject({ active: 3, graded: 2, excluded: 1 });
  expect(r.official.distribution.find((d) => d.grade === 0)).toMatchObject({
    count: 1,
    percent: 50,
  });
  expect(r.official.distribution).toEqual(r.distribution);
  for (const state of ["PENDING", "WITHDRAWN"]) {
    const draft = gradeReport(sample(state));
    expect(draft.official).toMatchObject({ active: 1, graded: 0, excluded: 1 });
    expect(
      draft.official.distribution.every(
        (d) => d.count === 0 && d.percent === null
      )
    ).toBe(true);
    expect(draft.distribution.find((d) => d.grade === 4)?.count).toBe(1);
  }
});
