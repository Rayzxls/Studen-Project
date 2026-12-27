import Link from "next/link";
import { CalendarDays, ChartColumn, LayoutDashboard } from "lucide-react";
import { requireRole } from "@/lib/auth/guards";
import { getAdminStats } from "@/lib/dashboard/admin-metrics";
import { getSchoolMetrics } from "@/lib/dashboard/admin-school";
import {
  getSchoolDetails,
  getAuditSummary,
} from "@/lib/dashboard/admin-details";
import {
  readInsights,
  insightsHref,
  selectedPeriod,
  trendBins,
  type Params,
} from "@/lib/dashboard/admin-insights";
import { bangkokRange } from "@/lib/dashboard/dates";
import {
  OverviewCards,
  Shortcuts,
  AuditPanel,
} from "@/components/admin/dashboard/overview";
import { CreationTrend } from "@/components/admin/dashboard/creation-trend";
import { ReportFilters } from "@/components/admin/dashboard/report-filters";
import { Records } from "@/components/admin/dashboard/records";
import { StatusBars } from "@/components/admin/dashboard/status-bars";
import { ExportButtons } from "@/components/dashboard/export-buttons";
import { schoolSnapshot } from "@/lib/dashboard/export-school";
import "./dashboard.css";

export const dynamic = "force-dynamic";

const thaiDay = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  await requireRole(["ADMIN"]);
  const params = await searchParams;
  const reports = params.tab === "reports";
  const stored = readInsights(params);
  const q = reports ? stored : readInsights({ period: "7d" });
  const now = new Date();
  const reportsUrl =
    stored && Object.keys(params).some((k) => k !== "tab")
      ? insightsHref(stored, { page: stored.page })
      : "/admin/dashboard?tab=reports";
  return (
    <div className="admin-insights mx-auto grid max-w-[1500px] min-w-0 grid-cols-1 gap-5 p-4 sm:p-6 xl:gap-6 xl:p-8">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold md:text-3xl">
            แดชบอร์ดผู้ดูแลระบบ
          </h1>
          <span className="inline-flex items-center gap-2 text-sm text-ink-soft">
            <CalendarDays size={16} aria-hidden />
            {thaiDay.format(now)}
          </span>
        </div>
        <nav
          aria-label="มุมมองแดชบอร์ด"
          className="mt-4 flex gap-3 border-b border-hairline-strong sm:gap-6"
        >
          {[
            {
              label: "ภาพรวม",
              icon: LayoutDashboard,
              href: reportsUrl.replace("tab=reports", "tab=overview"),
              active: !reports,
            },
            {
              label: "สถิติและรายงาน",
              icon: ChartColumn,
              href: reportsUrl,
              active: reports,
            },
          ].map(({ label, icon: Icon, href, active }) => (
            <Link
              aria-current={active ? "page" : undefined}
              className={
                "inline-flex min-h-12 items-center gap-2 border-b-[3px] px-1 text-sm font-semibold sm:text-base " +
                (active
                  ? "border-[var(--ad-primary)] text-[var(--ad-primary)]"
                  : "border-transparent text-ink-soft hover:text-blue-700")
              }
              key={label}
              href={href}
            >
              <Icon aria-hidden size={18} />
              {label}
            </Link>
          ))}
        </nav>
      </div>
      {!q ? (
        <div role="alert" className="ad-panel p-6">
          <h2 className="text-lg font-semibold">ตัวกรองไม่ถูกต้อง</h2>
          <p className="mt-2 text-ink-soft">
            กรุณาตรวจวันที่เริ่มต้นและสิ้นสุด รวมถึงประเภทและสถานะที่เลือก
          </p>
          <Link className="ad-link" href="/admin/dashboard?tab=reports">
            ล้างตัวกรองและลองใหม่
          </Link>
        </div>
      ) : (
        <DashboardBody q={q} now={now} reports={reports} />
      )}
    </div>
  );
}

async function DashboardBody({
  q,
  reports,
  now,
}: {
  q: NonNullable<ReturnType<typeof readInsights>>;
  reports: boolean;
  now: Date;
}) {
  const period = selectedPeriod(q);
  const range = bangkokRange(period, now);
  const dates = range
    ? thaiDay.formatRange(range.from, new Date(+range.toExclusive - 1))
    : "ทุกช่วงเวลา";
  const [school, audit, stats, details] = await Promise.all([
    getSchoolMetrics(
      { period, role: q.role, status: q.status, lifecycle: q.lifecycle },
      now
    ),
    getAuditSummary(period, now),
    !reports ? getAdminStats(now) : null,
    reports
      ? getSchoolDetails({
          ...q,
          created: q.scope === "created" ? range : null,
        })
      : null,
  ]);
  const trend = (
    <CreationTrend
      bins={trendBins(school.created, range)}
      q={q}
      dates={dates}
      key={insightsHref(q)}
    />
  );
  const log = <AuditPanel audit={audit} dates={dates} />;
  if (stats)
    return (
      <>
        <OverviewCards stats={stats} />
        <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
          {trend}
          <Shortcuts noTeachers={stats.teacherCount === 0} />
        </div>
        {log}
      </>
    );
  return (
    <>
      <ReportFilters q={q} key={insightsHref(q)} />
      {details && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">รายงานภาพรวมโรงเรียน</h2>
            <p className="text-sm text-ink-soft">
              สรุปและตารางทุกหน้าตามตัวกรอง
              {q.view === "users" ? " · ไม่ระบุชื่อผู้ใช้" : ""}
            </p>
          </div>
          <ExportButtons
            kind="school"
            query={insightsHref(q).split("?")[1]}
            version={schoolSnapshot(school, details, audit)}
          />
        </div>
      )}
      <StatusBars data={school} q={q} />
      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        {trend}
        {log}
      </div>
      {details && <Records q={q} data={details} dates={dates} />}
    </>
  );
}
