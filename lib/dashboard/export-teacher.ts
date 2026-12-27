import "server-only";
import { Forbidden, Unauthorized } from "@/lib/errors";
import { snapshot, type ExportSheet } from "./export-model";
import {
  readTeacherQuery,
  reportNames,
  teacherRange,
  type TeacherQuery,
} from "./teacher-insights";
import {
  readTeacherInsights,
  teacherLabels,
  teachingCourses,
  type TeacherReport,
  type TeachingCourse,
} from "./teacher-reports";

const day = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});
const local = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Bangkok",
});
const orderNames: Record<string, string> = {
  name: "นักเรียน",
  title: "งาน",
  due: "กำหนดส่ง",
  submitted: "ส่งล่าสุด",
  status: "สถานะ",
  late: "ส่งช้า",
  start: "วันและเวลาเริ่มคาบ",
  earned: "คะแนนที่ได้",
  percent: "ร้อยละ",
  grade: "เกรด",
};

export function teacherSnapshot(
  data: TeacherReport,
  c: TeachingCourse
): string {
  return snapshot([
    c,
    data.page.version,
    data.stats,
    data.kind === "submissions" ? data.assignments : null,
  ]);
}

function describeFilters(
  data: TeacherReport,
  c: TeachingCourse,
  q: TeacherQuery,
  now: Date
) {
  const course = [
    c.name,
    c.subjectCode,
    c.learnerGroupLabel,
    c.academicPeriodLabel,
    c.archivedAt && "สิ้นสุดแล้ว",
  ]
    .filter(Boolean)
    .join(" · ");
  const range = teacherRange(q, now);
  const dates = range
    ? day.formatRange(range.from, new Date(+range.toExclusive - 1))
    : q.period === "none"
      ? "งานไม่มีกำหนดส่ง"
      : "ทุกช่วงเวลา";
  const scope =
    data.kind === "scores"
      ? "ทั้งรายวิชา"
      : data.kind === "attendance"
        ? "วันเริ่มคาบ: " + dates + " (เวลาไทย)"
        : "งาน: " +
          (data.assignments.find((a) => a.id === q.assignment)?.title ??
            "ทั้งหมด") +
          " · กำหนดส่ง: " +
          dates +
          " (เวลาไทย)";
  const options = [
    "สถานะ: " + (q.status ? teacherLabels(data)[q.status] : "ทั้งหมด"),
    q.search && "ค้นหา: " + q.search,
    "เรียงตาม" +
      orderNames[q.sort] +
      (q.dir === "asc" ? " (น้อยไปมาก)" : " (มากไปน้อย)"),
  ];
  return [course, scope, options.filter(Boolean).join(" · ")];
}

const rate = (value: number | null) => (value === null ? "—" : value + "%");
const matches = (total: number, base: number) =>
  "พบ " + total + " จาก " + base + " รายการ";

function project(
  data: TeacherReport
): Pick<ExportSheet, "summary" | "headers" | "widths" | "rows"> {
  // Summaries keep the original denominator even when only one status is selected.
  if (data.kind === "submissions") {
    const { required, submitted, submitRate, pendingReview } = data.stats;
    return {
      summary: [
        matches(data.page.total, required),
        required
          ? `ส่งแล้ว ${submitted}/${required} ชิ้น (${rate(submitRate)})`
          : "ไม่มีงานที่ต้องส่งในช่วงนี้",
        "รอตรวจ " + pendingReview + " ชิ้น",
      ],
      headers: ["นักเรียน", "งาน", "กำหนดส่ง", "ส่งล่าสุด", "สถานะ", "ส่งช้า"],
      widths: [20, 24, 16, 16, 16, 8],
      rows: data.page.rows.map(({ values, row }) => [
        values.name,
        row.title,
        row.dueAt ? local.format(row.dueAt) : "ไม่มีกำหนด",
        row.submittedAt ? local.format(row.submittedAt) : null,
        values.status + (row.isOverdue ? " · เกินกำหนด" : ""),
        row.isLate === null ? null : row.isLate ? "ใช่" : "ไม่",
      ]),
    };
  }
  if (data.kind === "attendance") {
    const { totalSessions, marked, attended, roundedRate, notMarkedYet } =
      data.stats;
    return {
      summary: [
        matches(data.page.total, marked + notMarkedYet),
        totalSessions + " คาบ",
        marked
          ? `มาและสาย ${attended}/${marked} ครั้งที่เช็กแล้ว (${rate(roundedRate)})`
          : "ยังไม่มีผลเช็กชื่อ",
        "ยังไม่เช็ก " + notMarkedYet + " ครั้ง",
      ],
      headers: ["นักเรียน", "วันและเวลาเริ่มคาบ", "สถานะ"],
      widths: [40, 35, 25],
      rows: data.page.rows.map(({ values, row }) => [
        row.name,
        local.format(row.startsAt),
        values.status,
      ]),
    };
  }
  const {
    official,
    published,
    status,
    revision,
    publishedAt,
    rounding,
    items,
    drafts,
  } = data.stats;
  return {
    summary: [
      matches(data.page.total, official.active),
      status +
        (published
          ? " · รุ่น " + revision + " · " + publishedAt
          : " · ผลจำลองสำหรับครูเท่านั้น"),
      rounding,
      official.active
        ? `มีเกรดทางการ ${official.graded}/${official.active} คน`
        : "ไม่มีนักเรียนในรายวิชา",
      `เผยแพร่ ${items.length} รายการ · ไม่รวมฉบับร่าง ${drafts} รายการ`,
    ],
    headers: [
      "นักเรียน",
      "ได้",
      "เต็ม",
      "ร้อยละ",
      "ใช้ตัดเกรด (%)",
      "เกรด",
      "สถานะ",
      "คะแนนย่อย",
    ],
    widths: [19, 6, 6, 10, 12, 7, 15, 25],
    rows: data.page.rows.map(({ values, row }) => [
      row.name,
      row.earned,
      row.possible,
      row.percent === null ? null : Number(row.percent.toFixed(4)),
      row.gradePercent === null ? null : Number(row.gradePercent.toFixed(4)),
      row.grade ?? row.previewGrade,
      values.status + (row.rounding === rounding ? "" : " · " + row.rounding),
      items
        .map(
          (item, i) =>
            item.name + ": " + (row.marks[i] ?? "ว่าง") + "/" + item.fullScore
        )
        .join(" · ") || null,
    ]),
  };
}

export async function teacherExport(
  params: Record<string, string>,
  now: Date,
  limit: number
): Promise<ExportSheet | null> {
  const q = readTeacherQuery(params);
  if (!q?.course) return null;
  try {
    const [course] = await teachingCourses(q.course);
    if (!course) return null;
    const data = await readTeacherInsights(q, now, limit);
    if (!data) return null;
    return {
      title: "รายงาน" + reportNames[data.kind],
      filters: describeFilters(data, course, q, now),
      version: teacherSnapshot(data, course),
      ...project(data),
    };
  } catch (error) {
    if (error instanceof Forbidden || error instanceof Unauthorized)
      return null;
    throw error;
  }
}
