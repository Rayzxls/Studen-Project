import { expect, it } from "vitest";
import {
  readTeacherQuery,
  teacherHref,
  teacherRange,
  teacherRows,
  type ReportRecord,
  type TeacherParams,
} from "@/lib/dashboard/teacher-insights";

function query(params: TeacherParams = {}) {
  const q = readTeacherQuery(params);
  if (!q) throw Error("invalid test query");
  return q;
}

const now = new Date("2026-12-31T17:01:00Z");

it("defaults to the last 30 Bangkok dates and accepts no caller-supplied identity", () => {
  const q = query({
    course: "",
    status: "",
    teacherId: "other",
    role: "ADMIN",
    scope: "all",
    page: "",
  });
  expect(q).toEqual({
    report: "submissions",
    period: "30d",
    sort: "name",
    dir: "asc",
    page: 1,
    search: "",
  });
  expect(teacherRange(q, now)).toEqual({
    from: new Date("2026-12-02T17:00Z"),
    toExclusive: new Date("2027-01-01T17:00Z"),
  });
});

it("preserves a Thai search, course, assignment, dates and ordering on pagination; chart changes reset the page", () => {
  const q = query({
    course: "course-1",
    assignment: "task_2",
    period: "custom",
    from: "2028-02-29",
    to: "2028-03-01",
    status: "pending",
    search: "  มะลิ & งาน #3  ",
    sort: "due",
    dir: "desc",
    page: "2",
  });
  expect(teacherRange(q, now)).toEqual({
    from: new Date("2028-02-28T17:00Z"),
    toExclusive: new Date("2028-03-01T17:00Z"),
  });
  const link = new URL(
    teacherHref(q, { page: 3 }, "#records"),
    "https://example.test"
  );
  expect(link.pathname).toBe("/dashboard/insights");
  expect(link.hash).toBe("#records");
  expect(link.searchParams.get("tab")).toBe("reports");
  expect(readTeacherQuery(Object.fromEntries(link.searchParams))).toEqual({
    ...q,
    page: 3,
    search: "มะลิ & งาน #3",
  });
  const changed = new URL(
    teacherHref(q, { status: "GRADED", search: "", period: "all" }),
    "https://example.test"
  );
  expect(Object.fromEntries(changed.searchParams)).toEqual({
    tab: "reports",
    report: "submissions",
    course: "course-1",
    assignment: "task_2",
    period: "all",
    status: "GRADED",
    sort: "due",
    dir: "desc",
  });
  expect(q.page).toBe(2);
});

it("keeps undated work distinct from all work, never restricts whole-course grades by assignment or due date", () => {
  for (const period of ["none", "all"]) {
    const q = query({ period, assignment: "work" });
    expect(teacherRange(q, now)).toBeNull();
    expect(
      new URL(teacherHref(q), "https://example.test").searchParams.get("period")
    ).toBe(period);
  }
  const scores = query({
    course: "c",
    report: "scores",
    period: "custom",
    from: "2026-01-02",
    to: "2026-01-03",
    assignment: "stale",
    status: "grade:0",
  });
  expect(scores).toEqual({
    course: "c",
    report: "scores",
    period: "all",
    status: "grade:0",
    search: "",
    sort: "name",
    dir: "asc",
    page: 1,
  });
  expect(teacherRange(scores, now)).toBeNull();
  expect(teacherHref(scores)).not.toMatch(/assignment=|period=|from=|to=/);
  const attendance = query({
    report: "attendance",
    period: "today",
    assignment: "stale",
    sort: "start",
    status: "UNCHECKED",
  });
  expect(attendance.assignment).toBeUndefined();
  expect(teacherRange(attendance, now)).toEqual({
    from: new Date("2026-12-31T17:00Z"),
    toExclusive: new Date("2027-01-01T17:00Z"),
  });
});

it.each([
  { course: ["mine", "other"] },
  { assignment: "../other" },
  { page: "0" },
  { page: "1.4" },
  { page: "10000000" },
  { search: "ก".repeat(161) },
  { status: "constructor" },
  { report: "admin" },
  { report: "attendance", sort: "submitted" },
  { report: "attendance", period: "none" },
  { report: "scores", status: "grade:0.5" },
  { report: "scores", status: "pending" },
  { status: "UNCHECKED" },
  { dir: "unknown" },
  { period: "custom", from: "2026-02-28" },
  { period: "custom", from: "2026-02-29", to: "2026-03-01" },
  { period: "custom", from: "2026-02-28", to: "2026-02-27" },
])("rejects invalid or cross-report filters: %o", (params) => {
  expect(readTeacherQuery(params)).toBeNull();
});

