import Link from "next/link";
import {
  BookOpen,
  Users,
  ClipboardCheck,
  Clock3,
  ChevronRight,
  ArrowUpRight,
  CalendarDays,
} from "lucide-react";
import { getTeacherStats } from "@/lib/dashboard/queries";
import {
  getTeacherAttendanceToday,
  type ReviewQueueItem,
} from "@/lib/dashboard/action-center";
import { AnimatedStat } from "./animated-stat";

export async function TeacherHero({
  teacherUserId,
  queue,
}: {
  teacherUserId: string;
  queue: ReviewQueueItem[];
}) {
  const [stats, today] = await Promise.all([
    getTeacherStats(teacherUserId),
    getTeacherAttendanceToday(teacherUserId),
  ]);
  const minutes = stats.weeklyTeachingMinutes;
  const cards = [
    {
      icon: ClipboardCheck,
      label: "งานรอตรวจ",
      count: stats.ungradedSubmissions,
      unit: "ชิ้น",
      detail: queue.length
        ? "จาก " + queue.length + " งาน"
        : "ตรวจครบทุกชิ้นแล้ว",
      to: "#review",
      tone: "orange",
    },
    {
      icon: Clock3,
      label: "คาบวันนี้",
      count: today.length,
      unit: "คาบ",
      detail:
        "สัปดาห์นี้ " +
        Math.floor(minutes / 60) +
        " ชม." +
        (minutes % 60 ? " " + (minutes % 60) + " นาที" : ""),
      to: "#today",
      tone: "blue",
    },
    {
      icon: BookOpen,
      label: "วิชาที่สอน",
      count: stats.courseCount,
      unit: "วิชา",
      detail: "เฉพาะวิชาที่ใช้งาน",
      to: "/dashboard#my-courses",
      tone: "violet",
    },
    {
      icon: Users,
      label: "นักเรียนไม่ซ้ำ",
      count: stats.studentCount,
      unit: "คน",
      detail: stats.enrollmentCount + " การลงทะเบียน",
      to: "/dashboard/insights?list=students#roster",
      tone: "teal",
    },
  ];
  return (
    <>
      <div className="tw-grid tw-stats">
        {cards.map(({ icon: Icon, label, count, unit, to, detail, tone }) => (
          <Link
            key={to}
            className="tw-panel tw-tile"
            data-tone={tone}
            href={to}
            prefetch={false}
          >
            <div className="flex items-center gap-2">
              <span className="tw-icon">
                <Icon size={20} aria-hidden />
              </span>
              <span className="font-medium">{label}</span>
              <ArrowUpRight
                className="ml-auto text-ink-soft"
                size={16}
                aria-hidden
              />
            </div>
            <div className="mt-3">
              <strong className="text-3xl">
                <AnimatedStat value={count} />
              </strong>{" "}
              {unit}
            </div>
            <p className="mt-1 text-sm text-ink-soft">{detail}</p>
          </Link>
        ))}
      </div>
      <div className="tw-grid tw-day">
        <section className="tw-panel" id="review">
          <div className="tw-heading">
            <h2>
              <ClipboardCheck aria-hidden size={20} />
              คิวงานรอตรวจ
            </h2>
            <Link
              className="tw-link"
              href="/dashboard/insights?tab=reports"
              prefetch={false}
            >
              ดูรายงาน <ArrowUpRight size={16} aria-hidden />
            </Link>
          </div>
          {!queue.length ? (
            <p className="tw-empty">ตรวจครบทุกชิ้นแล้ว</p>
          ) : (
            <div className="tw-queue">
              {queue.map((r) => (
                <Link
                  key={r.assignmentId}
                  className="tw-row"
                  href={`/teacher/courses/${r.courseId}/assignments/${r.assignmentId}?filter=pending`}
                  prefetch={false}
                >
                  <div className="min-w-0 flex-1">
                    <strong>{r.title}</strong>
                    <p className="mt-1 text-sm text-ink-soft">
                      {[r.courseName, r.className].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <span className="tw-badge" data-tone="orange">
                    {r.pendingCount} ชิ้น
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </Link>
              ))}
            </div>
          )}
        </section>
        <section className="tw-panel" id="today">
          <div className="tw-heading">
            <h2>
              <CalendarDays size={20} aria-hidden />
              ตารางสอนวันนี้
            </h2>
            <Link className="tw-link" href="/teacher/timetable">
              ตารางทั้งหมด <ChevronRight size={16} aria-hidden />
            </Link>
          </div>
          {!today.length ? (
            <p className="tw-empty">วันนี้ไม่มีคาบตามตาราง</p>
          ) : (
            today.map((t) => (
              <Link
                key={t.courseId + t.startTime}
                className="tw-row flex-wrap"
                href={`/teacher/courses/${t.courseId}/attendance`}
                prefetch={false}
              >
                <div className="grid text-center">
                  <strong>{t.startTime}</strong>
                  <span className="text-sm text-ink-soft">{t.endTime}</span>
                </div>
                <div className="min-w-32 flex-1 border-l-2 border-hairline-strong pl-3">
                  <strong>{t.courseName}</strong>
                  <p className="mt-1 text-sm text-ink-soft">
                    {[t.className, t.location].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <span
                  className="tw-badge"
                  data-tone={t.status === "MARKED" ? "teal" : "blue"}
                >
                  {t.status === "MARKED"
                    ? "เช็กแล้ว " + t.markedCount + "/" + t.activeStudents
                    : t.status === "OPENED"
                      ? "เปิดคาบแล้ว"
                      : "ยังไม่เปิดคาบ"}
                </span>
              </Link>
            ))
          )}
        </section>
      </div>
    </>
  );
}
