import type { TeacherAttendanceSummary } from "@/lib/attendance/queries";
import { attendanceSummary } from "@/lib/attendance/metrics";
import { courseScoreMetrics } from "@/lib/dashboard/scores";
import type { TeacherScoreboard } from "@/lib/scoring/queries";
import { buildCsv } from "@/lib/report/csv";
import { gradeReport, roundingLabel } from "./grades";

export function buildTeacherScoreCsv(scoreboard: TeacherScoreboard): string {
  const headers = [
    "ชื่อ",
    "นามสกุล",
    "สถานะสมาชิก",
    ...scoreboard.items.map(
      (item) =>
        `${item.name} (${item.publishedAt ? "เผยแพร่แล้ว" : "ร่าง"} / ${item.fullScore})`
    ),
    "คะแนนรวมที่เผยแพร่",
    "คะแนนเต็มที่เผยแพร่",
    "เปอร์เซ็นต์",
    "เกรดรายวิชา",
  ];

  const rows = scoreboard.rows.map((row) => {
    const entryByItem = new Map(
      row.entries.map((entry) => [entry.scoreItemId, entry.value])
    );
    const metrics = courseScoreMetrics({
      items: scoreboard.items,
      entries: row.entries,
      officialGrade: row.officialGrade,
      historicalTotals: row.frozenTotals,
      reviewing: row.reviewing,
      waitingPolicy: row.waitingPolicy,
    });

    return [
      row.firstName,
      row.lastName,
      row.removedAt ? "ออกจากรายวิชาแล้ว" : "กำลังเรียน",
      ...scoreboard.items.map((item) => entryByItem.get(item.id) ?? null),
      metrics.earned,
      metrics.possible,
      metrics.percent?.toFixed(2) ?? null,
      row.waitingPolicy
        ? "รอครูยืนยันเกณฑ์"
        : row.reviewing
          ? "อยู่ระหว่างตรวจสอบ"
          : (metrics.grade?.toFixed(1) ?? null),
    ];
  });

  if (!scoreboard.gradeReport) return buildCsv(headers, rows);
  const report = gradeReport(scoreboard);
  const results = new Map(
    report.rows.map((r) => [r.person.enrollmentId, r.result])
  );
  const labels = [
    "ร้อยละก่อนปัด",
    "ร้อยละใช้ตัดเกรด",
    "เกรดจำลอง",
    "รายวิชา",
    "สถานะรายงาน",
    "รุ่น",
    "วันประกาศ",
    "วันออกรายงาน (ไทย)",
    "วิธีปัดเศษ",
    "สรุปเฉพาะผู้เรียนปัจจุบัน",
  ];
  const info = (rounding = report.rounding) => [
    report.course,
    report.status,
    report.revision,
    report.publishedAt,
    report.issued,
    rounding,
    report.published && report.official.excluded > 0
      ? report.summary + " · ไม่นับในกราฟ " + report.official.excluded + " คน"
      : report.summary,
  ];
  const data = rows.map((row, i) => {
    const person = scoreboard.rows[i];
    const r = results.get(person.enrollmentId);
    const rounding =
      person.preserved && report.published && !person.reviewing
        ? roundingLabel(person.preserved.policy.rounding) + " (คงเกรดเดิม)"
        : undefined;
    return [
      ...row,
      r?.rawPercent,
      r?.gradePercent,
      report.published ? null : r?.grade,
      ...info(rounding),
    ];
  });
  if (!data.length)
    data.push([...Array(headers.length + 3).fill(null), ...info()]);
  return buildCsv([...headers, ...labels], data);
}

export function buildTeacherAttendanceCsv(
  summary: Pick<TeacherAttendanceSummary, "rows" | "totalSessions">
): string {
  const headers = [
    "ชื่อ",
    "นามสกุล",
    "มาเรียน",
    "สาย",
    "ลา",
    "ขาด",
    "ยังไม่เช็ค",
    "รวมเช็คแล้ว",
    "คาบที่เปิดทั้งหมด",
    "เข้าเรียนเปอร์เซ็นต์",
  ];

  const rows = summary.rows.map((row) => {
    const { marked, attendanceRate, notMarkedYet } = attendanceSummary(
      row.counts,
      summary.totalSessions
    );

    return [
      row.student.firstName,
      row.student.lastName,
      row.counts.PRESENT,
      row.counts.LATE,
      row.counts.EXCUSED,
      row.counts.ABSENT,
      notMarkedYet,
      marked,
      summary.totalSessions,
      attendanceRate === null ? null : attendanceRate.toFixed(2),
    ];
  });

  return buildCsv(headers, rows);
}
