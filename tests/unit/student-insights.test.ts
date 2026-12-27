import { expect, it } from "vitest";
import {
  readStudentQuery,
  teacherHref,
  teacherRange,
  teacherRows,
} from "@/lib/dashboard/teacher-insights";

it("keeps student navigation on insights without accepting a different account or classroom-only columns", () => {
  const q = readStudentQuery({
    course: "abc",
    studentId: "other", // dependency-gate-allow(student-id-symbol-review): untrusted account override must be ignored
    userId: "peer",
    role: "TEACHER",
    search: "ทบทวน",
    period: "7d",
    page: "2",
    sort: "due",
    dir: "desc",
  })!;
  expect(q).not.toHaveProperty("studentId"); // dependency-gate-allow(student-id-symbol-review): verify the override is absent
  const href = new URL(teacherHref(q, { page: q.page }), "http://localhost");
  expect(href.pathname).toEqual("/dashboard/insights");
  expect(readStudentQuery(Object.fromEntries(href.searchParams))).toEqual(q);
  expect(readStudentQuery({ assignment: "other" })).toBeNull();
  expect(readStudentQuery({ report: "scores", status: "preview" })).toBeNull();
  expect(readStudentQuery({ report: "scores", sort: "grade" })).toBeNull();
  expect(readStudentQuery({ course: ["ab", "cd"] })).toBeNull();
});
it("keeps the grade whole-course and accepts mark visibility filters, never a teacher preview", () => {
  const q = readStudentQuery({
    report: "scores",
    status: "recorded",
    period: "today",
    sort: "earned",
  })!;
  expect(q.period).toBe("all");
  expect(teacherRange(q, new Date())).toBeNull();
  const result = teacherRows(
    [
      { id: "1", search: "A", status: "blank", values: { earned: null } },
      { id: "2", search: "B", status: "recorded", values: { earned: 0 } },
    ],
    q
  );
  expect(result.rows.map((r) => r.id)).toEqual(["2"]);
});
it("rejects reversed dates, invalid days and undated attendance", () => {
  expect(
    readStudentQuery({ period: "custom", from: "2026-12-29", to: "2026-12-27" })
  ).toBeNull();
  expect(
    readStudentQuery({ period: "custom", from: "2026-02-29", to: "2026-12-27" })
  ).toBeNull();
  expect(readStudentQuery({ report: "attendance", period: "none" })).toBeNull();
  expect(
    readStudentQuery({ report: "submissions", period: "none" })?.period
  ).toBe("none");
});
