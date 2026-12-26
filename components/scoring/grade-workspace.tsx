"use client";

import { useMemo, useState } from "react";
import type { GradeCommand, GradeState } from "@/lib/scoring/grade-service";
import { ChartColumn, RotateCcw, SlidersHorizontal } from "lucide-react";
import {
  previewPublication,
  standardPolicy,
  publicationBlocker,
  type GradePolicy,
  type PublicationPreviewInput,
} from "@/lib/scoring/publication";
import {
  DEFAULT_GRADE_THRESHOLDS,
  REASON_MIN,
  REASON_MAX,
} from "@/lib/scoring/constants";

type Board = PublicationPreviewInput["board"];
type NamedBoard = {
  items: Board["items"];
  rows: readonly (Board["rows"][number] & { name: string })[];
};
const tabs = ["ตั้งค่า", "ผลการเรียน", "ประกาศ", "ประวัติ"];
const levels = [...DEFAULT_GRADE_THRESHOLDS].reverse();
const field =
  "min-h-11 rounded-xl border border-hairline-strong bg-surface px-3 text-base text-ink focus:outline-2 focus:outline-blue-500";
const standard = standardPolicy.bounds.map(String);
const numberFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 4,
});
function percent(n: number) {
  const value = numberFormat.format(n);
  return (Number(value) === n ? "" : "≈ ") + value + "%";
}

const actions: Record<string, string> = {
  CONFIGURE: "บันทึกเกณฑ์",
  PUBLISH: "ประกาศเกรด",
  WITHDRAW: "ถอนประกาศ",
  RESTORE: "คืนเกณฑ์",
  RECALCULATE: "คำนวณใหม่",
  JOIN: "นักเรียนเข้าร่วม",
  LEGACY: "นำเข้าผลเดิม",
};
type Live = Omit<
  GradeState,
  "pending" | "needsPolicy" | "imported" | "publishedTotals"
