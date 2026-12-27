import { Suspense } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  LayoutDashboard,
  ChartColumn,
  GraduationCap,
  CalendarDays,
} from "lucide-react";
import { dashboardViewer } from "@/lib/dashboard/viewer";
import { TopNav } from "@/components/layout/top-nav";
import {
  getTeacherClassHealth,
  getTeacherReviewQueue,
} from "@/lib/dashboard/action-center";
import { getTeacherEarlyWarnings } from "@/lib/early-warning/teacher";
import { TeacherHero } from "@/components/dashboard/teacher-hero";
import { TeacherRoster } from "@/components/dashboard/teacher-roster";
import { TeacherReports } from "@/components/dashboard/teacher-reports";
import {
  ClassHealthBlock,
  EarlyWarningBlock,
} from "@/components/dashboard/teacher-ops";
import { StudentOverviewPanel } from "@/components/dashboard/student-overview-panel";
import { StudentReports } from "@/components/dashboard/student-reports";
import {
  readTeacherQuery,
  readStudentQuery,
  teacherHref,
  type TeacherParams,
} from "@/lib/dashboard/teacher-insights";
import "../teacher.css";
import "./student.css";

export const dynamic = "force-dynamic";

async function TeacherOverview({ id }: { id: string }) {
  const [queue, health, warnings] = await Promise.all([
    getTeacherReviewQueue(id),
    getTeacherClassHealth(id),
    getTeacherEarlyWarnings(id),
  ]);
  return (
    <>
      <TeacherHero teacherUserId={id} queue={queue} />
      <details className="dh-more">
        <summary>ดูภาพรวมรายวิชาและสัญญาณเตือน</summary>
        <div className="tw-grid tw-day">
          <ClassHealthBlock rows={health} />
          <EarlyWarningBlock summary={warnings} />
        </div>
      </details>
    </>
  );
}

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<TeacherParams>;
}) {
  const { session, name, role } = await dashboardViewer();
  const teacher = role === "TEACHER";
  const params = await searchParams;
  const reports = params.tab === "reports";
  const roster = teacher && !reports && params.list === "students";
  const q = teacher ? readTeacherQuery(params) : readStudentQuery(params);
  const href = q
    ? teacherHref(q, { page: q.page })
    : "/dashboard/insights?tab=reports";
  const title = teacher ? "แดชบอร์ดครู" : "แดชบอร์ดของฉัน";
  const uid = session.user.id;
  return (
    <div className="min-h-screen bg-bg">
      <TopNav
        session={session}
        maxWidth="max-w-[1480px]"
        accountLabel={name}
        accountSubtitle={teacher ? "ครูผู้สอน" : "นักเรียน"}
      />
      <main
        className={
          "dashboard-workspace mx-auto max-w-[1320px] px-4 py-5 sm:px-6 md:pb-12 " +
          (teacher ? "teacher-workspace" : "student-workspace")
        }
      >
        <Link href="/dashboard" className="tw-link">
          <ArrowLeft size={17} aria-hidden />
          กลับไปห้องเรียน
        </Link>
        <header className="flex flex-wrap items-center justify-between gap-3 mt-2">
          <h1 className="text-2xl font-bold sm:text-3xl">{title}</h1>
          {!teacher && (
            <div className="flex flex-wrap gap-x-5">
              <Link className="tw-link" href="/student/timetable">
                <CalendarDays size={17} aria-hidden />
                ตารางเรียน
              </Link>
              <Link className="tw-link" href="/student/terms">
                <GraduationCap size={18} aria-hidden />
                ผลการเรียน
              </Link>
            </div>
          )}
        </header>
        <nav aria-label={"มุมมอง" + title} className="tw-tabs">
          <Link
            aria-current={!reports ? "page" : undefined}
            href={href.replace("tab=reports", "tab=overview")}
            prefetch={false}
          >
            <LayoutDashboard size={18} aria-hidden />
            ภาพรวม
          </Link>
          <Link
            aria-current={reports ? "page" : undefined}
            href={href}
            prefetch={false}
          >
            <ChartColumn size={18} aria-hidden />
            สถิติและรายงาน
          </Link>
        </nav>
        <Suspense
          key={uid + ":" + (reports ? href : roster ? "roster" : "overview")}
          fallback={
            <div className="tw-panel tw-empty" role="status">
              กำลังโหลดข้อมูลของคุณ…
            </div>
          }
        >
          {teacher ? (
            reports ? (
              <TeacherReports q={q} />
            ) : roster ? (
              <TeacherRoster params={params} />
            ) : (
              <TeacherOverview id={uid} />
            )
          ) : reports ? (
            <StudentReports q={q} />
          ) : (
            <StudentOverviewPanel id={uid} />
          )}
        </Suspense>
      </main>
    </div>
  );
}
