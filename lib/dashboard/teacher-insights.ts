import { z } from "zod";
import { bangkokRange } from "./dates";

export const workLabels = {
  SUBMITTED: "ส่งตรงเวลา",
  LATE_SUBMITTED: "ส่งช้า",
  RETURNED: "ส่งคืนให้แก้",
  GRADED: "ตรวจแล้ว",
  NOT_SUBMITTED: "ยังไม่ส่ง",
  DRAFT: "ฉบับร่าง",
};
// Derived filters are not additional chart categories.
export const workFilterLabels = {
  ...workLabels,
  pending: "รอตรวจ",
  overdue: "เกินกำหนด",
};
export function workFlags(row: {
  status: keyof typeof workLabels;
  isOverdue: boolean;
}) {
  if (row.isOverdue) return ["overdue"];
  return row.status === "SUBMITTED" || row.status === "LATE_SUBMITTED"
    ? ["pending"]
    : [];
}
export const attendanceLabels = {
  PRESENT: "มา",
  LATE: "สาย",
  EXCUSED: "ลา",
  ABSENT: "ขาด",
  UNCHECKED: "ยังไม่เช็ก",
};
export const gradeLabels = {
  published: "ประกาศแล้ว",
  preview: "ผลจำลอง",
  waiting: "รอยืนยันเกณฑ์",
  reviewing: "กำลังตรวจสอบ",
  none: "ยังไม่มีผล",
};
export const reportNames = {
  submissions: "การส่งงาน",
  attendance: "การเข้าเรียน",
  scores: "คะแนนและเกรด",
};
export type TeacherParams = Record<string, string | string[] | undefined>;
const columns = {
  submissions: ["name", "title", "due", "submitted", "status", "late"],
  attendance: ["name", "start", "status"],
  scores: ["name", "earned", "percent", "grade", "status"],
};
const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const schema = z.object({
  course: id.optional(),
  report: z
    .enum(["submissions", "attendance", "scores"])
    .default("submissions"),
  period: z
    .enum(["today", "7d", "30d", "custom", "all", "none"])
    .default("30d"),
  from: z.string().optional(),
  to: z.string().optional(),
  assignment: id.optional(),
  status: z.string().optional(),
  search: z.string().trim().max(160).default(""),
  sort: z.string().default("name"),
  dir: z.enum(["asc", "desc"]).default("asc"),
  page: z
    .string()
    .regex(/^[1-9]\d{0,6}$/)
    .transform(Number)
    .default(1),
});
export type TeacherQuery = z.infer<typeof schema>;
export function teacherRange(q: TeacherQuery, now: Date) {
  if (q.report === "scores" || q.period === "none") return null;
  return bangkokRange(
    q.period === "custom"
      ? { preset: "custom", from: q.from!, to: q.to! }
      : { preset: q.period },
    now
  );
}
export const markLabels = { recorded: "มีคะแนน", blank: "ยังไม่กรอก" };
export function readTeacherQuery(params: TeacherParams) {
  return readQuery(params, false);
}
export function readStudentQuery(params: TeacherParams) {
  return readQuery(params, true);
}
function readQuery(params: TeacherParams, personal: boolean) {
  const result = schema.safeParse(
    Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""))
  );
  if (!result.success) return null;
  const q = result.data;
  if (personal) {
    if (q.assignment) return null;
    const fields = {
      submissions: ["name", "due", "submitted", "status"],
      attendance: ["name", "status"],
      scores: ["name", "earned", "possible", "published"],
    };
    if (!fields[q.report].includes(q.sort)) return null;
  } else if (!columns[q.report].includes(q.sort)) return null;
  if (q.report !== "submissions") delete q.assignment;
  if (q.report === "scores") q.period = "all";
  if (q.report === "attendance" && q.period === "none") return null;
  if (q.period !== "custom") {
    delete q.from;
    delete q.to;
  }
  if (q.status) {
    const allowed =
      q.report === "attendance"
        ? Object.hasOwn(attendanceLabels, q.status)
        : q.report === "submissions"
          ? Object.hasOwn(workFilterLabels, q.status)
          : personal
            ? Object.hasOwn(markLabels, q.status)
            : Object.hasOwn(gradeLabels, q.status) ||
              /^grade:(0|1|1\.5|2|2\.5|3|3\.5|4)$/.test(q.status);
    if (!allowed) return null;
  }
  try {
    teacherRange(q, new Date());
  } catch {
    return null;
  }
  return q;
}

export function teacherHref(
  q: TeacherQuery,
  change: Partial<TeacherQuery> = {},
  anchor = ""
) {
  const next = { ...q, ...change, page: change.page ?? 1 };
  const params = new URLSearchParams({ tab: "reports" });
  for (const [k, v] of Object.entries(next)) {
    if (
      !v ||
      (k === "page" && v === 1) ||
      (k === "dir" && v === "asc") ||
      (k === "sort" && v === "name") ||
      (k === "period" && (next.report === "scores" || v === "30d")) ||
      ((k === "from" || k === "to") && next.period !== "custom") ||
      (k === "assignment" && next.report !== "submissions")
    )
      continue;
    params.set(k, String(v));
  }
  return "/dashboard/insights?" + params + anchor;
}
export const teacherPageSize = 25;
const collator = new Intl.Collator("th", {
  numeric: true,
  sensitivity: "base",
});
type Cell = string | number | null;
export type ReportRecord = {
  id: string;
  status: string;
  values: Record<string, Cell>;
  search: string;
  flags?: string[];
};
export function teacherRows<T extends ReportRecord>(
  rows: T[],
  q: TeacherQuery,
  all = false
) {
  const needle = q.search.normalize().toLocaleLowerCase("th");
  const matched = rows.filter(
    (r) =>
      (!q.status || q.status === r.status || r.flags?.includes(q.status)) &&
      r.search.normalize().toLocaleLowerCase("th").includes(needle)
  );
  matched.sort((a, b) => {
    const av = a.values[q.sort] ?? null,
      bv = b.values[q.sort] ?? null;
    if ((av === null) !== (bv === null)) return av === null ? 1 : -1;
    const cmp =
      typeof av === "number" && typeof bv === "number"
        ? av - bv
        : collator.compare(String(av), String(bv));
    return (
      (q.dir === "asc" ? cmp : -cmp) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  });
  return all
    ? { total: matched.length, pages: 1, page: 1, offset: 0, rows: matched }
    : teacherPage(matched, q);
}

export function teacherPage<T>(matched: T[], q: TeacherQuery) {
  const total = matched.length,
    pages = Math.max(1, Math.ceil(total / teacherPageSize)),
    page = Math.min(pages, q.page),
    offset = (page - 1) * teacherPageSize;
  return {
    total,
    pages,
    page,
    offset,
    rows: matched.slice(offset, offset + teacherPageSize),
  };
}
