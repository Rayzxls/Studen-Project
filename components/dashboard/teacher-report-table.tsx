import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  X,
} from "lucide-react";
import {
  teacherHref,
  type TeacherQuery,
} from "@/lib/dashboard/teacher-insights";
import type { TeacherReport } from "@/lib/dashboard/teacher-reports";
import { displayPercent } from "@/lib/report/grades";

const local = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Bangkok",
});
export const date = (d: Date | null) =>
  d ? <time dateTime={d.toISOString()}>{local.format(d)}</time> : "—";
const headers = {
  submissions: {
    name: "นักเรียน",
    title: "งาน",
    due: "กำหนดส่ง",
    submitted: "ส่งล่าสุด",
    status: "สถานะ",
    late: "ส่งช้า",
  },
  attendance: {
    name: "นักเรียน",
    start: "วันและเวลาเริ่มคาบ",
    status: "สถานะ",
  },
  scores: {
    name: "นักเรียน",
    earned: "ได้ / เต็ม",
    percent: "ร้อยละ",
    grade: "เกรด",
    status: "สถานะ",
  },
};
export const tones: Record<string, string> = {
  PRESENT: "teal",
  LATE: "orange",
  EXCUSED: "violet",
  ABSENT: "red",
  UNCHECKED: "slate",
  NOT_SUBMITTED: "slate",
  DRAFT: "slate",
  LATE_SUBMITTED: "orange",
  RETURNED: "violet",
  GRADED: "teal",
  SUBMITTED: "blue",
  published: "teal",
  preview: "violet",
  waiting: "orange",
  reviewing: "orange",
  none: "slate",
};

