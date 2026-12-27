"use client";
import Link from "next/link";
import { useState } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import type { Insights } from "@/lib/dashboard/admin-insights";

export const field =
  "min-h-11 min-w-0 w-full rounded-xl border border-hairline-strong bg-surface px-3 text-base sm:text-sm font-medium text-ink";
const label =
  "grid min-w-0 content-start gap-1.5 text-sm font-medium text-ink-soft";
export function ReportFilters({ q }: { q: Insights }) {
  const [period, setPeriod] = useState(q.period);
  return (
    <form action="/admin/dashboard" className="ad-panel grid gap-4 p-4 sm:p-5">
      <input type="hidden" name="tab" value="reports" />
      <input type="hidden" name="view" value={q.view} />
      <input type="hidden" name="scope" value={q.scope} />
      <input type="hidden" name="sort" value={q.sort} />
      <input type="hidden" name="dir" value={q.dir} />
      {q.search && <input type="hidden" name="search" value={q.search} />}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className={label}>
          ช่วงวันที่
          <select
            className={field}
            name="period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as Insights["period"])}
          >
            <option value="today">วันนี้</option>
            <option value="7d">7 วันล่าสุด</option>
            <option value="30d">30 วันล่าสุด</option>
            <option value="all">ทั้งหมด</option>
            <option value="custom">กำหนดเอง</option>
          </select>
        </label>
        <label className={label}>
          ประเภทผู้ใช้
          <select name="role" className={field} defaultValue={q.role ?? ""}>
            <option value="">ทุกประเภท</option>
            <option value="ADMIN">ผู้ดูแลระบบ</option>
            <option value="TEACHER">ครู</option>
            <option value="STUDENT">นักเรียน</option>
          </select>
        </label>
        <label className={label}>
          สถานะบัญชี
          <select name="status" className={field} defaultValue={q.status ?? ""}>
            <option value="">ทุกสถานะบัญชี</option>
            <option value="ACTIVE">ใช้งาน</option>
            <option value="SUSPENDED">ระงับชั่วคราว</option>
            <option value="DELETION_PENDING">รอลบบัญชี</option>
          </select>
        </label>
        <label className={label}>
          สถานะรายวิชา
          <select
            name="lifecycle"
            className={field}
            defaultValue={q.lifecycle ?? ""}
          >
            <option value="">ทุกรายวิชา</option>
            <option value="active">กำลังใช้งาน</option>
            <option value="archive">สิ้นสุดแล้ว</option>
          </select>
        </label>
        {period === "custom" && (
          <>
            <label className={label}>
              ตั้งแต่วันที่
              <input
                className={field}
                type="date"
                name="from"
                defaultValue={q.from}
                required
              />
            </label>
            <label className={label}>
              ถึงวันที่
              <input
                className={field}
                type="date"
                name="to"
                defaultValue={q.to}
                required
              />
            </label>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="max-w-prose text-sm text-ink-soft">
          ช่วงวันที่ใช้กับยอดสร้างใหม่และ Audit Log เท่านั้น · เวลาไทย
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <Link
            className="ad-link"
            href="/admin/dashboard?tab=reports"
            onClick={(e) => {
              if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
                e.currentTarget.closest("form")?.reset();
                setPeriod("30d");
              }
            }}
          >
            <RotateCcw size={15} aria-hidden /> ล้างตัวกรอง
          </Link>
          <button type="submit" className="ad-primary">
            <SlidersHorizontal size={16} aria-hidden /> แสดงผล
          </button>
        </div>
      </div>
    </form>
  );
}
