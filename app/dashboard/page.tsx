import Link from "next/link";
import { redirect } from "next/navigation";
import { ChartColumn, Plus } from "lucide-react";
import { dashboardViewer } from "@/lib/dashboard/viewer";
import { listStudentCourses } from "@/lib/course/enrollment";
import {
  getStudentWork,
  getTeacherClassHealth,
} from "@/lib/dashboard/action-center";

import { TopNav } from "@/components/layout/top-nav";
import type { TeacherParams } from "@/lib/dashboard/teacher-insights";
import "./teacher.css";
import {
  CourseShowcaseCard,
  CourseShowcaseEmpty,
} from "@/components/dashboard/primitives";
import {
  StudentCourseCardMenu,
  TeacherCourseCardMenu,
} from "@/components/course/course-card-menu";

import {
  DashboardNavigationRail,
  DashboardSectionHeading,
} from "@/components/dashboard/operating-shell";
import { moderationCenterEnabled } from "@/lib/moderation/feature-flags";
import { GuideTourMount } from "@/components/guide/guide-tour-mount";
import { shouldShowTour } from "@/lib/guide/completion";
import { tourById, type TourId } from "@/lib/guide/tours";
import { markGuideTourSeenAction } from "./guide-actions";
import {
  courseAcademicPeriod,
  courseLearnerGroup,
  courseVisualKey,
} from "@/lib/course/display";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<TeacherParams>;
}) {
  const { session, name, role, hasAvatar } = await dashboardViewer();
  const teacher = role === "TEACHER";
  const params = await searchParams;
  // Keep existing report bookmarks, without loading either dashboard on the classroom landing page.
  if (
    params.tab === "reports" ||
    params.tab === "overview" ||
    (teacher && params.list === "students")
  ) {
    const query = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
      if (typeof val === "string") query.set(key, val);
      else val?.forEach((v) => query.append(key, v));
    }
    redirect("/dashboard/insights?" + query);
  }
  const tour: TourId = teacher ? "teacher-dashboard" : "student-dashboard";
  const userId = session.user.id;
  const showTour = await shouldShowTour({
    userId,
    tourId: tour,
    eligible: true,
  });
  return (
    <div className="min-h-screen bg-bg">
      <TopNav
        session={session}
        maxWidth="max-w-[1480px]"
        accountLabel={name}
        accountSubtitle={teacher ? "ครูผู้สอน" : "นักเรียน"}
      />
      <main className="dashboard-workspace dh-home mx-auto max-w-[1480px] px-4 py-8 sm:px-6 md:py-10">
        {showTour && (
          <GuideTourMount
            tourId={tour}
            steps={tourById(tour).steps}
            markSeen={markGuideTourSeenAction}
          />
        )}
        <header className="tw-heading">
          <div>
            <h1 className="text-2xl font-bold sm:text-3xl">ห้องเรียนของฉัน</h1>
            <p className="mt-1 text-sm text-ink-soft">
              สวัสดี {teacher ? "คุณครู" : ""}
              {name}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/dashboard/insights"
              prefetch={false}
              className="tw-button dh-secondary"
            >
              <ChartColumn size={18} aria-hidden />
              {teacher ? "แดชบอร์ดครู" : "แดชบอร์ดของฉัน"}
            </Link>
            <Link
              href={teacher ? "/teacher/courses/new" : "/join"}
              className="tw-button"
              data-guide={teacher ? undefined : "student-join"}
            >
              <Plus size={18} aria-hidden />
              {teacher ? "สร้างวิชา" : "เข้าร่วมห้องเรียน"}
            </Link>
          </div>
        </header>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[76px_minmax(0,1fr)]">
          <DashboardNavigationRail
            role={teacher ? "teacher" : "student"}
            showModeration={moderationCenterEnabled()}
          />
          {teacher ? (
            <TeacherCourses
              teacherUserId={userId}
              name={name}
              hasAvatar={hasAvatar}
            />
          ) : (
            <StudentCourses id={userId} />
          )}
        </div>
      </main>
    </div>
  );
}

