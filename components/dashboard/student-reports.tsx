import Link from "next/link";
import { Printer, History } from "lucide-react";
import {
  readStudentReport,
  studentReportCourses,
  type StudentReport,
} from "@/lib/dashboard/student-reports";
import {
  teacherRows,
  attendanceLabels,
  workFilterLabels,
  workFlags,
  markLabels,
  type TeacherQuery,
} from "@/lib/dashboard/teacher-insights";
import { displayPercent } from "@/lib/report/grades";
import { Courses, invalid, ReportNavigation } from "./report-navigation";
import { ReportSummary } from "./teacher-report-summary";
import { ReportFilters } from "./teacher-filters";
import { date, tones, RecordTable } from "./teacher-report-table";

type Query = TeacherQuery;

function MarkSummary({
  scores,
  archive,
}: {
  scores: StudentReport["scores"];
  archive: boolean;
}) {
  const { grade, earned, possible, percent, state } = scores;
  const stateLabel = {
    published: "ประกาศแล้ว",
    unpublished: "ยังไม่ประกาศ",
    withdrawn: "ถอนประกาศแล้ว",
    reviewing: "กำลังตรวจสอบ",
  };
  return (
    <section className="tw-panel sd-results">
      <div className="tw-heading">
        <h2>ผลการเรียนของฉัน</h2>
        <Link
          className="tw-link"
          href={archive ? "/student/terms?view=archive" : "/student/terms"}
        >
          <Printer size={17} aria-hidden />
          ดูและพิมพ์ผลการเรียน
        </Link>
      </div>
      <dl className="sd-grades">
        <div>
          <dt>คะแนนทั้งวิชา</dt>
          <dd>
            {possible === null || earned === null
              ? "—"
              : earned + " / " + possible}
          </dd>
        </div>
        <div>
          <dt>ร้อยละ</dt>
          <dd>{percent === null ? "—" : displayPercent(percent)}</dd>
        </div>
        <div>
          <dt>เกรดรายวิชา</dt>
          <dd>
            {grade ?? "—"}{" "}
            <span
              className="tw-badge"
              data-tone={grade === null ? "slate" : "teal"}
            >
              {stateLabel[state]}
            </span>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function badge(key: string, statuses: Record<string, string>) {
  return (
    <span className="tw-badge" data-tone={tones[key]}>
      {statuses[key]}
    </span>
  );
}

function PersonalTable({
  data,
  q,
  statuses,
}: {
  data: StudentReport;
  q: Query;
  statuses: Record<string, string>;
}) {
  const common = { personal: true, q, statuses };
  if (q.report === "submissions") {
    const rows = data.submissions.rows;
    const page = teacherRows(
      rows.map((row) => ({
        id: row.assignmentId,
        status: row.status,
        flags: workFlags(row),
        search: row.title,
        values: {
          name: row.title,
          due: row.dueAt?.getTime() ?? null,
          submitted: row.submittedAt?.getTime() ?? null,
          status: statuses[row.status],
        },
        row,
      })),
      q
    );
    return (
      <RecordTable
        {...common}
        pageData={page}
        base={rows.length}
        columns={{
          name: "งาน",
          due: "กำหนดส่ง",
          submitted: "ส่งล่าสุด",
          status: "สถานะ",
        }}
      >
        {page.rows.map(({ id, row }) => (
          <tr key={id}>
            <td>
              <Link
                className="tw-link"
                href={
                  "/student/courses/" + data.course.id + "/assignments/" + id
                }
                prefetch={false}
              >
                {row.title}
              </Link>
            </td>
            <td>{row.dueAt ? date(row.dueAt) : "ไม่มีกำหนด"}</td>
            <td>
              {date(row.submittedAt)}
              {row.isLate && (
                <p className="text-xs text-ink-soft">ส่งหลังกำหนด</p>
              )}
            </td>
            <td>
              {badge(row.status, statuses)}
              {row.isOverdue && (
                <p
                  className="text-sm mt-1 font-medium"
                  style={{ color: "var(--tw-red)" }}
                >
                  เกินกำหนด
                </p>
              )}
            </td>
          </tr>
        ))}
      </RecordTable>
    );
  }
  if (q.report === "attendance") {
    const rows = data.attendance.rows;
    const page = teacherRows(
      rows.map((row) => ({
        id: row.id,
        status: row.status,
        search: [
          row.startsAt.toLocaleString("th-TH", {
            timeZone: "Asia/Bangkok",
            dateStyle: "long",
            timeStyle: "short",
          }),
          statuses[row.status],
        ].join(" "),
        values: { name: row.startsAt.getTime(), status: statuses[row.status] },
        row,
      })),
      q
    );
    return (
      <RecordTable
        {...common}
        pageData={page}
        base={rows.length}
        columns={{ name: "วันและเวลาเริ่มคาบ", status: "สถานะ" }}
      >
        {page.rows.map(({ id, row }) => (
          <tr key={id}>
            <td>{date(row.startsAt)}</td>
            <td>{badge(row.status, statuses)}</td>
          </tr>
        ))}
      </RecordTable>
    );
  }
  const rows = data.scores.rows;
  const page = teacherRows(
    rows.map((row) => ({
      id: row.id,
      status: row.value === null ? "blank" : "recorded",
      search: row.title,
      values: {
        name: row.title,
        earned: row.value,
        possible: row.fullScore,
        published: row.publishedAt.getTime(),
      },
      row,
    })),
    q
  );
  return (
    <RecordTable
      {...common}
      pageData={page}
      base={rows.length}
      columns={{
        name: "รายการคะแนน",
        earned: "ได้",
        possible: "เต็ม",
        published: "เผยแพร่เมื่อ",
      }}
    >
      {page.rows.map(({ id, row }) => (
        <tr key={id}>
          <td>{row.title}</td>
          <td>
            <strong>{row.value ?? "ยังไม่กรอก"}</strong>
          </td>
          <td>{row.fullScore}</td>
          <td>{date(row.publishedAt)}</td>
        </tr>
      ))}
    </RecordTable>
  );
}
export async function StudentReports({ q }: { q: Query | null }) {
  if (!q) return invalid(true);
  if (!q.course)
    return (
      <div className="grid min-w-0 gap-3">
        <Courses personal courses={await studentReportCourses()} q={q} />
        <Link
          className="tw-link justify-self-start"
          href="/student/terms?view=archive"
        >
          <History size={18} aria-hidden />
          ประวัติผลการเรียน
        </Link>
      </div>
    );
  const now = new Date();
  const report = await readStudentReport(
    q.course,
    q.period === "custom"
      ? { preset: "custom", from: q.from!, to: q.to! }
      : { preset: q.period === "none" ? "all" : q.period },
    now,
    q.period === "none"
  );
  if (!report) return invalid(true);
  const statuses =
    q.report === "attendance"
      ? attendanceLabels
      : q.report === "submissions"
        ? workFilterLabels
        : markLabels;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <ReportNavigation c={report.course} q={q} personal />
      {q.report === "scores" && (
        <MarkSummary
          scores={report.scores}
          archive={!!report.course.archivedAt}
        />
      )}
      <ReportFilters personal q={q} assignments={[]} statuses={statuses} />
      {q.report !== "scores" && (
        <ReportSummary
          personal
          q={q}
          now={now}
          data={
            q.report === "submissions"
              ? { kind: "submissions", stats: report.submissions }
              : { kind: "attendance", stats: report.attendance }
          }
        />
      )}
      <PersonalTable data={report} q={q} statuses={statuses} />
    </div>
  );
}
