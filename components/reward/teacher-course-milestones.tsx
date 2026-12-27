import { ListChecks, Medal, Trophy, TriangleAlert } from "lucide-react";
import {
  ArchiveCourseRewardTierButton,
  TierEditor,
} from "./course-milestone-actions";
import { RewardImage } from "./reward-image";
import type { TeacherCourseRewardMilestoneDashboard } from "@/lib/reward/course-milestones";
import {
  RewardHistory,
  EmptyRewards,
  rewardValue,
} from "./reward-presentation";
import { RewardQueue } from "./reward-queue";

export function TeacherCourseMilestones({
  dashboard,
  readOnly = false,
}: {
  dashboard: TeacherCourseRewardMilestoneDashboard;
  readOnly?: boolean;
}) {
  const {
    tiers,
    courseOfferingId: courseId,
    planned,
    pendingClaims,
  } = dashboard;
  const review = pendingClaims.filter((c) => !c.qualified).length;
  return (
    <div className="rw-space">
      <section className="rw-header">
        <span className="rw-mark">
          <Trophy size={30} aria-hidden />
        </span>
        <div className="rw-grow">
          <h2>รางวัลประจำวิชา</h2>
          <p>
            {pendingClaims.length
              ? "มีคำขอค้าง " + pendingClaims.length + " รายการ"
              : "ตรวจคำขอและจัดการระดับรางวัล"}
            {review > 0 && " · ต้องทบทวน " + review + " รายการ"}
          </p>
        </div>
        {readOnly ? (
          <span className="rw-badge rw-neutral">ดูได้อย่างเดียว</span>
        ) : (
          <TierEditor courseId={courseId} planned={planned} />
        )}
      </section>
      {(planned > 100 || tiers.some((t) => t.basis === "PERCENT_V1")) && (
        <div role="status" className="rw-note rw-warm">
          <TriangleAlert aria-hidden /> พักรับคำขอใหม่
          {planned > 100 && (
            <p>คะแนนเต็มรวมเกิน 100 คะแนน กรุณาตรวจรายการคะแนน</p>
          )}
          {tiers.some((t) => t.basis === "PERCENT_V1") && (
            <p>
              ยืนยันเกณฑ์คะแนนสะสมหรือเก็บระดับร้อยละเดิมก่อน
              คำขอเดิมยังใช้เกณฑ์ตอนยื่น
            </p>
          )}
        </div>
      )}
      {dashboard.awaitingEvidence.length > 0 && (
        <details className="rw-panel rw-log">
          <summary>
            รอตรวจหลักฐานรางวัลเดิม · {dashboard.awaitingEvidence.length} รายการ
          </summary>
          <p>
            เฉพาะนักเรียนในรายการนี้จะยังยื่นคำขอใหม่ไม่ได้
            ต้องตรวจหลักฐานระดับที่เคยมอบก่อนเทียบกับเกณฑ์ใหม่
            ห้ามใช้ค่าร้อยละแทนคะแนนสะสม
          </p>
          <ol>
            {dashboard.awaitingEvidence.map((c) => (
              <li key={c.id}>
                <strong>
                  {c.enrollment.student.firstName}{" "}
                  {c.enrollment.student.lastName}
                </strong>{" "}
                · {c.snapshotTierTitle} · {c.snapshotTierRequiredScore}% (เดิม)
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="rw-grid">
        <section className="rw-panel rw-queue" aria-labelledby="rw-inbox">
          <h3 id="rw-inbox">
            <ListChecks aria-hidden />
            คำขอรับรางวัล
          </h3>
          <RewardQueue
            courseId={courseId}
            claims={pendingClaims}
            readOnly={readOnly}
          />
        </section>
        <section className="rw-panel" aria-labelledby="rw-levels">
          <h3 id="rw-levels">
            <Medal aria-hidden />
            ระดับรางวัล <span className="rw-count">{tiers.length}</span>
          </h3>
          <p className="rw-muted">
            คะแนนเต็มที่ตั้งไว้ {planned}/100 คะแนน รวมฉบับร่าง
          </p>
          {tiers.length === 0 ? (
            <EmptyRewards
              title="ยังไม่มีระดับรางวัล"
              hint={
                readOnly
                  ? "ยังไม่เปิดรับคำขอ"
                  : "กดเพิ่มรางวัล แล้วกำหนดคะแนนสะสม 1–100 คะแนน"
              }
            />
          ) : (
            <ol className="rw-levels">
              {tiers.map((t) => (
                <li key={t.id}>
                  <div className="rw-line">
                    <RewardImage imageId={t.imageId} title={t.title} />
                    <div className="rw-grow">
                      <h4>{t.title}</h4>
                      <strong className="rw-key">
                        {rewardValue(t.requiredScore, t.basis)}
                      </strong>
                    </div>
                  </div>
                  {t.basis === "POINTS_V2" && t.requiredScore > planned && (
                    <p className="rw-note rw-warm">
                      เกณฑ์สูงกว่าคะแนนเต็มที่ตั้งไว้
                    </p>
                  )}
                  {t.description && <p className="rw-muted">{t.description}</p>}
                  <p className="rw-muted">
                    วิธีรับ: {t.fulfillmentInstructions || "ติดต่อครูประจำวิชา"}
                  </p>
                  {!readOnly && (
                    <div className="rw-tools">
                      <TierEditor
                        key={t.version}
                        courseId={courseId}
                        planned={planned}
                        tier={t}
                      />
                      <ArchiveCourseRewardTierButton
                        courseId={courseId}
                        tier={t}
                        affected={
                          pendingClaims.filter((c) => c.tierId === t.id).length
                        }
                      />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      <RewardHistory teacher claims={dashboard.recentClaims} />
    </div>
  );
}
