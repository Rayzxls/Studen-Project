// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { teacherExport, teacherSnapshot } from "@/lib/dashboard/export-teacher";
import { ExportLimit } from "@/lib/dashboard/export-model";
import { readTeacherInsights } from "@/lib/dashboard/teacher-reports";
import { readTeacherQuery } from "@/lib/dashboard/teacher-insights";
import { attendanceSummary } from "@/lib/attendance/metrics";
import { submissionSnapshot } from "@/lib/dashboard/submission-metrics";
import { standardPolicy } from "@/lib/scoring/publication";
import { Forbidden, Unauthorized } from "@/lib/errors";

const api = vi.hoisted(() => ({
  role: vi.fn(),
  courses: vi.fn(),
  assignments: vi.fn(),
  attendance: vi.fn(),
  board: vi.fn(),
  work: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: api.role }));
vi.mock("@/lib/db/client", () => ({
  db: {
    courseOffering: { findMany: api.courses },
    assignment: { findMany: api.assignments },
  },
}));
vi.mock("@/lib/dashboard/submissions", () => ({
  getTeacherSubmissionSnapshot: api.work,
}));
vi.mock("@/lib/dashboard/teacher-attendance", () => ({
  getTeacherAttendanceReport: api.attendance,
}));
vi.mock("@/lib/scoring/queries", () => ({ readTeacherReport: api.board }));

const now = new Date("2026-10-31T17:01:00Z");
const course = {
  id: "owned",
  name: "คณิตศาสตร์",
  subjectCode: "00123",
  learnerGroupLabel: "ม.1/2",
  academicPeriodLabel: "1/2569",
  archivedAt: null,
};
const params = { course: course.id, report: "attendance" };

beforeEach(() => {
  vi.resetAllMocks();
  api.role.mockResolvedValue({ user: { id: "teacher" } });
  api.courses.mockResolvedValue([course]);
});

it("does not report a zero percent rate without a denominator", async () => {
  api.attendance.mockResolvedValue({
    totalSessions: 0,
    rows: [],
    ...attendanceSummary({ PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 }, 0),
  });
  api.assignments.mockResolvedValue([]);
  api.work.mockResolvedValue({ course, ...submissionSnapshot([], [], now) });
  const att = await teacherExport(params, now, 1);
  const work = await teacherExport({ course: course.id }, now, 1);
  expect(att!.summary).toContain("ยังไม่มีผลเช็กชื่อ");
  expect(work!.summary).toContain("ไม่มีงานที่ต้องส่งในช่วงนี้");
  expect([...att!.summary, ...work!.summary].join(" ")).not.toMatch(/0%|0\/0/);
});

it("returns every sorted match and binds the version to other pages, the range and the course", async () => {
  const rows = Array.from({ length: 52 }, (_, i) => ({
    id: "record-" + (52 - i),
    name: "นที ใจดี",
    startsAt: new Date(+now + i * 60000),
    status: i % 2 ? "PRESENT" : "UNCHECKED",
  }));
  api.attendance.mockResolvedValue({
    totalSessions: 52,
    rows,
    ...attendanceSummary(
      { PRESENT: 26, LATE: 0, ABSENT: 0, EXCUSED: 0 },
      rows.length
    ),
  });
  const q = {
    ...params,
    period: "today",
    sort: "start",
    dir: "desc",
    search: "นที",
    status: "PRESENT",
  };
  const screen = await readTeacherInsights(readTeacherQuery(q)!, now);
  expect(screen!.page.rows).toHaveLength(25);
  const download = await teacherExport({ ...q, page: "2" }, now, 26);
  expect(download!.rows).toHaveLength(26);
  expect(download!.headers.length).toBe(download!.widths.length);
  expect(download!.rows[0][1]).toContain("00:52");
  expect(download!.rows[25][1]).toContain("00:02");
  expect(download!.summary).toContain("พบ 26 จาก 52 รายการ");
  expect(download!.summary).toContain("ยังไม่เช็ก 26 ครั้ง");
  expect(download!.filters.join(" ")).toContain("00123");
  expect(download!.version).toBe(teacherSnapshot(screen!, course));
  expect(download!.version).not.toBe(
    teacherSnapshot(screen!, { ...course, name: "เปลี่ยนแล้ว" })
  );
  expect(api.attendance).toHaveBeenCalledWith(course.id, {
    from: new Date("2026-10-31T17:00:00Z"),
    toExclusive: new Date("2026-11-01T17:00:00Z"),
  });
  const nextDay = await teacherExport(q, new Date(+now + 86400000), 26);
  expect(nextDay!.version).not.toBe(download!.version);
  rows[1].name = "นที ท้ายตาราง";
  expect((await teacherExport(q, now, 26))!.version).not.toBe(
    download!.version
  );
  await expect(teacherExport(q, now, 25)).rejects.toThrow(ExportLimit);
  expect(
    (await teacherExport({ ...q, search: "ไม่พบ" }, now, 1))!.rows
  ).toEqual([]);
});

