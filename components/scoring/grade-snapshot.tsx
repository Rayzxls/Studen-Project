import {
  ArrowRight,
  BookOpenCheck,
  ChartColumn,
  ChevronDown,
  CircleHelp,
  TrendingDown,
  TrendingUp,
  Minus,
} from "lucide-react";
import type {
  previewPublication,
  PublicationPreviewInput,
} from "@/lib/scoring/publication";
import { formatPercent } from "@/lib/scoring/format";

type Preview = ReturnType<typeof previewPublication>;
type Items = PublicationPreviewInput["board"]["items"];

export function ScoreSources({
  published,
  drafts,
  preview,
}: {
  published: Items;
  drafts: Items;
  preview?: Preview | null;
}) {
  const row =
    preview?.rows.length === 1 && preview.rows[0].result
      ? preview.rows[0]
      : null;
  const possible = published.reduce((sum, item) => sum + item.fullScore, 0);
  return (
    <section className="card-flat min-w-0 border border-hairline p-4 sm:p-5">
      <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">
        <BookOpenCheck size={19} aria-hidden className="text-blue-700" />
        คะแนนที่ใช้คำนวณ
        <span className="ml-auto text-sm font-medium text-blue-700">
          เต็ม {possible} คะแนน
        </span>
      </h3>
      {preview && published.length > 0 && (
        <ul className="mt-3 max-h-56 divide-y divide-hairline overflow-y-auto">
          {published.map((item, i) => {
            const mark = row?.marks[item.id];
            return (
              <li key={item.id} className="flex items-center gap-3 py-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-bg text-xs font-medium text-ink-soft">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
                  {item.name}
                </span>
                {row && mark == null && (
                  <span className="text-xs text-orange-700">ยังไม่กรอก</span>
                )}
                <span className="shrink-0 font-medium">
                  {row ? (mark ?? "—") + "/" : ""}
                  {item.fullScore}
                  {!row && " คะแนน"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-ink-soft">
        เผยแพร่แล้ว {published.length} รายการ · ช่องว่างคิดเป็น 0
      </p>
      {drafts.length > 0 && (
        <details className="group mt-3 rounded-xl bg-orange-50 text-orange-700">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-medium hover:underline">
            ไม่รวมฉบับร่าง {drafts.length} รายการ{" "}
            <ChevronDown
              size={16}
              aria-hidden
              className="group-open:rotate-180"
            />
          </summary>
          <p className="px-3 pb-3 [overflow-wrap:anywhere]">
            ไม่นำฉบับร่าง {drafts.length} รายการมาคิด:{" "}
            {drafts.map((d) => d.name).join(" · ")}
          </p>
        </details>
      )}
    </section>
  );
}

export function GradeSnapshot({
  preview,
  published,
  onView,
}: {
  preview: Preview;
  published: boolean;
  onView: () => void;
}) {
  const { counts, rows } = preview;
  const single = rows.length === 1 ? rows[0].result : null;
  const stats = [
    {
      label: "เพิ่มขึ้น",
      value: counts.increased,
      Icon: TrendingUp,
      tone: "text-green-700",
    },
    {
      label: "เท่าเดิม",
      value: counts.unchanged,
      Icon: Minus,
      tone: "text-ink-soft",
    },
    {
      label: "ลดลง",
      value: counts.decreased,
      Icon: TrendingDown,
      tone: "text-orange-700",
    },
    ...(counts.first
      ? [
          {
            label: "ไม่มีผลเทียบ",
            value: counts.first,
            Icon: CircleHelp,
            tone: "text-ink-soft",
          },
        ]
      : []),
  ];
  return (
    <section className="card-flat overflow-hidden border border-hairline">
      <div className="relative isolate overflow-hidden bg-blue-50 p-4 text-blue-700 sm:p-5">
        <div
          aria-hidden
          className="absolute -top-36 -right-28 -z-10 size-80 rounded-full border-[30px] border-blue-500/5 ring-[30px] ring-blue-500/5"
        />
        <h3 className="flex items-center gap-2 font-semibold text-base">
          <ChartColumn size={19} aria-hidden />
          ผลจำลอง
          <span className="ml-auto text-sm font-medium">
            นักเรียน {rows.length} คน
          </span>
        </h3>
        {single ? (
          <div
            aria-live="polite"
            className="mt-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <p className="text-3xl font-semibold tracking-tight text-ink">
                {formatPercent(single.gradePercent)}
              </p>
              <p className="mt-1">
                {single.earned} จาก {single.possible} คะแนน
              </p>
            </div>
            <ArrowRight size={22} aria-hidden className="hidden sm:block" />
            <div className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 font-semibold">
              เกรด <strong className="text-3xl">{single.grade}</strong>
            </div>
          </div>
        ) : (
          <p className="mt-4 font-medium">
            เกรดเปลี่ยน{" "}
            <strong className="mx-1 text-3xl text-ink">
              {counts.increased + counts.decreased}
            </strong>{" "}
            คน
          </p>
        )}
      </div>
      <div className="p-4 sm:p-5">
        <p className="text-ink-soft">
          {published ? "เทียบกับเกรดที่ประกาศล่าสุด" : "เทียบกับเกณฑ์ปัจจุบัน"}
        </p>
        <dl
          className="my-4 flex flex-wrap gap-y-3"
          aria-live="polite"
          aria-atomic="true"
        >
          {stats.map(({ label, value, Icon, tone }) => (
            <div
              key={label}
              className="min-w-20 flex-1 text-center not-first:border-l not-first:border-hairline"
            >
              <dt
                className={
                  "flex items-center justify-center gap-1 text-xs font-medium " +
                  tone
                }
              >
                <Icon size={15} aria-hidden />
                {label}
              </dt>
              <dd className="mt-1 text-lg font-semibold">
                {value}{" "}
                <span className="text-xs font-normal text-ink-soft">คน</span>
              </dd>
            </div>
          ))}
        </dl>
        <button
          type="button"
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 font-semibold text-surface hover:bg-blue-700/90"
          onClick={onView}
        >
          ดูผลรายคน <ArrowRight size={17} aria-hidden />
        </button>
      </div>
    </section>
  );
}
