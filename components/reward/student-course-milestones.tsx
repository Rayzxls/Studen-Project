import {
  CheckCircle2,
  LockKeyhole,
  Medal,
  Target,
  Trophy,
  Sparkles,
  Clock3,
} from "lucide-react";
import {
  ClaimDecisions,
  ClaimCourseRewardButton,
} from "./course-milestone-actions";
import { RewardImage } from "./reward-image";
import {
  ClaimStatus,
  EmptyRewards,
  RewardHistory,
  rewardValue,
} from "./reward-presentation";
import type { StudentCourseRewardMilestoneDashboard as Dashboard } from "@/lib/reward/course-milestones";

export function StudentCourseMilestones({
  dashboard: d,
  readOnly = false,
}: {
  dashboard: Dashboard;
  readOnly?: boolean;
}) {
  const points = d.score?.earnedScore ?? 0;
  const find = (id: string | null) => d.tiers.find((t) => t.id === id);
  const pending = d.claims.find((c) => c.id === d.pendingClaimId);
  const next = find(d.nextTierId);
  const tier = find(d.claimableTierId);
  const alternative = find(d.replacementTierId);
  const reason =
    d.blocked &&
    {
      unpublished: "ยังไม่มีรายการคะแนนที่เผยแพร่",
      legacy_tiers: "รอครูตั้งเกณฑ์คะแนนสะสมแทนเกณฑ์ร้อยละเดิม",
      legacy_review: "รอครูตรวจประวัติรางวัลเดิมของคุณก่อนยื่นคำขอใหม่",
      over_budget: "รอครูตรวจคะแนนเต็มของวิชาที่เกิน 100 คะแนน",
    }[d.blocked];
  return (
    <div className="rw-space">
      <section className="rw-student">
        <div className="rw-score">
          <div className="rw-line">
            <Trophy size={24} aria-hidden />
            <h2>รางวัลของฉัน</h2>
          </div>
          {d.score ? (
            <>
              <p className="rw-number">
                <strong>{points}</strong> คะแนนสะสม
              </p>
              <p>
                จากคะแนนเต็มที่ประกาศแล้ว {d.score.publishedFullScore} คะแนน
              </p>
            </>
          ) : (
            <p>ยังไม่มีคะแนนที่ประกาศ</p>
          )}
          {next && d.missingPoints != null ? (
            <div className="rw-target">
              <div className="rw-line">
                <Target size={18} aria-hidden />
                <strong>
                  อีก {d.missingPoints} คะแนน ถึง {next.title}
                </strong>
              </div>
              <progress
                aria-label={"ความคืบหน้าถึง " + next.title}
                max={next.requiredScore}
                value={points}
              />
            </div>
          ) : (
            d.score && (
              <p className="rw-target">
                ใช้คะแนนที่ได้จริง การรับรางวัลไม่หักคะแนน
              </p>
            )
          )}
        </div>
        <div className="rw-now">
          {readOnly && (
            <span className="rw-badge rw-neutral">ดูได้อย่างเดียว</span>
          )}
          {pending ? (
            <>
              <div className="rw-line">
                <RewardImage
                  title={pending.snapshotTierTitle}
                  imageId={pending.snapshotImageId}
                />
                <div className="rw-grow">
                  <ClaimStatus status={pending.status} />
                  <h3>{pending.snapshotTierTitle}</h3>
                </div>
              </div>
              <p className="rw-muted">
                เกณฑ์ตอนยื่น{" "}
                {rewardValue(pending.snapshotTierRequiredScore, pending.basis)}
              </p>
              {!d.pendingQualified && (
                <p className="rw-note rw-warm">
                  คะแนนยังไม่ถึงเกณฑ์ คำขอเดิมยังอยู่
                  {pending.status === "APPROVED"
                    ? " รอครูทบทวนก่อนรับรางวัล"
                    : ""}
                </p>
              )}
              {pending.status === "APPROVED" ? (
                <p>
                  วิธีรับ:{" "}
                  {pending.snapshotTierFulfillmentInstructions ||
                    "ติดต่อครูประจำวิชา"}
                </p>
              ) : alternative ? (
                <p>
                  ตอนนี้ขอ{" "}
                  <strong>
                    {alternative.title} ({alternative.requiredScore} คะแนน)
                  </strong>{" "}
                  ได้ หากไม่เปลี่ยน ครูจะตรวจคำขอเดิม
                </p>
              ) : (
                <p>รอครูตรวจคำขอได้โดยไม่ต้องยื่นใหม่</p>
              )}
              {!readOnly && pending.status === "PENDING" && (
                <ClaimDecisions
                  key={pending.id + ":" + pending.rowVersion}
                  claim={pending}
                  courseId={d.courseOfferingId}
                  qualified={!!d.pendingQualified}
                  alternative={alternative}
                />
              )}
            </>
          ) : tier ? (
            <>
              <div className="rw-line">
                <RewardImage title={tier.title} imageId={tier.imageId} large />
                <div className="rw-grow">
                  <span className="rw-badge rw-good">
                    <Sparkles size={16} aria-hidden />
                    ถึงเกณฑ์แล้ว
                  </span>
                  <h3>{tier.title}</h3>
                  <p className="rw-muted">
                    ระดับสูงสุดที่ถึง · {tier.requiredScore} คะแนน
                  </p>
                </div>
              </div>
              <p>
                วิธีรับ: {tier.fulfillmentInstructions || "ติดต่อครูประจำวิชา"}
              </p>
              {!readOnly && (
                <ClaimCourseRewardButton
                  key={tier.id + ":" + tier.version}
                  courseId={d.courseOfferingId}
                  enrollmentId={d.enrollmentId}
                  tierId={tier.id}
                  version={tier.version}
                />
              )}
            </>
          ) : next ? (
            <>
              <div className="rw-line">
                <RewardImage title={next.title} imageId={next.imageId} large />
                <div className="rw-grow">
                  <p className="rw-key">เป้าหมายถัดไป</p>
                  <h3>{next.title}</h3>
                </div>
              </div>
              <p>
                สะสมให้ถึง {next.requiredScore} คะแนน
                แล้วส่งคำขอให้ครูตรวจได้ที่นี่
              </p>
            </>
          ) : (
            !reason && (
              <>
                <h3>
                  {d.tiers.length
                    ? "ยังไม่มีระดับใหม่ให้ขอ"
                    : "รอครูเพิ่มรางวัล"}
                </h3>
                <p>เมื่อถึงเกณฑ์ คุณขอได้เฉพาะระดับสูงสุดที่มีสิทธิ์</p>
              </>
            )
          )}
          {reason && (
            <p className="rw-note rw-warm" role="status">
              {reason}
            </p>
          )}
        </div>
      </section>
      <div className="rw-grid">
        <section className="rw-panel" aria-labelledby="rw-road">
          <h3 id="rw-road">
            <Medal aria-hidden />
            เส้นทางรางวัล
          </h3>
          {!d.tiers.length ? (
            <EmptyRewards
              title="ยังไม่มีรางวัลในวิชานี้"
              hint="รางวัลแต่ละระดับจะแสดงที่นี่เมื่อครูเพิ่มเกณฑ์"
            />
          ) : (
            <ol className="rw-road">
              {d.tiers.map((t) => {
                const received = t.latestClaim?.status === "FULFILLED";
                const excluded = d.excludedTierIds.includes(t.id);
                const active = pending?.tierId === t.id;
                const [label, tone, Icon] = received
                  ? (["ได้รับแล้ว", "good", CheckCircle2] as const)
                  : active
                    ? ([
                        pending.status === "APPROVED" ? "รอมอบ" : "รอตรวจ",
                        "warm",
                        Clock3,
                      ] as const)
                    : t.basis === "PERCENT_V1"
                      ? (["รอเกณฑ์ใหม่", "neutral", Clock3] as const)
                      : excluded
                        ? ([
                            "ได้รับระดับสูงกว่าแล้ว",
                            "neutral",
                            CheckCircle2,
                          ] as const)
                        : tier?.id === t.id && !readOnly
                          ? (["ขอได้ตอนนี้", "good", Sparkles] as const)
                          : alternative?.id === t.id && !readOnly
                            ? (["เปลี่ยนมาขอได้", "blue", Sparkles] as const)
                            : reason
                              ? (["พักรับคำขอ", "neutral", Clock3] as const)
                              : points >= t.requiredScore
                                ? ([
                                    "ถึงเกณฑ์แล้ว",
                                    "blue",
                                    CheckCircle2,
                                  ] as const)
                                : ([
                                    "อีก " +
                                      (t.requiredScore - points) +
                                      " คะแนน",
                                    "neutral",
                                    LockKeyhole,
                                  ] as const);
                return (
                  <li
                    key={t.id}
                    className={
                      "rw-line" + (tier?.id === t.id ? " rw-current" : "")
                    }
                  >
                    <RewardImage title={t.title} imageId={t.imageId} />
                    <div className="rw-grow">
                      <strong className="rw-key">
                        {rewardValue(t.requiredScore, t.basis)}
                      </strong>
                      <h4>{t.title}</h4>
                      {t.description && (
                        <p className="rw-muted">{t.description}</p>
                      )}
                      <p className="rw-muted">
                        วิธีรับ:{" "}
                        {t.fulfillmentInstructions || "ติดต่อครูประจำวิชา"}
                      </p>
                    </div>
                    <span className={"rw-badge rw-" + tone}>
                      <Icon size={16} aria-hidden />
                      {label}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        <RewardHistory claims={d.claims} />
      </div>
    </div>
  );
}
