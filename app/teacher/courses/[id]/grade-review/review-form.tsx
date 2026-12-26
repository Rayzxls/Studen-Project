"use client";
import { useState, useTransition } from "react";
import { ClipboardCheck, History } from "lucide-react";
import type { ReviewView } from "@/lib/scoring/legacy-review";
import { submitReview } from "./actions";
const grade = (n: number | null) => (n === null ? "—" : n.toFixed(2));
export function ReviewForm({
  initial,
  courseId,
}: {
  initial: ReviewView;
  courseId: string;
}) {
  const [preview, setPreview] = useState<ReviewView | null>(null);
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(0);
  const [proof, setProof] = useState("");
  const view = preview ?? initial;
  const holds = view.rows.filter((r) => r.pending);
  const locked = initial.history.length > 0 && holds.length > 0;
  const need = holds.filter((r) => r.needsProof);
  const editable =
    (initial.needsPolicy && !view.archived) ||
    (initial.state === "PUBLISHED" && holds.length > 0);
  const affected = view.rows.filter((r) => r.eligible && r.after !== null);
  const compared = affected.filter((r) => r.before !== null);
  const stats = [
    ["เกรดเพิ่ม", compared.filter((r) => r.after! > r.before!).length],
    ["เกรดลด", compared.filter((r) => r.after! < r.before!).length],
    ["คงเดิม", compared.filter((r) => r.after === r.before).length],
    [
      "ยังเทียบไม่ได้",
      view.rows.filter(
        (r) => r.eligible && (r.before === null || r.after === null)
      ).length,
    ],
  ];
  if (!editable && !holds.length && !initial.history.length) {
    return (
      <div className="card-flat flex items-center gap-3 p-5" role="status">
        <ClipboardCheck className="shrink-0 text-green-700" aria-hidden />
        <div>
          <h2 className="font-semibold">{view.course}</h2>
          <p className="text-ink-soft">ไม่มีผลการเรียนที่ต้องตรวจสอบ</p>
        </div>
      </div>
    );
  }
  if (saved)
    return (
      <section role="status" className="card space-y-4 p-6">
        <h2 className="text-xl font-semibold">บันทึกผลรุ่นที่ {saved} แล้ว</h2>
        <p>
          {view.state === "PUBLISHED"
            ? "อัปเดตเฉพาะผลที่ยืนยันแล้ว"
            : "บันทึกเกณฑ์โดยไม่ประกาศเกรด"}
        </p>
        <button className="btn-primary" onClick={() => location.reload()}>
          ดูผลล่าสุด
        </button>
      </section>
    );
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        if (preview) data.set("token", preview.token);
        setError("");
        start(async () => {
          try {
            const result = await submitReview(courseId, data);
            if (result.error) setError(result.error);
            else if (result.view) setPreview(result.view);
            else if (result.version) setSaved(result.version);
          } catch {
            setError("ตรวจการเชื่อมต่อแล้วลองใหม่");
          }
        });
      }}
    >
      <section className="rounded-2xl border border-hairline bg-blue-50 p-5 text-blue-700">
        <h2 className="text-lg font-semibold">
          {view.course} · รุ่น {view.version}
        </h2>
        <p className="mt-1">
          {view.archived
            ? "เก็บถาวร · ยืนยันได้เฉพาะผลที่ขัดแย้ง"
            : view.state === "PUBLISHED"
              ? "ประกาศแล้ว · การยืนยันจะอัปเดตผลทันที"
              : view.state === "WITHDRAWN"
                ? "ถอนประกาศแล้ว · ยืนยันเกณฑ์โดยไม่เปิดเผยเกรด"
                : "ยังไม่ประกาศ · บันทึกเกณฑ์เท่านั้น"}
        </p>
        <p className="mt-2 text-sm">
          รอตรวจ {holds.length} คน · ต้องใช้หลักฐาน {need.length} คน ·
          ไม่นับรายการร่าง {view.drafts} รายการ
        </p>
        {view.needsPolicy && (
          <p>
            เกณฑ์ก่อนย้ายระบบไม่ครบ 8 ระดับ
            เกณฑ์ด้านล่างเป็นเพียงข้อเสนอจนกว่าจะยืนยัน
          </p>
        )}
      </section>
      {editable && (
        <fieldset
          disabled={busy}
          className="card space-y-4 p-5"
          onChange={() => {
            setPreview(null);
            setError("");
          }}
        >
          <legend className="sr-only">ตั้งเกณฑ์</legend>
          <h2 className="font-semibold">ร้อยละขั้นต่ำของแต่ละเกรด</h2>
          {locked && (
            <p>ใช้เกณฑ์และวิธีปัดเศษเดียวกับผลที่ยืนยันไปแล้วในรอบนี้</p>
          )}
          <div className="grid grid-cols-4 gap-3 lg:grid-cols-8">
            {[0, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((g, i) => (
              <label key={g} className="text-sm">
                เกรด {g}
                <input
                  className="input mt-1 w-full"
                  name="bound"
                  type="number"
                  min="0"
                  max="100"
                  required
                  readOnly={!i || locked}
                  defaultValue={initial.policy.bounds[i]}
                />
              </label>
            ))}
          </div>
          <label className="block">
            วิธีปัดเศษ
            {locked && (
              <input
                type="hidden"
                name="rounding"
                value={initial.policy.rounding}
              />
            )}
            <select
              disabled={locked}
              className="input mt-1"
              name="rounding"
              defaultValue={initial.policy.rounding}
            >
              <option value="NONE">ไม่ปัดเศษ</option>
              <option value="HALF_UP">ปัดเป็นจำนวนเต็ม (.5 ขึ้น)</option>
            </select>
          </label>
          {need.length > 0 && (
            <>
              <label className="block">
                ยืนยันคะแนน ณ วันที่ออกทีละคน
                <select
                  className="input mt-1"
                  name="evidenceFor"
                  value={proof}
                  onChange={(e) => setProof(e.target.value)}
                >
                  <option value="">พักรายที่หลักฐานไม่ครบไว้ก่อน</option>
                  {need.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.name} · {r.at?.slice(0, 10)}
                    </option>
                  ))}
                </select>
              </label>
              {proof && (
                <div key={proof} className="grid gap-3 sm:grid-cols-2">
                  {["earned", "possible"].map((n, i) => (
                    <label key={n}>
                      {i ? "คะแนนเต็มเดิม" : "คะแนนเดิม"}
                      <input
                        required
                        className="input mt-1"
                        type="number"
                        min={i}
                        name={n}
                      />
                    </label>
                  ))}
                  <label className="sm:col-span-2">
                    หลักฐานเฉพาะครู · PDF ไม่เกิน 512 KB
                    <input
                      required
                      type="file"
                      name="file"
                      accept="application/pdf"
                      className="mt-2 block w-full"
                    />
                  </label>
                </div>
              )}
            </>
          )}
        </fieldset>
      )}

      {preview && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="status">
          {stats.map(([label, count]) => (
            <div className="card p-4" key={label}>
              <span className="text-sm text-ink-soft">{label}</span>
              <strong className="block text-2xl tabular-nums">
                {count} คน
              </strong>
            </div>
          ))}
        </div>
      )}
      <section className="card divide-y divide-hairline p-4">
        <h2 className="flex items-center gap-2 pb-3 font-semibold">
          <ClipboardCheck size={20} />
          {preview ? "ผลจำลองก่อนยืนยัน" : "ตรวจสอบคะแนนและเกรด"}
        </h2>
        {view.rows.map((r) => (
          <article
            key={r.id}
            className="grid items-center gap-2 py-3 text-sm md:grid-cols-[1fr_2fr]"
          >
            <div>
              <strong>{r.name}</strong>
              {r.removed && " · ออกจากวิชาแล้ว"}
              <p className="text-ink-soft">
                {r.pending
                  ? r.needsProof && !r.possible
                    ? "รอหลักฐาน"
                    : "ผลขัดแย้ง"
                  : r.eligible
                    ? "สมาชิกปัจจุบัน"
                    : "คงผลเดิม"}
              </p>
            </div>
            <dl className="grid grid-cols-3 gap-2 tabular-nums sm:grid-cols-5">
              {[
                ["ได้ / เต็ม", r.possible ? r.earned + "/" + r.possible : "—"],
                ["เกรดก่อนย้ายระบบ", grade(r.course)],
                ["เกรดในประวัติ", grade(r.history)],
                ["เกรดปัจจุบัน", grade(r.before)],
                ["หลังยืนยัน", preview ? grade(r.after) : "—"],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-ink-soft">{k}</dt>
                  <dd
                    className={
                      k === "หลังยืนยัน"
                        ? "font-bold text-blue-700"
                        : "font-medium"
                    }
                  >
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </section>
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">
          {error}
        </p>
      )}
      {editable && (
        <section className="card space-y-4 p-5">
          {preview && (
            <>
              <p>
                ยืนยันผลที่ขัดแย้ง {affected.filter((r) => r.pending).length} คน
                · ยังพักตรวจ {holds.filter((r) => r.after === null).length} คน
              </p>
              {preview.canSave ? (
                <label className="block">
                  เหตุผลในการยืนยัน (5–500 ตัวอักษร)
                  <textarea
                    className="input mt-2"
                    name="reason"
                    required
                    minLength={5}
                    maxLength={500}
                  />
                </label>
              ) : (
                <p>ยังไม่มีรายการที่ยืนยันได้ กรุณาแนบหลักฐานก่อน</p>
              )}
            </>
          )}
          <button
            disabled={busy || (!!preview && !preview.canSave)}
            className="btn-primary min-h-11 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy
              ? "กำลังตรวจสอบ…"
              : !preview
                ? "จำลองผลกระทบ"
                : view.state === "PUBLISHED"
                  ? "ยืนยันและอัปเดตผลทันที"
                  : "ยืนยันเกณฑ์โดยไม่ประกาศ"}
          </button>
        </section>
      )}
      {view.history.length > 0 && (
        <section className="card space-y-3 p-5">
          <h2 className="flex items-center gap-2 font-semibold">
            <History size={18} />
            ประวัติการยืนยัน
          </h2>
          {view.history.map((h) => (
            <p key={h.revision.id} className="break-words text-sm">
              รุ่น {h.revision.version} ·{" "}
              {new Date(h.revision.createdAt).toLocaleString("th-TH")} ·{" "}
              {h.revision.reason}{" "}
              {h.evidenceFor && (
                <a
                  className="text-blue-700 underline"
                  href={`/teacher/courses/${courseId}/grade-review/evidence/${h.revision.id}`}
                >
                  ดาวน์โหลดหลักฐาน
                </a>
              )}
            </p>
          ))}
        </section>
      )}
    </form>
  );
}
