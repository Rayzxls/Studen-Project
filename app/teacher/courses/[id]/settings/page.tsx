import { notFound, redirect } from "next/navigation";
import { gradesEnabled } from "@/lib/scoring/grade-service";
import { db } from "@/lib/db/client";
import { requireRole } from "@/lib/auth/guards";
import { getCourseOfferingForTeacher } from "@/lib/course/queries";
import { getClassCodeInviteStatus } from "@/lib/course/class-code";
import { listTimetableSlots } from "@/lib/attendance/timetable";
import { CourseShell } from "@/components/course/course-shell";
import { ClassCodeCard } from "@/components/class-code-card";
import { ClassCodeControls } from "@/components/course/class-code-controls";
import { ArchiveCourseDialog } from "@/components/course/archive-course-dialog";
import { TimetableEditor } from "@/components/attendance/timetable-editor";
import { GradeThresholdsCard } from "@/components/scoring/grade-thresholds-card";
import { teacherCourseTabs } from "../_tabs";
import { CourseDetailsForm } from "../../course-details-form";
import { courseLearnerGroup, courseVisualKey } from "@/lib/course/display";

// Auth-gated DB-fetching page — skip static prerender.
export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string | string[] }>;
}

export default async function CourseSettingsPage({
  params,
  searchParams,
}: PageProps) {
  let session;
  try {
    session = await requireRole(["TEACHER"]);
  } catch {
    redirect("/dashboard");
  }

  const [{ id }, { edit }] = await Promise.all([params, searchParams]);
  const [course, slots] = await Promise.all([
    getCourseOfferingForTeacher(id, session.user.id),
    listTimetableSlots(id),
  ]);
  if (!course) notFound();
  const grades = gradesEnabled();
  const latest = grades
    ? await db.gradeRevision.findFirst({
        where: { courseOfferingId: id },
        orderBy: { version: "desc" },
        select: { version: true, state: true },
      })
    : null;

  // Invite links + the QR payload must be absolute. If neither explicit env
  // is set, fall back to Vercel's system-provided production domain before
  // localhost — otherwise a missing env var silently ships localhost invite
  // QR codes to students (bare domain, no protocol, per Vercel docs).
  const appUrl = (
    process.env.AUTH_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000")
  ).replace(/\/$/, "");
  const inviteStatus = getClassCodeInviteStatus(course);
  const codeExpiresAtLabel = course.codeExpiresAt
    ? new Intl.DateTimeFormat("th-TH", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Bangkok",
      }).format(course.codeExpiresAt)
    : null;

  return (
    <CourseShell
      session={session}
      course={course}
      eyebrow="รายวิชาที่สอน"
      backHref="/teacher/courses"
      tabs={teacherCourseTabs(id)}
    >
      <div className="space-y-4">
        <details
          id="course-details"
          open={edit === "1"}
          className="card scroll-mt-24 p-5"
        >
          <summary className="cursor-pointer font-medium text-ink">
            แก้ไขข้อมูลรายวิชา
          </summary>
          <div className="mx-auto mt-4 max-w-3xl">
            <CourseDetailsForm
              course={{
                id: course.id,
                name: course.name,
                description: course.description,
                subjectCode: course.subjectCode,
                learnerGroupLabel: course.learnerGroupLabel,
                academicPeriodLabel: course.academicPeriodLabel,
                creditHours: course.creditHours,
              }}
            />
          </div>
        </details>
        <ClassCodeCard
          classCode={course.classCode}
          courseName={course.name}
          className={courseLearnerGroup(course) ?? ""}
          appUrl={appUrl}
          canJoin={inviteStatus === "READY"}
          inviteStatus={inviteStatus}
          codeExpiresAtLabel={codeExpiresAtLabel}
        />
        <ClassCodeControls
          courseId={id}
          classCode={course.classCode}
          codeActive={course.codeActive}
          codeExpiresAt={course.codeExpiresAt}
        />
        {/* Anchor target for the "set the timetable" hint on the course feed. */}
        <div id="timetable" className="scroll-mt-24">
          <TimetableEditor
            courseId={id}
            courseName={course.name}
            subjectCode={course.subjectCode}
            courseVisualKey={courseVisualKey(course)}
            className={courseLearnerGroup(course) ?? ""}
            courseMeetingUrl={course.meetingUrl}
            slots={slots}
          />
        </div>
        {grades ? (
          <a
            href={`/teacher/courses/${id}/scores?view=grades`}
            className="btn-secondary"
          >
            ดูเกณฑ์และจัดการเกรดรายวิชา
          </a>
        ) : (
          <GradeThresholdsCard />
        )}
        <ArchiveCourseDialog
          courseId={id}
          courseName={course.name}
          gradeVersion={
            grades && latest?.state !== "PUBLISHED"
              ? String(latest?.version ?? 0)
              : undefined
          }
        />
      </div>
    </CourseShell>
  );
}