it("uses the same selected assignment, version lateness and unfiltered denominator as the teacher", async () => {
  const ids = ["a", "b", "c", "d"];
  const assignment = { id: "chosen", title: "คำนวณ, ทบทวน" };
  api.assignments.mockResolvedValue([assignment]);
  const statuses = [
    "SUBMITTED",
    "LATE_SUBMITTED",
    "RETURNED",
    "DRAFT",
  ] as const;
  api.work.mockResolvedValue({
    course,
    ...submissionSnapshot(
      ids.map((id) => ({
        id,
        enrolledAt: new Date(0),
        student: { firstName: "กานต์", lastName: id },
      })),
      [
        {
          ...assignment,
          dueAt: new Date(+now - 500),
          submissions: ids.map((enrollmentId, i) => ({
            enrollmentId,
            status: statuses[i],
            _count: { versions: 2 },
            versions: [{ submittedAt: now, isLate: i !== 0 }],
          })),
        },
      ],
      now
    ),
  });
  const base = {
    course: course.id,
    assignment: assignment.id,
    report: "submissions",
    period: "all",
  };
  const result = await teacherExport(
    { ...base, status: "pending", dir: "desc" },
    now,
    2
  );
  expect(api.work).toHaveBeenCalledWith(
    "teacher",
    course.id,
    { assignmentId: "chosen", due: null },
    now
  );
  expect(result!.summary).toEqual([
    "พบ 2 จาก 4 รายการ",
    "ส่งแล้ว 3/4 ชิ้น (75%)",
    "รอตรวจ 2 ชิ้น",
  ]);
  expect(result!.filters.join(" ")).toContain(assignment.title);
  expect(result!.rows.map((r) => r.slice(4))).toEqual([
    ["ส่งช้า", "ใช่"],
    ["ส่งตรงเวลา", "ไม่"],
  ]);
  expect(
    (await teacherExport({ ...base, status: "overdue" }, now, 1))!.rows[0][4]
  ).toBe("ฉบับร่าง · เกินกำหนด");
  await teacherExport({ ...base, period: "none" }, now, 4);
  expect(api.work).toHaveBeenLastCalledWith(
    "teacher",
    course.id,
    { assignmentId: "chosen", due: "none" },
    now
  );
});

it.each(["PUBLISHED", "WITHDRAWN"])(
  "keeps zero, blanks and %s grades distinct without draft marks or private data",
  async (state) => {
    const published = state === "PUBLISHED";
    api.board.mockResolvedValue({
      gradeReport: {
        courseName: course.name,
        version: 2,
        state,
        issuedAt: now,
        publishedAt: published ? now : null,
        policy: standardPolicy,
      },
      items: [
        {
          id: "live",
          name: "สอบ",
          fullScore: 50,
          position: 1,
          publishedAt: now,
        },
        {
          id: "draft",
          name: "private-draft",
          fullScore: 50,
          position: 2,
          publishedAt: null,
        },
      ],
      rows: [0, null, 40].map((score, i) => ({
        enrollmentId: "e" + i,
        firstName: "นที",
        lastName: "ลำดับ " + i,
        removedAt: null,
        officialGrade: published ? (score === 40 ? 4 : 0) : null,
        entries: [
          ...(score === null
            ? []
            : [{ scoreItemId: "live", value: score, note: "private-note" }]),
          { scoreItemId: "draft", value: 50, note: null },
        ],
      })),
    });
    const q = {
      course: course.id,
      report: "scores",
      period: "today",
      assignment: "stale",
    };
    const report = await teacherExport(q, now, 3);
    expect(api.board).toHaveBeenCalledWith(course.id, "teacher");
    expect(report!.filters).toContain("ทั้งรายวิชา");
    expect(report!.rows[0].slice(1)).toEqual([
      0,
      50,
      0,
      0,
      0,
      published ? "ประกาศแล้ว" : "ผลจำลอง",
      "สอบ: 0/50",
    ]);
    expect(report!.rows[1][7]).toBe("สอบ: ว่าง/50");
    expect(report!.rows[2].slice(1, 6)).toEqual([40, 50, 80, 80, 4]);
    expect(JSON.stringify(report)).not.toMatch(/private|stale/);
    expect(
      (await teacherExport({ ...q, status: "grade:0" }, now, 3))!.rows
    ).toHaveLength(published ? 2 : 0);
  }
);

it("rejects invalid, unauthenticated, unowned and stale selections and never substitutes a different course", async () => {
  expect(await teacherExport({ report: "scores" }, now, 10)).toBeNull();
  expect(
    await teacherExport({ ...params, period: "none" }, now, 10)
  ).toBeNull();
  expect(api.courses).not.toHaveBeenCalled();
  for (const failure of [new Forbidden(), new Unauthorized()]) {
    api.role.mockRejectedValueOnce(failure);
    expect(await teacherExport(params, now, 10)).toBeNull();
  }
  api.courses.mockResolvedValueOnce([]);
  expect(
    await teacherExport({ ...params, teacherId: "other" }, now, 10)
  ).toBeNull();
  expect(api.courses).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: course.id, teacherId: "teacher" } })
  );
  expect(api.attendance).not.toHaveBeenCalled();
  api.assignments.mockResolvedValue([]);
  expect(
    await teacherExport({ course: course.id, assignment: "other" }, now, 10)
  ).toBeNull();
  expect(api.work).not.toHaveBeenCalled();
  api.attendance.mockRejectedValueOnce(Error("unavailable"));
  await expect(teacherExport(params, now, 10)).rejects.toThrow("unavailable");
});
