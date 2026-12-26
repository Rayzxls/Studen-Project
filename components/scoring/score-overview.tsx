import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FilePenLine,
  CircleDashed,
  Users,
  ClipboardList,
  BookOpenCheck,
  History,
  SlidersHorizontal,
} from "lucide-react";
import { COURSE_SCORE_LIMIT } from "@/lib/scoring/constants";
import { CreateScoreItemForm } from "./create-score-item-form";

export function ReviewNotice({
  courseId,
  needsPolicy,
  count,
}: {
  courseId: string;
  needsPolicy: boolean;
  count: number;
}) {
  if (!needsPolicy && !count) return null;
  return (
    <Link
      href={`/teacher/courses/${courseId}/grade-review`}
      className="mb-4 flex min-h-12 items-center gap-3 rounded-xl bg-orange-50 px-4 py-3 text-sm font-medium text-orange-700 hover:underline"
    >
      <History size={18} aria-hidden className="shrink-0" />
      <span className="flex-1">
        {needsPolicy && "เกณฑ์ก่อนย้ายระบบไม่ครบ กรุณายืนยันเกณฑ์ก่อนแก้ไข"}
        {needsPolicy && count > 0 && " · "}
        {count > 0 && `ตรวจสอบผลการเรียนที่ไม่ตรงกัน ${count} คน`}
      </span>
      <ArrowRight size={18} aria-hidden className="shrink-0" />
    </Link>
  );
}

export function ScoreOverview({
  courseId,
  total,
  published,
  count,
  postedCount,
  remaining,
  students,
}: {
  courseId: string;
  total: number;
  published: number;
  count: number;
  postedCount: number;
  remaining: number;
  students: number;
}) {
  const limit = COURSE_SCORE_LIMIT;
  const arc = (n: number) => (n / Math.max(limit, total)) * 360;
  const parts = [
    {
      icon: CheckCircle2,
      name: "ใช้ตัดเกรด",
      value: published,
      hint: `เผยแพร่แล้ว ${postedCount} รายการ`,
      tone: "text-blue-700 bg-blue-50",
      dot: "bg-blue-500",
    },
    {
      icon: FilePenLine,
      name: "ฉบับร่าง",
      value: total - published,
      hint: `ยังไม่นับ ${count - postedCount} รายการ`,
      tone: "text-orange-700 bg-orange-50",
      dot: "bg-orange-500",
    },
    {
      icon: CircleDashed,
      name: "คงเหลือ",
      value: remaining,
      hint: remaining ? "เพิ่มรายการได้" : "เต็มจำนวนแล้ว",
      tone: "text-ink-soft bg-bg",
      dot: "bg-hairline-strong",
    },
  ];
  return (
    <>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">สมุดคะแนน</h2>
          <p className="mt-1 flex items-center gap-2 text-sm text-ink-soft">
            <Users size={16} aria-hidden />
            นักเรียน {students} คน
            <span className="mx-1 h-3 w-px bg-hairline-strong" />
            <ClipboardList size={16} aria-hidden />
            {count} รายการคะแนน
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto [&>button]:grow">
          <Link
            href={`/teacher/courses/${courseId}/scores?view=grades`}
            className="btn-secondary min-h-11 grow rounded-xl px-4 text-sm"
          >
            <SlidersHorizontal size={17} aria-hidden /> จัดการเกรด
          </Link>
          <CreateScoreItemForm courseId={courseId} remaining={remaining} />
        </div>
      </header>
      <div className="mb-5 grid gap-3 tabular-nums lg:grid-cols-[1.1fr_3fr]">
        <div className="flex items-center gap-4 rounded-2xl border border-blue-500/20 bg-blue-50 p-4 sm:px-5">
          <div
            aria-hidden
            className="grid size-20 shrink-0 place-items-center rounded-full"
            style={{
              background: `conic-gradient(var(--color-blue-500) ${arc(published)}deg, var(--color-orange-500) 0 ${arc(total)}deg, var(--color-hairline-strong) 0)`,
            }}
          >
            <div className="grid size-16 place-items-center rounded-full bg-blue-50 text-blue-700">
              <BookOpenCheck size={27} strokeWidth={1.8} />
            </div>
          </div>
          <div>
            <p className="text-sm font-medium text-blue-700">จัดสรรแล้ว</p>
            <p className="mt-1 flex flex-wrap items-baseline gap-1 text-ink-soft">
              <strong className="text-3xl font-semibold tracking-tight text-ink">
                {total}
              </strong>{" "}
              / {limit}
            </p>
          </div>
        </div>

        <dl className="grid gap-2 sm:grid-cols-3 sm:gap-3">
          {parts.map(({ icon: Icon, name, value, hint, tone, dot }) => (
            <div
              key={name}
              className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 rounded-2xl border border-hairline bg-surface px-4 py-3 sm:block sm:px-5 sm:py-4"
            >
              <dt className="col-span-2 row-span-2 flex items-center gap-2 text-sm font-medium text-ink-soft sm:justify-between">
                <span className="flex items-center gap-2">
                  <span className={"size-2.5 rounded-full " + dot} />
                  {name}
                </span>
                <span
                  className={
                    "hidden size-8 place-items-center rounded-lg sm:grid " +
                    tone
                  }
                >
                  <Icon aria-hidden size={17} />
                </span>
              </dt>
              <dd className="text-right sm:text-left">
                <strong className="text-xl font-semibold tracking-tight sm:text-2xl">
                  {value}{" "}
                  <span className="text-sm font-medium text-ink-soft">
                    คะแนน
                  </span>
                </strong>
                <p className="text-xs text-ink-soft sm:mt-1">{hint}</p>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {total > limit && (
        <p
          role="status"
          className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700"
        >
          คะแนนเต็มเกิน {limit} คะแนน กรุณาลดคะแนนเต็มก่อนเพิ่มรายการ
        </p>
      )}
    </>
  );
}
