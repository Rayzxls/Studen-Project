import { notFound } from "next/navigation";
import Link from "next/link";
import { requireRole } from "@/lib/auth/guards";
import { gradesEnabled } from "@/lib/scoring/grade-service";
import { readTeacherReport } from "@/lib/scoring/queries";
import { gradeReport, displayPercent } from "@/lib/report/grades";
import { PrintButton } from "@/components/scoring/print-button";
import { audit } from "@/lib/audit/log";
import { snapshot } from "@/lib/dashboard/export-model";

// Only the issuance time is expected to change between opening and printing.
function printVersion(report: ReturnType<typeof gradeReport>) {
  return snapshot({ ...report, issued: undefined });
}

export const dynamic = "force-dynamic";
export default async function Report({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!gradesEnabled()) notFound();
  const { id } = await params;
  const session = await requireRole(["TEACHER"]).catch(() => notFound());
  const board = await readTeacherReport(id, session.user.id).catch((e) => {
    if (
      e instanceof Error &&
      ["not_course_owner", "course_not_found"].includes(e.message)
    )
      notFound();
    throw e;
  });
  const r = gradeReport(board);
  const viewer = session.user.id;
  const version = printVersion(r);
  async function checkPrintAction() {
    "use server";
    const current = await requireRole(["TEACHER"]).catch(() => null);
    if (!gradesEnabled() || current?.user.id !== viewer) return false;
    const live = await readTeacherReport(id, viewer).catch(() => null);
    return live !== null && printVersion(gradeReport(live)) === version;
  }
  await audit({
    actorId: session.user.id,
    actorRole: "TEACHER",
    action: "CLASS_ANALYTICS_EXPORTED",
    targetType: "CourseOffering",
    targetId: id,
    targetLabel: r.course,
    after: {
      reportType: "teacher_grade_print_view",
      rowCount: r.rows.length,
      version: r.revision,
    },
  });
  return (
    <article className="mx-auto my-6 max-w-4xl space-y-5 rounded-xl bg-white p-6 text-sm text-black print:m-0 print:p-0">
      <div className="flex items-center justify-between print:hidden">
        <Link
          href={
            board.gradeReport?.archived
              ? "/teacher/courses/archived"
              : `/teacher/courses/${id}/scores`
          }
        >
          {board.gradeReport?.archived
            ? "← กลับวิชาที่เก็บถาวร"
            : "← กลับหน้าคะแนน"}
        </Link>
        <PrintButton checkAction={checkPrintAction} />
      </div>
      <div className="border-b-2 border-blue-700 pb-4">
        <div className="flex flex-wrap justify-between gap-2 text-base font-semibold text-blue-700">
          <span>Beagle Classroom</span>
          <span>{r.status}</span>
        </div>
        <h1 className="my-3 break-words text-2xl font-semibold">
          รายงานผลการเรียน · {r.course}
        </h1>
        <p>
          รุ่น: {r.revision} · วันประกาศ: {r.publishedAt} · ออกรายงาน:{" "}
          {r.issued} (เวลาไทย)
        </p>
        <p>
          วิธีคิด: {r.rounding} · ไม่รวมคะแนนฉบับร่าง {r.drafts} รายการ
        </p>
        {r.originalRounding && (
          <p>* คงเกรดที่ประกาศไว้ก่อนทบทวน · {r.originalRounding}</p>
        )}
      </div>
      <h2 className="font-semibold">
        สรุป{r.published ? "เกรดที่ประกาศ" : "เกรดจำลอง"} · ผู้เรียนปัจจุบัน{" "}
        {r.rows.length} คน
        {r.published && r.official.excluded > 0 && (
          <>
            {" "}
            · มีผลประกาศ {r.official.graded} คน · ไม่นับในกราฟ{" "}
            {r.official.excluded} คน
          </>
        )}
      </h2>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8 print:grid-cols-8">
        {r.distribution.map((d) => (
          <div
            key={d.grade}
            className="rounded-lg border border-slate-300 p-2 text-center"
          >
            <div>เกรด {d.grade}</div>
            <strong>{d.count} คน</strong>
          </div>
        ))}
      </div>
      <div className="overflow-x-auto print:overflow-visible">
        <table
          style={{ breakInside: "auto" }}
          className="w-full min-w-[580px] text-right tabular-nums print:min-w-0"
        >
          <thead>
            <tr className="border-b-2 border-slate-400">
              {[
                "ลำดับ",
                "ชื่อ–นามสกุล",
                "คะแนนรวม",
                "ก่อนปัด",
                "ใช้ตัดเกรด",
                r.published ? "เกรด" : "เกรดจำลอง",
              ].map((h) => (
                <th
                  key={h}
                  className="p-2 font-semibold first:text-left [&:nth-child(2)]:text-left"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.rows.map(({ person, result: v }, i) => (
              <tr
                key={person.enrollmentId}
                className="break-inside-avoid border-b border-slate-200"
              >
                <td className="p-2 text-left">{i + 1}</td>
                <td className="max-w-[14rem] break-words p-2 text-left">
                  {person.firstName} {person.lastName}
                </td>
                <td className="p-2">{v ? `${v.earned}/${v.possible}` : "—"}</td>
                <td className="p-2">
                  {v ? displayPercent(v.rawPercent) : "—"}
                </td>
                <td className="p-2">
                  {v ? displayPercent(v.gradePercent) : "—"}
                </td>
                <td className="p-2 font-semibold">
                  {person.waitingPolicy
                    ? "รอครูยืนยันเกณฑ์"
                    : person.reviewing
                      ? "อยู่ระหว่างตรวจสอบ"
                      : (v?.grade ?? "—")}
                  {person.preserved && v?.grade != null && " *"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        ช่องว่างคิดเป็น 0 · เครื่องหมาย ≈ แสดงค่าประมาณเท่านั้น
        {!r.published && " · ผลจำลองนี้ยังไม่มีผลกับนักเรียน"}
      </p>
    </article>
  );
}
