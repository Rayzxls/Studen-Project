import {
  CheckCheck,
  CircleAlert,
  Clock3,
  PackageCheck,
  History,
  Gift,
} from "lucide-react";
import type {
  CourseRewardClaimView,
  TeacherCourseRewardClaimItem,
} from "@/lib/reward/course-milestones";
import { formatRewardDateTime } from "@/lib/reward/presentation";
import { ClaimHistory } from "./claim-history";
import { RewardImage } from "./reward-image";
import "./milestones.css";

export function rewardValue(value: number, basis = "POINTS_V2") {
  if (basis === "PERCENT_V1") return Number(value.toFixed(2)) + "% (เดิม)";
  return value + " คะแนน";
}
export function requestScore(c: CourseRewardClaimView) {
  return rewardValue(
    c.basis === "PERCENT_V1" ? c.snapshotScorePercent : c.snapshotEarnedScore,
    c.basis
  );
}
export function ClaimStatus({
  status,
}: {
  status: CourseRewardClaimView["status"];
}) {
  const [label, tone, Icon] = (
    {
      PENDING: ["รอตรวจ", "warm", Clock3],
      APPROVED: ["อนุมัติแล้ว · รอมอบ", "blue", PackageCheck],
      FULFILLED: ["ส่งมอบแล้ว", "good", CheckCheck],
      CANCELLED: ["ยกเลิกแล้ว", "neutral", History],
      REPLACED: ["เปลี่ยนคำขอแล้ว", "neutral", History],
      REJECTED: ["ปฏิเสธแล้ว", "danger", CircleAlert],
      SUPERSEDED: ["ข้ามไประดับสูงกว่า", "neutral", History],
    } as const
  )[status];
  return (
    <span className={"rw-badge rw-" + tone}>
      <Icon size={16} aria-hidden />
      {label}
    </span>
  );
}

export function EmptyRewards({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="rw-empty">
      <Gift size={30} aria-hidden />
      <h4>{title}</h4>
      <p>{hint}</p>
    </div>
  );
}
export function RewardHistory({
  claims,
  teacher = false,
}: {
  claims: (CourseRewardClaimView | TeacherCourseRewardClaimItem)[];
  teacher?: boolean;
}) {
  return (
    <section className="rw-panel rw-history" aria-labelledby="rw-history">
      <h3 id="rw-history">
        <History aria-hidden />
        {teacher ? "ประวัติคำขอล่าสุด" : "ประวัติคำขอของฉัน"}
      </h3>
      {!claims.length ? (
        <p className="rw-muted">
          {teacher
            ? "คำขอที่สิ้นสุดแล้วจะแสดงที่นี่"
            : "ยังไม่มีประวัติการขอรางวัล"}
        </p>
      ) : (
        <ol>
          {claims.map((c) => (
            <li className="rw-history-item" key={c.id}>
              <div className="rw-line">
                <RewardImage
                  title={c.snapshotTierTitle}
                  imageId={c.snapshotImageId}
                />
                <div className="rw-grow">
                  <h4>
                    {teacher && "student" in c
                      ? c.student.firstName + " " + c.student.lastName + " · "
                      : ""}
                    {c.snapshotTierTitle}
                  </h4>
                  <p className="rw-muted">
                    {c.requestedAt
                      ? "ยื่น " + formatRewardDateTime(c.requestedAt) + " น. · "
                      : ""}
                    ตอนยื่น {requestScore(c)}
                  </p>
                </div>
                <ClaimStatus status={c.status} />
              </div>
              {c.resolutionReason && (
                <p className="rw-note">เหตุผล: {c.resolutionReason}</p>
              )}
              <ClaimHistory events={c.events} claim={c} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