> & {
  token: string;
  save: (input: GradeCommand) => Promise<string | null>;
};
export function GradeWorkspace({
  board,
  live,
}: {
  board: NamedBoard;
  live?: Live;
}) {
  const initial = live?.policy ?? standardPolicy;
  const [restore, setRestore] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("ตั้งค่า");
  const [custom, setCustom] = useState(initial.mode === "CUSTOM");
  const [bounds, setBounds] = useState(initial.bounds.map(String));
  const [round, setRound] = useState(initial.rounding === "HALF_UP");
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const [search, setSearch] = useState("");
  const [changed, setChanged] = useState(false);
  const values = custom ? bounds : standard;
  const invalid = values.map(
    (v, i) =>
      !/^\d{1,3}$/.test(v) ||
      Number(v) > 100 ||
      (i > 0 && Number(v) <= Number(values[i - 1]))
  );
  const bad = invalid.some(Boolean);
  const revised =
    restore !== null ||
    round !== (initial.rounding === "HALF_UP") ||
    custom !== (initial.mode === "CUSTOM") ||
    String(values) !== String(initial.bounds);
  const simulation = useMemo(() => {
    if (bad) return null;
    const policy: GradePolicy = {
      mode: custom ? "CUSTOM" : "STANDARD",
      bounds: values.map(Number),
      rounding: round ? "HALF_UP" : "NONE",
    };
    try {
      return previewPublication({
        board,
        policy,
        archivedAt: null,
        published: live?.published ?? null,
        previousPolicy: initial,
        revising: revised,
      });
    } catch {
      return null;
    }
  }, [board, custom, values, round, bad, revised, live, initial]);
  const names = useMemo(
    () => new Map(board.rows.map((r) => [r.enrollmentId, r.name])),
    [board]
  );
  const sim = simulation;
  const rows =
    sim?.rows.filter(
      (row) =>
        (!changed || row.previousGrade !== row.result?.grade) &&
        names
          .get(row.enrollmentId)
          ?.toLowerCase()
          .includes(search.trim().toLowerCase())
    ) ?? [];
  const ready = sim && !sim.blocked && sim.rows.length > 0;
  const blocker =
    sim && publicationBlocker(sim, { reason, acknowledgedDrafts: ack });
  const published = board.items.filter((i) => i.publishedAt !== null);
  function reset() {
    setRestore(null);
    setBounds(standard);
    setCustom(false);
    setRound(false);
    setReason("");
    setAck(false);
    setChanged(false);
    setSearch("");
  }
  async function submit(event: GradeCommand["event"]) {
    if (!live || pending) return;
    const withdraw = event === "WITHDRAW";
    if (
      !window.confirm(
        actions[event] +
          (live.published && !withdraw
            ? " และอัปเดตผลที่นักเรียนเห็นทันที"
            : "") +
          " ใช่ไหม?"
      )
    )
      return;
    setPending(true);
    setError("");
    try {
      const message = await live.save({
        event,
        token: live.token,
        requestId: crypto.randomUUID(),
        restoredVersion: event === "RESTORE" ? restore : null,
        reason,
        acknowledgedDrafts: ack,
        policy: withdraw
          ? { ...initial, bounds: [...initial.bounds] }
          : {
              mode: custom ? "CUSTOM" : "STANDARD",
              bounds: values.map(Number),
              rounding: round ? "HALF_UP" : "NONE",
            },
      });
      if (message) setError(message);
    } catch {
      setError("ตรวจสอบประวัติก่อนลองอีกครั้ง เนื่องจากการเชื่อมต่อขัดข้อง");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="min-w-0 space-y-4 text-sm text-ink tabular-nums">
      <header className="card space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-semibold">จัดการเกรด</h2>
          <span className="rounded-full bg-blue-50 px-3 py-1 font-medium text-blue-700">
            {!live
              ? "จำลองเท่านั้น"
              : live.published
                ? "ประกาศแล้ว"
                : live.history[0]?.state === "WITHDRAWN"
                  ? "ถอนประกาศแล้ว"
                  : "ยังไม่ประกาศ"}
          </span>
        </div>
        <p className="text-ink-soft">
          {live
            ? "ดูผลจำลองก่อนยืนยันในแท็บประกาศ การแก้เกณฑ์หลังประกาศจะอัปเดตผลนักเรียนทันทีเมื่อบันทึก"
            : "นักเรียนไม่เห็นผลจำลอง ระบบยังไม่บันทึกหรือประกาศเกรด เมื่อโหลดหน้าใหม่ค่าจะกลับเป็นมาตรฐาน"}
        </p>
        <nav
          aria-label="จัดการเกรด"
          className="grid grid-cols-2 gap-1 rounded-2xl bg-bg p-1 sm:grid-cols-4"
        >
          {tabs.map((t) => (
            <button
              type="button"
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                if (t === "ตั้งค่า") setRestore(null);
                setTab(t);
              }}
              className={
                "min-h-11 cursor-pointer rounded-xl px-2 font-medium transition-colors " +
                (tab === t
                  ? "bg-surface text-blue-700 shadow-sm"
                  : "text-ink-soft hover:bg-surface")
              }
            >
              {t}
            </button>
          ))}
        </nav>
      </header>
      {tab === "ประวัติ" ? (
        <div className="card p-6">
          <h3 className="font-semibold">ประวัติการประกาศ</h3>
          {live ? (
            <ol className="divide-y divide-hairline">
              {!live.history.length && <li>ยังไม่มีประวัติ</li>}
              {live.history.map((h) => (
                <li key={h.version} className="space-y-2 py-4">
                  <strong>
                    รุ่น {h.version} · {actions[h.event]}{" "}
                    {h.restoredVersion && "จากรุ่น " + h.restoredVersion}
                  </strong>{" "}
                  ·{" "}
                  {new Date(h.createdAt).toLocaleString("th-TH", {
                    timeZone: "Asia/Bangkok",
                  })}
                  <p>
                    {h.mode === "STANDARD" ? "มาตรฐาน" : "กำหนดเอง"} ·{" "}
                    {h.rounding === "NONE" ? "ไม่ปัดเศษ" : "ปัดเศษ .5 ขึ้น"} ·{" "}
                    {h.bounds.join(" / ")}
                  </p>
                  {h.reason && (
                    <p className="break-words">เหตุผล: {h.reason}</p>
                  )}
                  {h.version !== live.version && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        setCustom(h.mode === "CUSTOM");
                        setBounds(h.bounds.map(String));
                        setRound(h.rounding === "HALF_UP");
                        setReason("");
                        setAck(false);
                        setRestore(h.version);
                        setTab("ประกาศ");
                      }}
                    >
                      จำลองเกณฑ์รุ่นนี้กับคะแนนปัจจุบัน
                    </button>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-ink-soft">
              หน้านี้ยังไม่ได้เชื่อมต่อประวัติการประกาศเกรด
              การทดลองเปลี่ยนเกณฑ์จะไม่สร้างประวัติ
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 px-2 text-ink-soft">
            <span>
              ใช้คะแนนที่เผยแพร่แล้ว {published.length}/{board.items.length}{" "}
              รายการ
            </span>
            <span>
              เต็ม {published.reduce((s, i) => s + i.fullScore, 0)} คะแนน
            </span>
            <span>ช่องว่างคิดเป็น 0</span>
          </div>
          {sim && sim.drafts.length > 0 && (
            <p className="break-words rounded-xl bg-orange-50 p-3 text-orange-700">
              ไม่นำฉบับร่าง {sim.drafts.length} รายการมาคิด:{" "}
              {sim.drafts.map((d) => d.name).join(" · ")}
            </p>
          )}
          <div
            className={
              tab === "ตั้งค่า"
                ? "grid gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)]"
                : "space-y-4"
            }
          >
            {tab === "ตั้งค่า" && (
              <div className="card min-w-0 space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-base font-semibold">
                    <SlidersHorizontal size={18} />
                    เกณฑ์ตัดเกรด
                  </h3>
                  <button
                    type="button"
                    onClick={reset}
                    className="flex min-h-11 cursor-pointer items-center gap-1 text-blue-700 hover:underline"
                  >
                    <RotateCcw size={15} />
                    คืนค่ามาตรฐาน
                  </button>
                </div>
                <fieldset className="flex flex-wrap gap-x-5">
                  <legend className="sr-only">รูปแบบเกณฑ์</legend>
                  {["มาตรฐาน", "กำหนดเอง"].map((s, i) => (
                    <label
                      key={s}
                      className="flex min-h-11 cursor-pointer items-center gap-2"
                    >
                      <input
                        type="radio"
                        name="policy"
                        checked={custom === !!i}
                        onChange={() => setCustom(!!i)}
                      />
                      {s}
                    </label>
                  ))}
                </fieldset>
                <p id="bound-hint" className="text-ink-soft">
                  ร้อยละขั้นต่ำของแต่ละเกรด ใช้จำนวนเต็ม 0–100 เรียงจากน้อยไปมาก
                  ห้ามซ้ำ
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
                  {levels.map(({ grade }, i) => (
                    <label className="grid min-w-0 gap-1" key={grade}>
                      เกรด {grade}
                      <input
                        aria-describedby="bound-hint"
                        aria-invalid={invalid[i]}
                        className={
                          field +
                          " w-full min-w-0 disabled:bg-bg aria-invalid:border-red-700"
                        }
                        inputMode="numeric"
                        disabled={!i || !custom}
                        value={values[i]}
                        onChange={(e) =>
                          setBounds(
                            bounds.map((v, j) => (i === j ? e.target.value : v))
                          )
                        }
                      />
                    </label>
                  ))}
                </div>
                <label className="grid gap-2 font-medium">
                  วิธีปัดเศษ
                  <select
                    className={field + " w-full cursor-pointer"}
                    value={round ? "HALF_UP" : "NONE"}
                    onChange={(e) => setRound(e.target.value === "HALF_UP")}
                  >
                    <option value="NONE">ไม่ปัดเศษ</option>
                    <option value="HALF_UP">ปัดเป็นจำนวนเต็ม (.5 ขึ้น)</option>
                  </select>
                </label>
                <p className="text-ink-soft">
                  {round
                    ? "79.49% → 79% และ 79.50% → 80%"
                    : "ใช้ร้อยละจริง เช่น 79.50% ยังไม่ถึง 80%"}{" "}
                  โดยไม่เปลี่ยนคะแนนดิบ
                </p>
              </div>
            )}

            {!sim ? (
              <p role="alert" className="card h-fit p-5 text-red-700">
                {bad
                  ? "ตรวจร้อยละขั้นต่ำอีกครั้ง ต้องเป็นจำนวนเต็มเรียงเพิ่มขึ้นและไม่เกิน 100"
                  : "ข้อมูลคะแนนไม่ถูกต้อง กรุณาตรวจรายการคะแนนก่อนจำลอง"}
              </p>
            ) : !ready ? (
              <p role="status" className="card h-fit p-5">
                {sim.blocked
                  ? "ยังไม่มีคะแนนที่เผยแพร่ให้คำนวณ"
                  : "ยังไม่มีนักเรียนในรายวิชา"}
              </p>
            ) : (
              <div className="card min-w-0 space-y-4 p-4 sm:p-5">
                <h3 className="flex items-center gap-2 text-base font-semibold">
                  <ChartColumn size={19} />
                  ผลจำลอง · {sim.rows.length} คน
                </h3>
                <p className="text-ink-soft">
                  {live
                    ? live.published
                      ? "เทียบกับเกรดที่ประกาศล่าสุด"
                      : "เทียบกับเกณฑ์ปัจจุบัน ยังไม่ใช่ผลประกาศ"
                    : "เทียบกับเกณฑ์มาตรฐานแบบไม่ปัดเศษ ไม่ใช่ผลประกาศเดิม"}
                </p>
                <div
                  aria-live="polite"
                  aria-atomic="true"
                  className="grid grid-cols-3 gap-2 text-center"
                >
                  {(
                    [
                      [
                        "เพิ่มขึ้น",
                        sim.counts.increased,
                        "bg-green-50 text-green-700",
                      ],
                      [
                        "ลดลง",
                        sim.counts.decreased,
                        "bg-orange-50 text-orange-700",
                      ],
                      ["เท่าเดิม", sim.counts.unchanged, "bg-bg text-ink"],
                    ] as const
                  ).map(([label, n, color]) => (
                    <div key={label} className={"rounded-xl py-3 " + color}>
                      {label}{" "}
                      <strong className="block text-xl font-semibold">
                        {n} คน
                      </strong>
                    </div>
                  ))}
                </div>
                {tab === "ตั้งค่า" && (
                  <>
                    <h4 className="font-medium">จำนวนนักเรียนแยกตามเกรด</h4>
                    <ul className="space-y-2">
                      {sim.distribution.map((d) => (
                        <li className="flex items-center gap-3" key={d.grade}>
                          <span className="w-16">เกรด {d.grade}</span>
                          <div className="h-3 flex-1 overflow-hidden rounded-full bg-bg">
                            <div
                              className="h-full rounded-full bg-blue-500"
                              style={{ width: d.percent + "%" }}
                            />
                          </div>
                          <span className="w-16 text-right">{d.count} คน</span>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="btn-primary w-full cursor-pointer"
                      onClick={() => setTab("ผลการเรียน")}
                    >
                      ดูผลรายคน
                    </button>
                  </>
                )}
                {tab === "ผลการเรียน" && (
                  <>
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="search"
                        aria-label="ค้นหานักเรียน"
                        placeholder="ค้นหานักเรียน"
                        className={field + " min-w-0 max-w-full"}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                      <label className="flex min-h-11 cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={changed}
                          onChange={(e) => setChanged(e.target.checked)}
                        />
                        เฉพาะคนที่เกรดเปลี่ยน
                      </label>
                    </div>
                    <p>
                      เกณฑ์{custom ? "กำหนดเอง" : "มาตรฐาน"} ·{" "}
                      {round ? "ปัดเศษ .5 ขึ้น" : "ไม่ปัดเศษ"} · ≈
                      แสดงค่าประมาณเท่านั้น
                    </p>
                    {rows.length === 0 ? (
                      <p>ไม่พบนักเรียนตามเงื่อนไข</p>
                    ) : (
                      <div className="max-h-[60vh] overflow-auto" tabIndex={0}>
                        <table className="w-full min-w-[660px] text-right">
                          <thead className="sticky top-0 bg-bg">
                            <tr>
                              {[
                                "นักเรียน",
                                "คะแนน",
                                "ร้อยละจริง",
                                "ใช้ตัดเกรด",
                                live ? "ก่อนเปลี่ยน" : "มาตรฐาน",
                                "จำลอง",
                                "ผลต่าง",
                              ].map((h) => (
                                <th
                                  className="p-2 font-medium first:text-left"
                                  key={h}
                                >
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map(
                              ({
                                enrollmentId: id,
                                result: r,
                                previousGrade: g,
                                marks,
                              }) =>
                                r &&
                                g !== null && (
                                  <tr
                                    className="border-b border-hairline hover:bg-bg"
                                    key={id}
                                  >
                                    <th
                                      scope="row"
                                      className="p-2 text-left font-medium"
                                    >
                                      {names.get(id)}
                                      <details className="text-xs font-normal text-ink-soft">
                                        <summary className="cursor-pointer py-2">
                                          ดูคะแนนย่อย
                                        </summary>
                                        {published.map((i) => (
                                          <p key={i.id}>
                                            {i.name}:{" "}
                                            {marks[i.id] ?? "ว่าง (คิด 0)"}/
                                            {i.fullScore}
                                          </p>
                                        ))}
                                      </details>
                                    </th>
                                    <td>
                                      {r.earned}/{r.possible}
                                    </td>
                                    <td>{percent(r.rawPercent)}</td>
                                    <td>{percent(r.gradePercent)}</td>
                                    <td>{g}</td>
                                    <td className="font-semibold text-blue-700">
                                      {r.grade}
                                    </td>
                                    <td className="pr-2">
                                      {g === r.grade
                                        ? "เท่าเดิม"
                                        : g < r.grade
                                          ? "เพิ่มขึ้น"
                                          : "ลดลง"}
                                    </td>
                                  </tr>
                                )
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
                {tab === "ประกาศ" && (
                  <>
                    <h4 className="font-semibold">
                      ตรวจสอบก่อนประกาศ · ยังไม่ส่งผลให้นักเรียน
                    </h4>
                    <p>
                      เกณฑ์{custom ? "กำหนดเอง" : "มาตรฐาน"} ·{" "}
                      {round ? "ปัดเศษ .5 ขึ้น" : "ไม่ปัดเศษ"}
                    </p>
                    <p>
                      {levels
                        .map(({ grade }, i) => `เกรด ${grade} ≥ ${values[i]}%`)
                        .join(" · ")}
                    </p>
                    {!live && !!sim.drafts.length && (
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={ack}
                          onChange={(e) => setAck(e.target.checked)}
                        />
                        รับทราบว่าไม่รวมคะแนนฉบับร่าง
                      </label>
                    )}
                    {!live && revised && (
                      <label className="grid gap-2">
                        เหตุผลในการเปลี่ยนเกณฑ์หรือวิธีปัดเศษ ({REASON_MIN}–
                        {REASON_MAX} ตัวอักษร)
                        <textarea
                          className={field + " py-2"}
                          maxLength={REASON_MAX}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </label>
                    )}
                    {!live && (
                      <p
                        role="status"
                        className="rounded-xl bg-blue-50 p-3 text-blue-700"
                      >
                        {blocker === "confirm_drafts"
                          ? "กรุณารับทราบรายการร่าง"
                          : revised && blocker === "invalid_reason"
                            ? "กรุณาระบุเหตุผลอย่างน้อย 5 ตัวอักษร"
                            : "ตรวจเงื่อนไขเบื้องต้นแล้ว"}{" "}
                        · ยังไม่เปิดให้ประกาศจริง
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          {live && tab === "ประกาศ" && (
            <div className="card space-y-4 p-5">
              {restore !== null && (
                <p>คืนเกณฑ์รุ่น {restore} โดยไม่ย้อนคะแนนดิบ</p>
              )}
              {!!sim?.drafts.length && (
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={ack}
                    onChange={(e) => setAck(e.target.checked)}
                  />
                  รับทราบว่าไม่รวมคะแนนฉบับร่าง
                </label>
              )}
              <label className="grid gap-2">
                เหตุผลในการปรับเกณฑ์หรือถอนประกาศ (5–500 ตัวอักษร)
                <textarea
                  className={field}
                  maxLength={REASON_MAX}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-3">
                {revised ? (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={
                      pending ||
                      !sim ||
                      blocker === "confirm_drafts" ||
                      ((published.length > 0 || restore !== null) &&
                        reason.trim().length < REASON_MIN)
                    }
                    onClick={() =>
                      submit(restore !== null ? "RESTORE" : "CONFIGURE")
                    }
                  >
                    {restore !== null ? "ยืนยันคืนเกณฑ์" : "บันทึกเกณฑ์"}
                    {live.published ? "และปรับผลประกาศ" : ""}
                  </button>
                ) : (
                  !live.published && (
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={
                        pending || !ready || blocker === "confirm_drafts"
                      }
                      onClick={() => submit("PUBLISH")}
                    >
                      ประกาศเกรด
                    </button>
                  )
                )}
                {live.published && (
                  <button
                    type="button"
                    className="btn-secondary text-red-700"
                    disabled={pending || reason.trim().length < REASON_MIN}
                    onClick={() => submit("WITHDRAW")}
                  >
                    ถอนประกาศ
                  </button>
                )}
              </div>
              {error && (
                <p role="alert" className="text-red-700">
                  {error}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
