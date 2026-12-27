import "server-only";
import { STATUS_PRESENTATION } from "@/components/admin/account-status-badge";
import { DIRECTORY_STATUSES, ROLE_LABELS } from "@/lib/admin/user-directory";
import { getAuditSummary, getSchoolDetails } from "./admin-details";
import { readInsights, selectedPeriod } from "./admin-insights";
import { getSchoolMetrics } from "./admin-school";
import { bangkokRange } from "./dates";
import { snapshot, type ExportSheet } from "./export-model";

type School = Awaited<ReturnType<typeof getSchoolMetrics>>;
type Details = Awaited<ReturnType<typeof getSchoolDetails>>;
type Audit = Awaited<ReturnType<typeof getAuditSummary>>;

const date = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});
const lifecycle = { active: "กำลังใช้งาน", archive: "สิ้นสุดแล้ว" };

export function schoolSnapshot(school: School, details: Details, audit: Audit) {
  // Including the audit window prevents yesterday's relative period being
  // silently reused after midnight, even if both days are otherwise identical.
  return snapshot([
    school,
    details.total,
    details.revision,
    audit.href,
    audit.counts,
  ]);
}

export async function schoolExport(
  params: Record<string, string>,
  now: Date,
  limit: number
): Promise<ExportSheet | null> {
  const q = readInsights(params);
  if (!q) return null;
  const period = selectedPeriod(q);
  const range = bangkokRange(period, now);
  // Each dashboard reader checks ADMIN. Check the bounded table first so
  // oversized requests never load the full school history.
  const details = await getSchoolDetails(
    { ...q, created: q.scope === "created" ? range : null },
    limit
  );
  const [school, audit] = await Promise.all([
    getSchoolMetrics(
      { role: q.role, status: q.status, lifecycle: q.lifecycle, period },
      now
    ),
    getAuditSummary(period, now),
  ]);

  const users = q.view === "users";
  const dates = range
    ? date.formatRange(range.from, new Date(+range.toExclusive - 1))
    : "ทุกช่วงเวลา";
  const filters = [
    "วันสร้างและวันเกิดเหตุการณ์: " + dates + " (เวลาไทย)",
    [
      q.role ? ROLE_LABELS[q.role] : "ทุกประเภทผู้ใช้",
      q.status
        ? "บัญชี: " + STATUS_PRESENTATION[q.status].label
        : "ทุกสถานะบัญชี",
      q.lifecycle ? "รายวิชา: " + lifecycle[q.lifecycle] : "ทุกสถานะรายวิชา",
    ].join(" · "),
    [
      users ? "ผู้ใช้งาน (ไม่ระบุชื่อ)" : "รายวิชา",
      q.scope === "created" ? "สร้างใหม่ในช่วงที่เลือก" : "สถานะปัจจุบัน",
      (q.sort === "name" ? "เรียงตามชื่อ" : "เรียงตามวันที่สร้าง") +
        (q.dir === "asc" ? " จากน้อยไปมาก" : " จากมากไปน้อย"),
      // Directory queries can contain an email, identifier or personal name.
      ...(q.search ? [users ? "กรองตามคำค้น" : "ค้นหา: " + q.search] : []),
    ].join(" · "),
  ];

  // Search limits the detail table, not the current-status or creation charts.
  const accountTotal = school.accounts.reduce((sum, row) => sum + row.count, 0);
  const roles = (["TEACHER", "STUDENT", "ADMIN"] as const)
    .filter((role) => !q.role || q.role === role)
    .map(
      (role) =>
        ROLE_LABELS[role] +
        " " +
        school.accounts
          .filter((row) => row.role === role)
          .reduce((sum, row) => sum + row.count, 0)
    );
  const accounts = DIRECTORY_STATUSES.filter(
    (status) => !q.status || q.status === status
  ).map(
    (status) =>
      STATUS_PRESENTATION[status].label +
      " " +
      school.accounts
        .filter((row) => row.status === status)
        .reduce((sum, row) => sum + row.count, 0)
  );
  const courses = (["active", "archive"] as const)
    .filter((state) => !q.lifecycle || q.lifecycle === state)
    .map((state) => lifecycle[state] + " " + school.courses[state]);
  const newUsers = school.created.reduce((sum, day) => sum + day.accounts, 0);
  const newCourses = school.created.reduce((sum, day) => sum + day.courses, 0);
  const { CRITICAL, IMPORTANT, VERBOSE } = audit.counts;

  const summary = [
    ["บัญชีปัจจุบัน " + accountTotal, ...accounts].join(" · "),
    "แยกตามประเภท: " + roles.join(" · "),
    "บัญชีนิรนามทั้งระบบ " + school.anonymizedTotal + " (ไม่รวมในยอดบัญชี)",
    [
      "รายวิชาปัจจุบัน " + (school.courses.active + school.courses.archive),
      ...courses,
    ].join(" · "),
    "สร้างใหม่ในช่วงที่เลือก: บัญชี " + newUsers + " · รายวิชา " + newCourses,
    "เหตุการณ์ในช่วงที่เลือก: วิกฤต " +
      CRITICAL +
      " · สำคัญ " +
      IMPORTANT +
      " · ทั่วไป " +
      VERBOSE,
  ];

  return {
    title: "รายงานภาพรวมโรงเรียน",
    version: schoolSnapshot(school, details, audit),
    filters,
    summary,
    headers: users
      ? ["ลำดับ", "ประเภทผู้ใช้", "สถานะบัญชี", "วันที่สร้าง"]
      : [
          "ลำดับ",
          "รายวิชา",
          "รหัสวิชา",
          "กลุ่มเรียน",
          "ภาคเรียน",
          "สถานะ",
          "วันที่สร้าง",
        ],
    widths: users ? [12, 31, 31, 26] : [7, 24, 12, 12, 16, 14, 15],
    rows: details.rows.map((row, i) => [
      i + 1,
      ...(users
        ? [row.role ? ROLE_LABELS[row.role] : null]
        : [
            row.name,
            row.subjectCode ?? null,
            row.learnerGroupLabel ?? null,
            row.academicPeriodLabel ?? null,
          ]),
      row.status === "active" || row.status === "archive"
        ? lifecycle[row.status]
        : STATUS_PRESENTATION[row.status].label,
      date.format(row.createdAt),
    ]),
  };
}
