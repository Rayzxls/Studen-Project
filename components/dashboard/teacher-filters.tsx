"use client";
import { useState } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import {
  teacherHref,
  type TeacherQuery,
} from "@/lib/dashboard/teacher-insights";

export function ReportFilters({
  q,
  assignments,
  personal = false,
  statuses,
}: {
  q: TeacherQuery;
  personal?: boolean;
  assignments: { id: string; title: string }[];
  statuses: Record<string, string>;
}) {
  const [period, setPeriod] = useState(q.period);
  const work = q.report === "submissions";
  return (
    <form className="tw-panel tw-filter" action="/dashboard/insights">
      <input type="hidden" name="tab" value="reports" />
      <input type="hidden" name="course" value={q.course} />
      <input type="hidden" name="report" value={q.report} />
      <input type="hidden" name="sort" value={q.sort} />
      <input type="hidden" name="dir" value={q.dir} />
      {q.report !== "scores" && (
        <label>
          {work ? "วันครบกำหนดส่ง" : "วันเริ่มคาบ"} · เวลาไทย
          <select
            name="period"
            value={period}
            onChange={(e) =>
              setPeriod(e.target.value as TeacherQuery["period"])
            }
          >
            <option value="today">วันนี้</option>
            <option value="7d">7 วันล่าสุด</option>
            <option value="30d">30 วันล่าสุด</option>
            <option value="all">
              {work ? "ทั้งหมด รวมงานไม่มีกำหนด" : "ทั้งหมด"}
            </option>
            {work && <option value="none">ไม่มีกำหนดส่งเท่านั้น</option>}
            <option value="custom">กำหนดเอง</option>
          </select>
        </label>
      )}
      {period === "custom" && (
        <>
          <label>
            ตั้งแต่วันที่
            <input name="from" type="date" required defaultValue={q.from} />
          </label>
          <label>
            ถึงวันที่
            <input name="to" type="date" required defaultValue={q.to} />
          </label>
        </>
      )}
      {work && !personal && (
        <label>
          งานที่มอบหมาย
          <select name="assignment" defaultValue={q.assignment ?? ""}>
            <option value="">ทุกงานที่เผยแพร่</option>
            {assignments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        สถานะในตาราง
        <select name="status" defaultValue={q.status ?? ""}>
          <option value="">ทุกสถานะ</option>
          {Object.entries(statuses).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        ค้นหาในตาราง
        <input
          type="search"
          name="search"
          maxLength={160}
          placeholder={
            personal
              ? work
                ? "ชื่องาน"
                : q.report === "scores"
                  ? "ชื่อรายการคะแนน"
                  : "วันหรือสถานะ"
              : work
                ? "ชื่อนักเรียนหรือชื่องาน"
                : "ชื่อนักเรียน"
          }
          defaultValue={q.search}
        />
      </label>
      <div className="flex flex-wrap gap-4 items-center">
        <a
          className="tw-link"
          href={teacherHref(q, {
            assignment: undefined,
            period: "30d",
            from: undefined,
            to: undefined,
            search: "",
            status: undefined,
            sort: "name",
            dir: "asc",
          })}
        >
          <RotateCcw size={15} aria-hidden />
          ล้าง
        </a>
        <button className="tw-button" type="submit">
          <SlidersHorizontal size={16} aria-hidden />
          แสดงผล
        </button>
      </div>
    </form>
  );
}
