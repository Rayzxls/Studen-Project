import { invalid, Courses, ReportNavigation } from "./report-navigation";
import {
  readTeacherInsights,
  teachingCourses,
  teacherLabels,
} from "@/lib/dashboard/teacher-reports";
import {
  teacherHref,
  type TeacherQuery,
} from "@/lib/dashboard/teacher-insights";
import { ReportFilters } from "./teacher-filters";
import { ReportSummary } from "./teacher-report-summary";
import { TeacherReportTable } from "./teacher-report-table";

import { ExportButtons } from "./export-buttons";
import { teacherSnapshot } from "@/lib/dashboard/export-teacher";

export async function TeacherReports({ q }: { q: TeacherQuery | null }) {
  if (!q) return invalid();
  const courses = await teachingCourses();
  if (!q.course) return <Courses q={q} courses={courses} />;
  const c = courses.find((course) => course.id === q.course);
  if (!c) return invalid();
  const now = new Date();
  const data = await readTeacherInsights(q, now);
  if (!data) return invalid();
  const statuses = teacherLabels(data);
  const options = data.kind === "submissions" ? data.assignments : [];
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <ReportNavigation c={c} q={q} />
      <ReportFilters
        key={teacherHref(q)}
        q={q}
        assignments={options}
        statuses={statuses}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-ink-soft">
          ส่งออกทุกหน้าที่ตรงตัวกรอง · {data.page.total.toLocaleString("th-TH")}{" "}
          รายการ
        </span>
        <ExportButtons
          kind="teacher"
          query={teacherHref(q).split("?")[1]}
          version={teacherSnapshot(data, c)}
        />
      </div>
      <ReportSummary q={q} data={data} now={now} />
      <TeacherReportTable
        q={q}
        data={data}
        archived={!!c.archivedAt}
        statuses={statuses}
      />
    </div>
  );
}
