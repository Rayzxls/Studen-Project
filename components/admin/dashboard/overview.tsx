import Link from "next/link";
import {
  ArrowUpRight,
  ChevronRight,
  ShieldAlert,
  ShieldCheck,
  Info,
  Activity,
  MailPlus,
  UsersRound,
  Users,
  GraduationCap,
  BookOpen,
  ScrollText,
} from "lucide-react";
import { identityFoundationMutationsEnabled } from "@/lib/identity/feature-flags";
import type { AdminStats } from "@/lib/dashboard/admin-metrics";
import type { getAuditSummary } from "@/lib/dashboard/admin-details";
export function OverviewCards({ stats }: { stats: AdminStats }) {
  const cards = [
    {
      label: "ครู",
      count: stats.teacherCount,
      unit: "คน",
      icon: Users,
      color: "bg-blue-50 text-[var(--ad-primary)]",
      href: "/admin/teachers",
    },
    {
      label: "นักเรียน",
      count: stats.studentCount,
      unit: "คน",
      icon: GraduationCap,
      color: "bg-[var(--ad-violet-soft)] text-[var(--ad-violet)]",
      href: "/admin/students",
    },
    {
      label: "วิชาที่ใช้งานอยู่",
      count: stats.courseCount,
      unit: "วิชา",
      icon: BookOpen,
      color: "bg-[var(--ad-wash)] text-[var(--ad-accent)]",
      href: "/admin/courses?lifecycle=active",
    },
    {
      label: "วิกฤตใน 7 วัน",
      count: stats.criticalAuditsLast7d,
      unit: "เหตุการณ์",
      icon: stats.criticalAuditsLast7d ? ShieldAlert : ShieldCheck,
      color: stats.criticalAuditsLast7d
        ? "bg-red-50 text-red-700"
        : "bg-green-50 text-green-700",
      href: stats.criticalAuditHref,
    },
  ];
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:gap-4">
      {cards.map(({ label, count, unit, icon: Icon, color, href }) => (
        <Link
          href={href}
          key={label}
          className="ad-panel ad-tile group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 p-4 sm:block sm:p-5"
        >
          <div className="contents sm:flex sm:items-center sm:justify-between">
            <span
              className={
                "row-span-2 grid size-10 place-items-center rounded-xl " + color
              }
            >
              <Icon size={21} aria-hidden />
            </span>
            <ArrowUpRight
              aria-hidden
              size={18}
              className="col-start-3 row-span-2 row-start-1 text-ink-soft group-hover:text-blue-700"
            />
          </div>
          <div className="text-sm font-medium text-ink-soft sm:mt-3">
            {label}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 sm:mt-1">
            <strong className="text-2xl font-semibold tracking-tight sm:text-3xl">
              {count.toLocaleString("th-TH")}
            </strong>
            <span className="text-sm text-ink-soft">{unit}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}

export function Shortcuts({ noTeachers }: { noTeachers: boolean }) {
  const invite = identityFoundationMutationsEnabled();
  const items = [
    ...(invite
      ? [
          {
            icon: MailPlus,
            title: "เชิญครูหรือนำเข้า CSV",
            href: "/admin/teachers/invites",
          },
        ]
      : []),
    { icon: UsersRound, title: "ผู้ใช้งานทั้งหมด", href: "/admin/users" },
    { icon: Users, title: "จัดการข้อมูลครู", href: "/admin/teachers" },
    { icon: Activity, title: "กิจกรรมในระบบ", href: "/admin/activity" },
    { icon: ScrollText, title: "บันทึกการตรวจสอบ", href: "/admin/audit" },
  ];
  return (
    <section className="ad-panel p-4 sm:p-6">
      <h2 className="text-lg font-semibold">ทางลัดผู้ดูแล</h2>
      {noTeachers && (
        <p className="mt-2 text-sm text-orange-700">ยังไม่มีบัญชีครูในระบบ</p>
      )}
      <div className="mt-3 grid gap-1">
        {items.map(({ icon: Icon, title, href }) => (
          <Link
            key={href}
            className="group flex min-h-13 items-center gap-3 rounded-xl px-2 py-2 text-sm font-medium hover:bg-blue-50 hover:text-blue-700"
            href={href}
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-bg text-ink-soft group-hover:bg-surface group-hover:text-blue-700">
              <Icon size={18} aria-hidden />
            </span>
            {title}
            <ChevronRight
              size={16}
              aria-hidden
              className="ml-auto text-ink-soft"
            />
          </Link>
        ))}
      </div>
    </section>
  );
}

export function AuditPanel({
  audit,
  dates,
}: {
  audit: Awaited<ReturnType<typeof getAuditSummary>>;
  dates: string;
}) {
  const levels = [
    {
      key: "CRITICAL",
      name: "วิกฤต",
      icon: ShieldAlert,
      tone: "bg-red-50 text-red-700",
    },
    {
      key: "IMPORTANT",
      name: "สำคัญ",
      icon: ShieldCheck,
      tone: "bg-orange-50 text-orange-700",
    },
    {
      key: "VERBOSE",
      name: "ทั่วไป",
      icon: Info,
      tone: "bg-blue-50 text-blue-700",
    },
  ] as const;
  return (
    <section
      className="ad-panel @container p-4 sm:px-6 sm:py-5"
      aria-label="สรุป Audit Log"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-lg font-semibold">
          บันทึกการตรวจสอบ <span lang="en">Audit Log</span>
        </h2>
        <Link className="ad-link" href={audit.href}>
          ดูทุกระดับ <ArrowUpRight size={16} aria-hidden />
        </Link>
      </div>
      <p className="text-sm text-ink-soft">เหตุการณ์ที่เกิดขึ้น · {dates}</p>
      <div className="mt-3 grid gap-2 @min-[620px]:grid-cols-3">
        {levels.map(({ key, name, icon: Icon, tone }) => (
          <Link
            href={audit.links[key]}
            key={key}
            className="group flex min-h-16 items-center gap-3 rounded-xl border border-hairline px-3 py-2 hover:border-blue-500"
          >
            <span
              className={"grid size-9 place-items-center rounded-xl " + tone}
            >
              <Icon aria-hidden size={19} />
            </span>
            <span className="text-sm font-medium">{name}</span>
            <strong className="ml-auto text-xl font-semibold">
              {audit.counts[key].toLocaleString("th-TH")}
            </strong>
            <ChevronRight
              aria-hidden
              size={16}
              className="text-ink-soft group-hover:text-blue-700"
            />
          </Link>
        ))}
      </div>
    </section>
  );
}
