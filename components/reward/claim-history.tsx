import type { CourseRewardClaimView } from "@/lib/reward/course-milestones";
import { formatRewardDateTime } from "@/lib/reward/presentation";

const actions: Record<string, string> = {
  REQUESTED: "ส่งคำขอ",
  APPROVED: "อนุมัติ",
  WITHDRAWN: "ถอนอนุมัติ",
  REJECTED: "ปฏิเสธ",
  CANCELLED: "ยกเลิก",
  REPLACED: "เปลี่ยนไปใช้คำขอใหม่",
  FULFILLED: "ส่งมอบแล้ว",
  EXCEPTION: "ส่งมอบกรณีพิเศษ",
};
export function ClaimHistory({
  events,
  claim,
}: {
  claim: CourseRewardClaimView;
  events: (CourseRewardClaimView["events"][number] & {
    internalNote?: string | null;
  })[];
}) {
  return (
    <details className="rw-log">
      <summary>
        รายละเอียดคำขอ
        {events.length ? " · " + events.length + " เหตุการณ์" : ""}
      </summary>
      <p>
        เกณฑ์ตอนยื่น {claim.snapshotTierRequiredScore}
        {claim.basis === "PERCENT_V1" ? "% (เดิม)" : " คะแนน"} · รุ่น{" "}
        {claim.snapshotTierVersion}
      </p>
      {claim.snapshotTierDescription && <p>{claim.snapshotTierDescription}</p>}
      <p>
        วิธีรับ:{" "}
        {claim.snapshotTierFulfillmentInstructions || "ติดต่อครูประจำวิชา"}
      </p>
      {claim.resolvedAt && !events.length && (
        <p>ปิดคำขอ {formatRewardDateTime(claim.resolvedAt)} น.</p>
      )}
      <ol>
        {events.map((e) => (
          <li key={e.rowVersion} className="break-words">
            <strong>
              {e.action === "REPLACED" && !e.fromStatus
                ? "ส่งคำขอแทนใบเดิม"
                : (actions[e.action] ?? e.action)}
            </strong>{" "}
            · {formatRewardDateTime(e.createdAt)} น.
            <p>
              {e.possible > 0
                ? "คะแนนขณะนั้น " + e.earned + "/" + e.possible
                : "ไม่มีคะแนนที่ประกาศ"}
            </p>
            {e.reason && <p>เหตุผล: {e.reason}</p>}
            {e.internalNote && <p>บันทึกส่วนตัวของครู: {e.internalNote}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