function countBy<T>(
  items: T[],
  getKey: (item: T) => string
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = getKey(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function yearLabelFromTerm(termName?: string | null): string | undefined {
  if (!termName) return undefined;
  const year = termName.match(/\d{4}/)?.[0];
  return year ? `ปี ${year}` : termName;
}

async function StudentCourses({ id }: { id: string }) {
  const [actionCenter, courses] = await Promise.all([
    getStudentWork(id),
    listStudentCourses(id),
  ]);
  const dueByCourse = countBy(actionCenter.due, (item) => item.courseId);
  const returnedByCourse = countBy(
    actionCenter.returned,
    (item) => item.courseId
  );
  const overdueByCourse = countBy(
    actionCenter.due.filter((item) => item.isOverdue),
    (item) => item.courseId
  );

  return (
    <section id="my-courses">
      <DashboardSectionHeading role="student" count={courses.length} />
      {courses.length === 0 ? (
        <CourseShowcaseEmpty
          href="/join"
          title="ยังไม่มีวิชาเรียน"
          hint="เข้าร่วมด้วยรหัสห้องจากครู แล้ววิชาของคุณจะแสดงตรงนี้"
          actionLabel="เข้าร่วมห้องเรียน"
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {courses.map((e) => {
            const courseId = e.course.id;
            const dueCount = dueByCourse.get(courseId) ?? 0;
            const returnedCount = returnedByCourse.get(courseId) ?? 0;
            const needsAction = dueCount + returnedCount;
            const late = overdueByCourse.get(courseId) ?? 0;
            return (
              <CourseShowcaseCard
                key={e.id}
                href={`/student/courses/${courseId}`}
                title={e.course.name}
                subtitle={courseLearnerGroup(e.course) ?? ""}
                badge={yearLabelFromTerm(courseAcademicPeriod(e.course))}
                visualKey={courseVisualKey(e.course)}
                avatarUserId={e.course.teacher.userId}
                hasAvatar={Boolean(e.course.teacher.user.profileImageId)}
                avatarAlt={`ครู ${e.course.teacher.firstName} ${e.course.teacher.lastName}`}
                notice={
                  needsAction > 0
                    ? `มีงานต้องจัดการ ${needsAction} ชิ้น`
                    : `ครู ${e.course.teacher.firstName} ${e.course.teacher.lastName}`
                }
                noticeTone={needsAction > 0 ? "attention" : "muted"}
                stats={[
                  { value: dueCount - late, label: "รอส่ง" },
                  {
                    value: late,
                    label: "เลยกำหนด",
                  },
                  { value: returnedCount, label: "รอแก้ไข" },
                ]}
                actionLabel="เข้าวิชา"
                menu={
                  <StudentCourseCardMenu
                    courseId={courseId}
                    courseName={e.course.name}
                  />
                }
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
async function TeacherCourses({
  teacherUserId,
  name,
  hasAvatar,
}: {
  teacherUserId: string;
  name: string;
  hasAvatar: boolean;
}) {
  const classHealth = await getTeacherClassHealth(teacherUserId);
  return (
    <section id="my-courses">
      <DashboardSectionHeading
        role="teacher"
        count={classHealth.length}
        action={
          <Link className="tw-link" href="/teacher/courses/archived">
            วิชาที่สิ้นสุดแล้ว
          </Link>
        }
      />

      {classHealth.length === 0 ? (
        <CourseShowcaseEmpty
          href="/teacher/courses/new"
          title="ยังไม่มีวิชาที่สอน"
          hint="สร้างวิชาแรก แล้วแชร์รหัสห้องให้นักเรียนเข้าร่วม"
          actionLabel="สร้างวิชา"
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {classHealth.map((c) => (
            <CourseShowcaseCard
              key={c.courseId}
              href={`/teacher/courses/${c.courseId}`}
              title={c.courseName}
              subtitle={c.className}
              badge={yearLabelFromTerm(c.academicPeriodLabel)}
              visualKey={c.courseVisualKey}
              avatarUserId={teacherUserId}
              hasAvatar={hasAvatar}
              avatarAlt={`ครู ${name}`}
              notice={
                c.pendingReview > 0
                  ? `รอตรวจ ${c.pendingReview} ชิ้น`
                  : "พร้อมดูแลห้องเรียน"
              }
              noticeTone={c.pendingReview > 0 ? "attention" : "success"}
              stats={[
                { value: c.activeStudents, label: "นักเรียน" },
                { value: c.pendingReview, label: "รอตรวจ" },
                { value: c.draftScoreItems, label: "ร่างคะแนน" },
              ]}
              actionLabel="ดูข้อมูล"
              menu={
                <TeacherCourseCardMenu
                  courseId={c.courseId}
                  courseName={c.courseName}
                />
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}
