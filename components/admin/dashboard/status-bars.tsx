import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { STATUS_PRESENTATION } from "@/components/admin/account-status-badge";
import { DIRECTORY_STATUSES } from "@/lib/admin/user-directory";
import type { getSchoolMetrics } from "@/lib/dashboard/admin-school";
import { insightsHref, type Insights } from "@/lib/dashboard/admin-insights";

type Bar = { label: string; count: number; href: string; fill: string };
function Bars({
  title,
  bars,
  footer,
}: {
  title: string;
  bars: Bar[];
  footer?: string;
}) {
  const total = bars.reduce((n, t) => n + t.count, 0);
  return (
    <section className="ad-panel p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <span className="text-sm text-ink-soft">
          รวม {total.toLocaleString("th-TH")}
        </span>
      </div>
      <div className="mt-3 grid gap-1">
        {bars.map((b) => (
          <Link
            key={b.label}
            href={b.href}
            className="group grid gap-1.5 rounded-lg px-1 py-2 hover:bg-bg"
          >
            <span className="flex items-center gap-2 text-sm">
              {b.label}
              <strong className="ml-auto text-base">
                {b.count.toLocaleString("th-TH")}
              </strong>
              <ChevronRight
                size={15}
                aria-hidden
                className="text-ink-soft group-hover:text-blue-700"
              />
            </span>
            <span
              className="h-2 overflow-hidden rounded-full bg-bg"
              aria-hidden
            >
              <span
                className={"block h-full rounded-full " + b.fill}
                style={{ width: (total ? (b.count / total) * 100 : 0) + "%" }}
              />
            </span>
          </Link>
        ))}
      </div>
      {footer && <p className="mt-3 text-sm text-ink-soft">{footer}</p>}
    </section>
  );
}

export function StatusBars({
  data,
  q,
}: {
  data: Awaited<ReturnType<typeof getSchoolMetrics>>;
  q: Insights;
}) {
  function details(filters: Partial<Insights>) {
    return insightsHref(
      q,
      { search: "", scope: "current", ...filters },
      "#records"
    );
  }
  const accounts = DIRECTORY_STATUSES.filter(
    (status) => !q.status || status === q.status
  ).map((status) => ({
    label: STATUS_PRESENTATION[status].label,
    count: data.accounts
      .filter((a) => a.status === status)
      .reduce((n, row) => n + row.count, 0),
    fill:
      status === "ACTIVE"
        ? "bg-[var(--ad-primary)]"
        : status === "SUSPENDED"
          ? "bg-orange-700"
          : "bg-red-700",
    href: details({ view: "users", status }),
  }));
  const courses = (["active", "archive"] as const)
    .filter((value) => !q.lifecycle || q.lifecycle === value)
    .map((lifecycle) => ({
      label: lifecycle === "active" ? "กำลังใช้งาน" : "สิ้นสุดแล้ว",
      count: data.courses[lifecycle],
      fill:
        lifecycle === "active"
          ? "bg-[var(--ad-accent)]"
          : "bg-[var(--ad-violet)]",
      href: details({ view: "courses", lifecycle }),
    }));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Bars
        title="สถานะบัญชีปัจจุบัน"
        bars={accounts}
        footer={
          "บัญชีนิรนามทั้งระบบ " +
          data.anonymizedTotal.toLocaleString("th-TH") +
          " บัญชี · ไม่รวมในยอดด้านบน"
        }
      />
      <Bars title="สถานะรายวิชาปัจจุบัน" bars={courses} />
    </div>
  );
}