function Body({
  data,
  q,
  archived,
  statuses,
}: {
  data: TeacherReport;
  q: TeacherQuery;
  archived: boolean;
  statuses: Record<string, string>;
}) {
  const badge = (key: string) => (
    <span className="tw-badge" data-tone={tones[key]}>
      {statuses[key]}
    </span>
  );
  if (data.kind === "submissions")
    return data.page.rows.map(({ row: r, id, values }) => (
      <tr key={id}>
        <td>{values.name}</td>
        <td>
          {archived ||
          !r.submissionId ||
          !r.submittedAt ||
          r.status === "DRAFT" ||
          r.status === "NOT_SUBMITTED" ? (
            r.title
          ) : (
            <Link
              className="tw-link"
              href={`/teacher/courses/${q.course}/assignments/${r.assignmentId}?filter=all&sid=${encodeURIComponent(r.submissionId)}`}
              prefetch={false}
            >
              {r.title}
            </Link>
          )}
        </td>
        <td>{r.dueAt ? date(r.dueAt) : "ไม่มีกำหนด"}</td>
        <td>{date(r.submittedAt)}</td>
        <td>
          {badge(r.status)}
          {r.isOverdue && (
            <div className="mt-1 text-xs font-semibold text-red-700">
              เกินกำหนด
            </div>
          )}
        </td>
        <td>{r.isLate === null ? "—" : r.isLate ? "ใช่" : "ไม่"}</td>
      </tr>
    ));
  if (data.kind === "attendance")
    return data.page.rows.map(({ id, row: r }) => (
      <tr key={id}>
        <td>{r.name}</td>
        <td>{date(r.startsAt)}</td>
        <td>{badge(r.status)}</td>
      </tr>
    ));
  return data.page.rows.map(({ id, row: r }) => (
    <tr key={id}>
      <td>{r.name}</td>
      <td>
        {r.possible === null ? "—" : r.earned + " / " + r.possible}
        {data.stats.items.length > 0 && (
          <details>
            <summary className="tw-link cursor-pointer">
              ดูคะแนนย่อย{r.missing ? " · ว่าง " + r.missing : ""}
            </summary>
            <dl className="grid min-w-40 gap-2">
              {data.stats.items.map((item, i) => (
                <div
                  key={item.id}
                  className="flex justify-between gap-3 text-sm"
                >
                  <dt>{item.name}</dt>
                  <dd className="whitespace-nowrap">
                    {r.marks[i] ?? "ว่าง"} / {item.fullScore}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </td>
      <td>
        {r.percent === null ? "—" : displayPercent(r.percent)}
        {r.gradePercent !== null && r.gradePercent !== r.percent && (
          <p className="text-xs text-ink-soft">
            ใช้ตัดเกรด {displayPercent(r.gradePercent)}
          </p>
        )}
      </td>
      <td>
        <strong>{r.grade ?? r.previewGrade ?? "—"}</strong>
        {r.state === "preview" && <span className="ml-2 text-sm">จำลอง</span>}
      </td>
      <td>
        {badge(r.state)}
        {r.rounding !== data.stats.rounding && (
          <p className="mt-1 text-xs text-ink-soft">{r.rounding}</p>
        )}
      </td>
    </tr>
  ));
}

export function TeacherReportTable({
  data,
  q,
  archived,
  statuses,
}: {
  data: TeacherReport;
  q: TeacherQuery;
  archived: boolean;
  statuses: Record<string, string>;
}) {
  const base =
    data.kind === "scores"
      ? data.stats.official.active
      : data.kind === "attendance"
        ? data.stats.marked + data.stats.notMarkedYet
        : data.stats.required;
  return (
    <RecordTable
      q={q}
      statuses={statuses}
      pageData={data.page}
      base={base}
      columns={headers[data.kind]}
    >
      <Body data={data} q={q} archived={archived} statuses={statuses} />
    </RecordTable>
  );
}
export function RecordTable({
  q,
  statuses,
  base,
  columns,
  pageData,
  children,
  personal = false,
}: {
  q: TeacherQuery;
  statuses: Record<string, string>;
  base: number;
  columns: Record<string, string>;
  pageData: {
    total: number;
    page: number;
    pages: number;
    offset: number;
    rows: readonly unknown[];
  };
  children: React.ReactNode;
  personal?: boolean;
}) {
  const { total, page, pages, offset, rows } = pageData;
  const id = personal ? "student-records" : "teacher-records";
  const href = (change: Partial<TeacherQuery>) =>
    teacherHref(q, change, "#" + id);
  const cols = Object.entries(columns);
  const title = personal ? "รายละเอียดของฉัน" : "รายละเอียดรายคน";
  return (
    <section className="tw-panel" id={id}>
      <div className="tw-heading">
        <h2>{title}</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            พบ {total} จาก {base} รายการ
          </span>
          {(q.status || q.search) && (
            <Link
              className="tw-link"
              prefetch={false}
              href={href({ status: undefined, search: "" })}
            >
              <X size={14} aria-hidden />
              ล้างเงื่อนไขตาราง
            </Link>
          )}
        </div>
      </div>
      <p className="mb-3 text-sm text-ink-soft">
        {[
          q.status && statuses[q.status],
          q.search && "ค้นหา: " + q.search,
          q.report === "scores"
            ? "คะแนนว่างยังไม่ได้กรอก ต่างจาก 0"
            : "เวลาไทย",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div
        className="tw-scroll"
        tabIndex={0}
        role="region"
        aria-label="ตารางรายละเอียด เลื่อนแนวนอนเพื่อดูทุกคอลัมน์"
      >
        <table>
          <caption className="sr-only">{title}ตามตัวกรองที่เลือก</caption>
          <thead>
            <tr>
              {cols.map(([key, label]) => {
                const active = key === q.sort,
                  Icon = active
                    ? q.dir === "asc"
                      ? ArrowUp
                      : ArrowDown
                    : ArrowUpDown;
                return (
                  <th
                    key={key}
                    scope="col"
                    aria-sort={
                      active
                        ? q.dir === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <Link
                      prefetch={false}
                      href={href({
                        sort: key,
                        dir: active && q.dir === "asc" ? "desc" : "asc",
                      })}
                    >
                      {label}
                      <Icon size={14} aria-hidden />
                    </Link>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      {!total ? (
        <div className="tw-empty">ไม่พบรายการ ลองเปลี่ยนตัวกรองหรือคำค้นหา</div>
      ) : (
        <nav
          aria-label="หน้าตาราง"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm"
        >
          <span>
            {offset + 1}–{offset + rows.length} จาก {total} รายการ
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {page > 1 && (
              <Link
                prefetch={false}
                className="tw-link"
                href={href({ page: page - 1 })}
              >
                <ChevronLeft size={15} aria-hidden />
                ก่อนหน้า
              </Link>
            )}
            <span>
              หน้า {page}/{pages}
            </span>
            {page < pages && (
              <Link
                prefetch={false}
                className="tw-link"
                href={href({ page: page + 1 })}
              >
                ถัดไป
                <ChevronRight size={15} aria-hidden />
              </Link>
            )}
          </div>
        </nav>
      )}
    </section>
  );
}