it("sorts identical Thai names by stable ID across pages and clamps after filtering without mutating input", () => {
  const rows = Array.from({ length: 52 }, (_, i) => ({
    id: String(51 - i).padStart(2, "0"),
    status: i % 2 ? "PRESENT" : "UNCHECKED",
    search: "สมใจ ดีงาม",
    values: { name: "สมใจ ดีงาม" },
  }));
  for (const dir of ["asc", "desc"]) {
    const page = teacherRows(
      rows,
      query({ report: "attendance", page: "2", dir })
    );
    expect(page).toMatchObject({ total: 52, offset: 25, pages: 3, page: 2 });
    expect(page.rows).toHaveLength(25);
    expect(page.rows[0].id).toBe("25");
    expect(page.rows[24].id).toBe("49");
  }
  const filtered = teacherRows(
    rows,
    query({ report: "attendance", status: "UNCHECKED", page: "99" })
  );
  expect(filtered).toMatchObject({
    total: 26,
    page: 2,
    pages: 2,
    offset: 25,
    rows: [{ id: "51" }],
  });
  expect(rows[0].id).toBe("51");
  expect(
    teacherRows(
      rows,
      query({ report: "attendance", search: "ไม่พบ", page: "3" })
    )
  ).toEqual({ total: 0, page: 1, pages: 1, offset: 0, rows: [] });
});

it("matches Thai student and assignment names with pending/overdue flags; null due dates are last in both directions", () => {
  const rows: ReportRecord[] = [
    {
      id: "a",
      search: "กานต์ งาน 10",
      values: { title: "งาน 10", due: 100 },
      status: "LATE_SUBMITTED",
      flags: ["pending"],
    },
    {
      id: "b",
      search: "กานต์ งาน 2",
      values: { title: "งาน 2", due: 10 },
      status: "DRAFT",
      flags: ["overdue"],
    },
    {
      id: "c",
      search: "มะลิ Cafe\u0301",
      values: { title: "Cafe", due: null },
      status: "SUBMITTED",
      flags: ["pending"],
    },
  ];
  const ids = (p: TeacherParams) =>
    teacherRows(rows, query(p)).rows.map((r) => r.id);
  expect(ids({ search: " งาน ", sort: "title" })).toEqual(["b", "a"]);
  expect(ids({ search: "กานต์", status: "pending" })).toEqual(["a"]);
  expect(ids({ search: "CAFÉ", status: "SUBMITTED" })).toEqual(["c"]);
  expect(ids({ status: "overdue" })).toEqual(["b"]);
  expect(ids({ sort: "due" })).toEqual(["b", "a", "c"]);
  expect(ids({ sort: "due", dir: "desc" })).toEqual(["a", "b", "c"]);
});

it("official grade 0 is distinct from a zero preview, missing results and pending reviews", () => {
  const rows: ReportRecord[] = [
    { id: "a", search: "ก", status: "preview", values: { grade: 0 } },
    {
      id: "b",
      search: "ข",
      status: "published",
      values: { grade: 0 },
      flags: ["grade:0"],
    },
    {
      id: "c",
      search: "ค",
      status: "published",
      values: { grade: 3.5 },
      flags: ["grade:3.5"],
    },
    { id: "d", search: "ง", status: "reviewing", values: { grade: null } },
    { id: "e", search: "จ", status: "none", values: { grade: null } },
  ];
  const ids = (status?: string) =>
    teacherRows(
      rows,
      query({ report: "scores", sort: "grade", status })
    ).rows.map((r) => r.id);
  expect(ids()).toEqual(["a", "b", "c", "d", "e"]);
  expect(ids("grade:0")).toEqual(["b"]);
  expect(ids("grade:3.5")).toEqual(["c"]);
  expect(ids("published")).toEqual(["b", "c"]);
  expect(ids("preview")).toEqual(["a"]);
  expect(ids("reviewing")).toEqual(["d"]);
});
