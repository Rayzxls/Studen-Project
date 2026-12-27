import Link from "next/link";
import { ChevronRight } from "lucide-react";
import {
  attendanceLabels,
  workLabels,
  teacherHref,
  teacherRange,
  type TeacherQuery,
} from "@/lib/dashboard/teacher-insights";
import type { TeacherReport } from "@/lib/dashboard/teacher-reports";

const format = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});
import type { StudentReport } from "@/lib/dashboard/student-reports";
type CategoryReport =
  | TeacherReport
  | { kind: "submissions"; stats: StudentReport["submissions"] }
  | { kind: "attendance"; stats: StudentReport["attendance"] };
type Bar = { key: string; label: string; count: number; tone: string };
const pct = (value: number | null) => (value === null ? "—" : value + "%");
function points(data: CategoryReport) {
  if (data.kind === "submissions") {
    const { required, submitted, submitRate, pendingReview, byStatus } =
      data.stats;
    const colors = {
      SUBMITTED: "teal",
      LATE_SUBMITTED: "orange",
      RETURNED: "violet",
      GRADED: "blue",
      NOT_SUBMITTED: "slate",
      DRAFT: "slate",
    };
    return {
      title: "อัตราส่งงาน",
      value: pct(submitRate),
      detail: required
        ? "ส่งแล้ว " + submitted + " จาก " + required + " ชิ้น"
        : "ไม่มีงานที่ต้องส่งในช่วงนี้",
      facts: [
        ["รอตรวจ", pendingReview],
        ["ยังไม่ส่งและฉบับร่าง", required - submitted],
      ],
      unit: "ชิ้น",
      base: required,
      info: "นับงานส่งคืนและงานที่ตรวจแล้วเป็นงานที่ส่ง แยกฉบับร่างออกจากยอดส่ง",
      bars: (Object.keys(workLabels) as (keyof typeof workLabels)[]).map(
        (key) => ({
          key,
          label: workLabels[key],
          count: byStatus[key],
          tone: colors[key],
        })
      ),
    };
  }
  if (data.kind === "attendance") {
    const {
      counts,
      notMarkedYet,
      totalSessions,
      attended,
      marked,
      roundedRate,
    } = data.stats;
    const colors = {
      PRESENT: "teal",
      LATE: "orange",
      EXCUSED: "violet",
      ABSENT: "red",
      UNCHECKED: "slate",
    };
    return {
      title: "อัตราเข้าเรียน",
      value: pct(roundedRate),
      detail: marked
        ? "มาและสาย " + attended + " จาก " + marked + " ครั้งที่เช็กแล้ว"
        : "ยังไม่มีผลเช็กชื่อ",
      facts: [
        ["คาบเรียน", totalSessions],
        ["ยังไม่เช็ก", notMarkedYet],
      ],
      unit: "ครั้ง",
      base: marked + notMarkedYet,
      info: "ไม่นับคาบที่ยกเลิก และไม่ถือว่าคนที่ยังไม่เช็กชื่อขาดเรียน",
      bars: (
        Object.keys(attendanceLabels) as (keyof typeof attendanceLabels)[]
      ).map((key) => ({
        key,
        label: attendanceLabels[key],
        count: key === "UNCHECKED" ? notMarkedYet : counts[key],
        tone: colors[key],
      })),
    };
  }
  const {
    official,
    status,
    revision,
    rounding,
    originalRounding,
    publishedAt,
    published,
    items,
    drafts,
  } = data.stats;
  return {
    title: "ผลการเรียนทั้งวิชา",
    value: official.graded + " / " + official.active,
    detail: "นักเรียนที่มีเกรดทางการ · " + status,
    facts: [
      ["ไม่รวมในกราฟ", official.excluded],
      ["รายการคะแนนเผยแพร่", items.length],
      ["ฉบับร่าง", drafts],
    ],
    unit: "คน",
    base: official.graded,
    info: [
      published
        ? "รุ่น " + revision + " · " + publishedAt
        : "ผลจำลองสำหรับครูเท่านั้น",
      rounding,
      originalRounding && "ผลเดิม: " + originalRounding,
    ]
      .filter(Boolean)
      .join(" · "),
    bars: official.distribution
      .slice()
      .sort((a, b) => b.grade - a.grade)
      .map((d) => ({
        key: "grade:" + d.grade,
        label: "เกรด " + d.grade,
        count: d.count,
        tone: "blue",
      })),
  };
}

export function ReportSummary({
  personal = false,
  q,
  data,
  now,
}: {
  personal?: boolean;
  q: TeacherQuery;
  data: CategoryReport;
  now: Date;
}) {
  const { title, value, detail, facts, base, unit, bars, info } = points(data);
  const range = teacherRange(q, now);
  const dates =
    q.report === "scores"
      ? "ทั้งรายวิชา"
      : range
        ? format.formatRange(range.from, new Date(+range.toExclusive - 1))
        : q.period === "none"
          ? "งานไม่มีกำหนดส่ง"
          : "ทุกช่วงเวลา";
  return (
    <section className="tw-panel tw-summary">
      <div>
        <h2>{title}</h2>
        <div className="tw-value">{value}</div>
        <p className="text-sm font-medium">{detail}</p>
        <dl className="my-4 grid gap-2 border-t border-hairline pt-4">
          {facts.map(([label, n]) => (
            <div className="flex justify-between gap-3" key={label}>
              <dt className="text-sm text-ink-soft">{label}</dt>
              <dd className="font-semibold">{n}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-ink-soft">{info}</p>
      </div>
      <div className="min-w-0">
        <div className="tw-heading">
          <h2>
            {q.report === "scores"
              ? "การกระจายเกรดที่ประกาศ"
              : "จำนวนแยกตามสถานะ"}
          </h2>
          <span className="text-sm text-ink-soft">{dates}</span>
        </div>
        {!base ? (
          <div className="tw-empty">
            {q.report === "scores"
              ? "ยังไม่มีเกรดที่ประกาศสำหรับกราฟนี้"
              : "ไม่มีรายการในช่วงนี้ ลองเลือกทุกช่วงเวลา"}
          </div>
        ) : (
          <div className="tw-bars">
            {bars.map(({ key, label, count, tone }: Bar) => (
              <Link
                key={key}
                data-tone={tone}
                href={teacherHref(
                  q,
                  { status: q.status === key ? undefined : key, search: "" },
                  personal ? "#student-records" : "#teacher-records"
                )}
                prefetch={false}
                aria-current={q.status === key ? "true" : undefined}
                className="tw-bar"
              >
                <span>{label}</span>
                <span className="tw-track" aria-hidden>
                  <span style={{ width: (100 * count) / base + "%" }} />
                </span>
                <span className="text-end">
                  <strong>{count}</strong> {unit}
                </span>
                <ChevronRight aria-hidden size={14} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
