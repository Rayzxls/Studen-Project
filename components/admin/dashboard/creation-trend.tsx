"use client";
import { useId, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ChartNoAxesCombined } from "lucide-react";
import {
  insightsHref,
  type Insights,
  type TrendBin,
} from "@/lib/dashboard/admin-insights";
const fmt = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  timeZone: "Asia/Bangkok",
});
const day = (s: string) => fmt.format(Date.parse(s));
const fullDate = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});
const label = (p: TrendBin) =>
  fullDate.formatRange(new Date(p.from), new Date(p.to));
export function CreationTrend({
  bins,
  q,
  dates,
}: {
  bins: TrendBin[];
  q: Insights;
  dates: string;
}) {
  const uid = useId();
  const [pointer, setPointer] = useState<number | null>(null);
  const n = bins.length;
  const total = (k: "accounts" | "courses") =>
    bins.reduce((sum, t) => sum + t[k], 0);
  const picked = pointer === null ? undefined : bins[pointer];
  const high = Math.max(1, ...bins.flatMap((p) => [p.accounts, p.courses]));
  const max = Math.ceil(high / 4) * 4;
  const x = (i: number) => (n < 2 ? 50 : (i * 100) / (n - 1));
  const y = (value: number) => 100 - (100 * value) / max;
  const points = (k: "accounts" | "courses") =>
    bins.map((p, i) => x(i) + "," + y(p[k])).join(" ");
  const href = (view: "users" | "courses", bin?: TrendBin) =>
    insightsHref(
      q,
      {
        view,
        scope: "created",
        page: 1,
        search: "",
        ...(bin && { period: "custom", from: bin.from, to: bin.to }),
      },
      "#records"
    );
  return (
    <section
      className="ad-panel flex flex-col p-4 sm:p-6"
      aria-label="แนวโน้มการสร้างใหม่"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 className="text-lg font-semibold">บัญชีและรายวิชาใหม่</h2>
        <span className="text-sm text-ink-soft">{dates}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5">
        {[
          ["accounts", "users", "บัญชี"],
          ["courses", "courses", "รายวิชา"],
        ].map(([key, view, title]) => (
          <Link
            key={key}
            className={
              "ad-legend flex min-h-11 items-center gap-1 text-sm hover:underline " +
              (key === "courses" ? "second" : "")
            }
            href={href(view as "users" | "courses")}
          >
            {title}{" "}
            <strong className="ml-1 text-xl">
              {total(key as "accounts" | "courses").toLocaleString("th-TH")}
            </strong>
            <ArrowUpRight size={14} aria-hidden />
          </Link>
        ))}
      </div>
      {n === 0 ? (
        <div className="my-auto grid min-h-46 place-content-center justify-items-center gap-2 text-center text-sm text-ink-soft">
          <ChartNoAxesCombined size={28} aria-hidden />
          ไม่มีรายการสร้างใหม่ในช่วงนี้
          <Link
            className="ad-link"
            href={insightsHref(q, {
              period: "all",
              scope: "current",
              search: "",
            })}
          >
            ดูทุกช่วงเวลา
          </Link>
        </div>
      ) : (
        <>
          <div className="relative mt-4 mb-8 mr-4 ml-8 min-h-40 flex-1 text-xs text-ink-soft">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="absolute inset-x-0 border-t border-dashed border-hairline-strong"
                style={{ top: i * 25 + "%" }}
              >
                <span className="absolute right-full -translate-y-1/2 pr-2">
                  {max - (i * max) / 4}
                </span>
              </div>
            ))}
            <svg
              viewBox="0 0 100 100"
              className="absolute inset-0 h-full w-full overflow-visible"
              aria-hidden="true"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id={uid} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0"
                    stopColor="var(--ad-primary)"
                    stopOpacity=".17"
                  />
                  <stop
                    offset="1"
                    stopColor="var(--ad-primary)"
                    stopOpacity=".01"
                  />
                </linearGradient>
              </defs>
              {n > 1 && (
                <polygon
                  points={"0,100 " + points("accounts") + " 100,100"}
                  fill={"url(#" + uid + ")"}
                />
              )}
              {(["accounts", "courses"] as const).map((k) => (
                <polyline
                  key={k}
                  points={points(k)}
                  fill="none"
                  stroke={
                    k === "accounts" ? "var(--ad-primary)" : "var(--ad-accent)"
                  }
                  strokeWidth="2.5"
                  strokeDasharray={k === "courses" ? "5 5" : undefined}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            {bins.map((p, i) => (
              <div
                className="absolute inset-y-0"
                key={p.from}
                style={{ left: x(i) + "%" }}
              >
                {(n <= 8 || pointer === i) &&
                  (["accounts", "courses"] as const).map((k) => (
                    <span
                      key={k}
                      style={{ top: y(p[k]) + "%" }}
                      className={
                        "absolute -translate-x-1/2 -translate-y-1/2 border-2 bg-surface " +
                        (k === "accounts"
                          ? "size-3 rounded-full border-[var(--ad-primary)]"
                          : "size-2.5 border-[var(--ad-accent)]")
                      }
                    />
                  ))}
              </div>
            ))}
            {[...new Set([0, Math.floor((n - 1) * 0.5), n - 1])].map((i) => (
              <span
                key={i}
                className="absolute top-full mt-2 -translate-x-1/2 whitespace-nowrap"
                style={{ left: x(i) + "%" }}
              >
                {day(bins[i].from)}
              </span>
            ))}

            <input
              aria-label="เลือกวันเพื่อดูจำนวน"
              aria-valuetext={
                picked
                  ? label(picked) +
                    " บัญชี " +
                    picked.accounts +
                    " รายวิชา " +
                    picked.courses
                  : "เลือกวันที่"
              }
              type="range"
              min={0}
              max={n - 1}
              value={pointer ?? n - 1}
              onChange={(e) => setPointer(+e.target.value)}
              onFocus={() => setPointer((i) => i ?? n - 1)}
              onPointerMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setPointer(
                  Math.round(
                    (n - 1) *
                      Math.min(
                        1,
                        Math.max(0, (e.clientX - rect.left) / rect.width)
                      )
                  )
                );
              }}
              className="peer absolute inset-0 h-full w-full cursor-crosshair opacity-0"
            />
            <div className="pointer-events-none absolute inset-0 rounded-lg peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ad-primary)]" />
          </div>
          <details className="text-sm">
            <summary className="min-h-11 py-3 font-medium text-ink-soft">
              {picked
                ? label(picked) +
                  " · " +
                  picked.accounts +
                  " บัญชี · " +
                  picked.courses +
                  " วิชา"
                : "ดูตัวเลขตามช่วงเวลา"}
            </summary>
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-right">
                <thead>
                  <tr>
                    <th className="text-left">วันที่</th>
                    <th>บัญชี</th>
                    <th>วิชา</th>
                  </tr>
                </thead>
                <tbody>
                  {bins.map((p) => (
                    <tr key={p.from} className="border-t border-hairline">
                      <td className="py-2 text-left">{label(p)}</td>
                      {(["users", "courses"] as const).map((view) => {
                        const count = view === "users" ? p.accounts : p.courses;
                        return (
                          <td key={view}>
                            {count ? (
                              <Link
                                className="ad-link min-w-11 underline"
                                href={href(view, p)}
                                aria-label={
                                  label(p) +
                                  (view === "users" ? " บัญชี " : " รายวิชา ") +
                                  count
                                }
                              >
                                {count}
                              </Link>
                            ) : (
                              0
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
