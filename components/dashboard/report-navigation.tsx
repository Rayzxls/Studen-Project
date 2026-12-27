import Link from "next/link";
import {
  ArrowUpRight,
  ArrowRightLeft,
  BookOpen,
  ClipboardList,
  CalendarDays,
  GraduationCap,
  Archive,
  Search,
  ChevronRight,
} from "lucide-react";
import {
  reportNames,
  teacherHref,
  type TeacherQuery,
} from "@/lib/dashboard/teacher-insights";
import type { TeachingCourse } from "@/lib/dashboard/teacher-reports";
const home = "/dashboard/insights?tab=reports";
const icons = {
  submissions: ClipboardList,
  attendance: CalendarDays,
  scores: GraduationCap,
};
export function invalid(personal = false) {
  return (
    <section className="tw-panel" role="alert">
      <h2>เปิดรายงานนี้ไม่ได้</h2>
      <p className="mt-2 text-ink-soft">
        ตรวจสอบช่วงวันที่ รายวิชา และงานที่เลือก หรือเริ่มใหม่จากวิชา
        {personal ? "ที่คุณเรียน" : "ที่คุณสอน"}
      </p>
      <Link href={home} className="tw-link">
        เลือกวิชาใหม่ <ChevronRight size={16} aria-hidden />
      </Link>
    </section>
  );
}
function courseDetail(c: TeachingCourse) {
  return [c.subjectCode, c.learnerGroupLabel, c.academicPeriodLabel]
    .filter(Boolean)
    .join(" · ");
}
export function Courses({
  personal = false,
  courses,
  q,
}: {
  personal?: boolean;
  courses: TeachingCourse[];
  q: TeacherQuery;
}) {
  const needle = q.search.normalize().toLocaleLowerCase("th");
  const matches = courses.filter((c) =>
    (c.name + " " + courseDetail(c))
      .normalize()
      .toLocaleLowerCase("th")
      .includes(needle)
  );
  return (
    <section className="tw-panel">
      <div className="tw-heading">
        <div>
          <h2>เลือกรายวิชา</h2>
          <p className="mt-1 text-sm text-ink-soft">
            ดูการส่งงาน การเข้าเรียน และคะแนนแยกตามวิชา
          </p>
        </div>
        <form
          action="/dashboard/insights"
          className="flex min-w-0 flex-wrap items-center gap-2"
        >
          <input type="hidden" name="tab" value="reports" />
          <input type="hidden" name="report" value={q.report} />
          <input
            aria-label="ค้นหาวิชา"
            name="search"
            type="search"
            maxLength={160}
            defaultValue={q.search}
            placeholder="ชื่อวิชา รหัส หรือห้องเรียน"
            className="tw-input min-w-0 flex-1"
          />
          <button className="tw-button" type="submit" aria-label="ค้นหา">
            <Search size={18} aria-hidden />
          </button>
          {q.search && (
            <Link className="tw-link" href={home}>
              ล้าง
            </Link>
          )}
        </form>
      </div>
      {!matches.length && (
        <div className="tw-empty">
          {courses.length
            ? "ไม่พบวิชา ลองค้นหาชื่อหรือรหัสอื่น"
            : personal
              ? "ยังไม่มีรายวิชา ลองเข้าร่วมห้องเรียนจากหน้าหลัก"
              : "ยังไม่มีวิชาที่สอน"}
        </div>
      )}
      {[false, true].map((archived) => {
        const group = matches.filter((c) => !!c.archivedAt === archived);
        return group.length ? (
          <div key={String(archived)} className="mt-6">
            <h3 className="mb-3 flex items-center gap-2 font-semibold">
              {archived ? (
                <Archive size={18} aria-hidden />
              ) : (
                <BookOpen size={18} aria-hidden />
              )}
              {archived
                ? "สิ้นสุดแล้ว · อ่านอย่างเดียว"
                : personal
                  ? "กำลังเรียน"
                  : "กำลังสอน"}{" "}
              ({group.length})
            </h3>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {group.map((c) => (
                <Link
                  key={c.id}
                  className="tw-choice"
                  href={teacherHref(q, {
                    course: c.id,
                    search: "",
                    assignment: undefined,
                    status: undefined,
                    page: 1,
                  })}
                  prefetch={false}
                >
                  <div>
                    <strong>{c.name}</strong>
                    <p className="mt-1 text-sm text-ink-soft">
                      {courseDetail(c)}
                    </p>
                  </div>
                  <ChevronRight size={18} aria-hidden />
                </Link>
              ))}
            </div>
          </div>
        ) : null;
      })}
    </section>
  );
}

export function ReportNavigation({
  c,
  q,
  personal = false,
}: {
  c: TeachingCourse;
  q: TeacherQuery;
  personal?: boolean;
}) {
  return (
    <section className="tw-panel">
      <div className="tw-heading">
        <div>
          <h2>{c.name}</h2>
          <p className="mt-1 text-sm text-ink-soft">{courseDetail(c)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {c.archivedAt ? (
            <span className="tw-badge">สิ้นสุดแล้ว · อ่านอย่างเดียว</span>
          ) : (
            <Link
              href={
                (personal ? "/student/courses/" : "/teacher/courses/") + c.id
              }
              className="tw-link"
            >
              เปิดวิชา
              <ArrowUpRight size={16} aria-hidden />
            </Link>
          )}
          <Link
            href={home + "&report=" + q.report}
            prefetch={false}
            className="tw-link"
          >
            <ArrowRightLeft size={16} aria-hidden />
            เปลี่ยนวิชา
          </Link>
        </div>
      </div>
      <nav aria-label="เลือกรายงาน" className="tw-segments">
        {(Object.keys(reportNames) as TeacherQuery["report"][]).map(
          (report) => {
            const Icon = icons[report];
            return (
              <Link
                key={report}
                aria-current={q.report === report ? "page" : undefined}
                prefetch={false}
                href={
                  q.report === report
                    ? teacherHref(q, { page: q.page })
                    : home + "&course=" + c.id + "&report=" + report
                }
              >
                <Icon aria-hidden size={17} />
                {reportNames[report]}
              </Link>
            );
          }
        )}
      </nav>
    </section>
  );
}
