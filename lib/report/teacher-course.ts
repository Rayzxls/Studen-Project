import type { TeacherAttendanceSummary } from "@/lib/attendance/queries";
import { gradeForCourseOffering, scoreTotal } from "@/lib/scoring/calc";
import type { TeacherScoreboard } from "@/lib/scoring/queries";
import { buildCsv } from "@/lib/report/csv";
import { gradeReport, roundingLabel } from "./grades";

export function buildTeacherScoreCsv(scoreboard: TeacherScoreboard): string {
  const publishedItems = scoreboard.items.filter(
    (item) => item.publishedAt !== null
  );
  const publishedFullScore = publishedItems.reduce(
    (sum, item) => sum + Math.max(0, item.fullScore),
    0
  );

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
    const entries = row.entries.map((entry) => ({
      scoreItemId: entry.scoreItemId,
      value: entry.value,
    }));
    const entryByItem = new Map(
      entries.map((entry) => [entry.scoreItemId, entry.value])
    );
    const scoreSum = publishedItems.reduce(
      (sum, item) => sum + (entryByItem.get(item.id) ?? 0),
      0
    );
    const percent = scoreTotal(scoreboard.items, entries);
    const frozen = row.frozenTotals;
    const grade =
      row.officialGrade === undefined
        ? gradeForCourseOffering(scoreboard.items, entries)
        : { grade: row.officialGrade };

    return [
      row.firstName,
      row.lastName,
      row.removedAt ? "ออกจากรายวิชาแล้ว" : "กำลังเรียน",
      ...scoreboard.items.map((item) => entryByItem.get(item.id) ?? null),
      frozen !== undefined
        ? (frozen?.earned ?? null)
        : publishedItems.length > 0
          ? scoreSum
          : null,
      frozen !== undefined
        ? (frozen?.possible ?? null)
        : publishedItems.length > 0
          ? publishedFullScore
          : null,
      frozen !== undefined
        ? frozen
          ? ((100 * frozen.earned) / frozen.possible).toFixed(2)
          : null
        : percent === null
          ? null
          : percent.toFixed(2),
      row.waitingPolicy
        ? "รอครูยืนยันเกณฑ์"
        : row.reviewing
          ? "อยู่ระหว่างตรวจสอบ"
          : grade.grade === null
            ? null
            : grade.grade.toFixed(1),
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
    report.summary,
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
  summary: TeacherAttendanceSummary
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
    const marked =
      row.counts.PRESENT +
      row.counts.LATE +
      row.counts.EXCUSED +
      row.counts.ABSENT;
    const notMarked = Math.max(summary.totalSessions - marked, 0);
    const attendanceRate =
      marked > 0
        ? ((row.counts.PRESENT + row.counts.LATE) / marked) * 100
        : null;

    return [
      row.student.firstName,
      row.student.lastName,
      row.counts.PRESENT,
      row.counts.LATE,
      row.counts.EXCUSED,
      row.counts.ABSENT,
      notMarked,
      marked,
      summary.totalSessions,
      attendanceRate === null ? null : attendanceRate.toFixed(2),
    ];
  });

  return buildCsv(headers, rows);
}
