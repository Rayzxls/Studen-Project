"use client";
import { useState } from "react";
import { Search, TriangleAlert } from "lucide-react";
import { UserAvatar } from "@/components/profile/user-avatar";
import { formatRewardDateTime } from "@/lib/reward/presentation";
import type { TeacherCourseRewardMilestoneDashboard } from "@/lib/reward/course-milestones";
import { ClaimDecisions } from "./course-milestone-actions";
import { ClaimHistory } from "./claim-history";
import { RewardImage } from "./reward-image";
import {
  ClaimStatus,
  EmptyRewards,
  requestScore,
  rewardValue,
} from "./reward-presentation";

type Queue = TeacherCourseRewardMilestoneDashboard["pendingClaims"];
const filters = ["ทั้งหมด", "รอตรวจ", "รอมอบ", "ต้องทบทวน"];
function inFilter(c: Queue[number], filter: number) {
  if (filter === 3) return !c.qualified;
  return filter === 0 || c.status === (filter === 1 ? "PENDING" : "APPROVED");
}
export function RewardQueue({
  claims,
  courseId,
  readOnly,
}: {
  claims: Queue;
  courseId: string;
  readOnly: boolean;
}) {
  const [filter, setFilter] = useState(0);
  const [search, setSearch] = useState("");
  if (!claims.length)
    return (
      <EmptyRewards
        title="ไม่มีคำขอค้าง"
        hint="คำขอใหม่จะแสดงที่นี่เมื่อนักเรียนส่งคำขอ"
      />
    );
  const q = search.trim().toLowerCase();
  const matches = claims.filter((c) =>
    (c.student.firstName + " " + c.student.lastName + " " + c.snapshotTierTitle)
      .toLowerCase()
      .includes(q)
  );
  const visible = matches
    .filter((c) => inFilter(c, filter))
    .sort((a, b) => Number(a.qualified) - Number(b.qualified));
  return (
    <>
      <label className="rw-search">
        <Search size={18} aria-hidden />
        <input
          type="search"
          aria-label="ค้นหานักเรียนหรือรางวัล"
          placeholder="ค้นหาชื่อนักเรียนหรือรางวัล"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div role="group" aria-label="กรองคำขอ" className="rw-filters">
        {filters.map((name, i) => (
          <button
            key={name}
            type="button"
            aria-pressed={filter === i}
            onClick={() => setFilter(i)}
          >
            {name}{" "}
            <span>
              {i
                ? matches.filter((c) => inFilter(c, i)).length
                : matches.length}
            </span>
          </button>
        ))}
      </div>
      <p className="sr-only" role="status">
        พบ {visible.length} คำขอ
      </p>
      {!visible.length && (
        <div className="rw-empty">
          <p>ไม่พบคำขอที่ตรงกัน</p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setFilter(0);
              setSearch("");
            }}
          >
            ดูทั้งหมด
          </button>
        </div>
      )}
      <ul>
        {visible.map((c) => {
          const name = c.student.firstName + " " + c.student.lastName;
          return (
            <li key={c.id} className="rw-request">
              <div className="rw-line">
                <UserAvatar
                  userId={c.student.userId}
                  hasImage={!!c.student.profileImageId}
                  version={c.student.profileImageId}
                  size={42}
                  alt=""
                />
                <div className="rw-grow">
                  <h4>{name}</h4>
                  {c.requestedAt && (
                    <p className="rw-muted">
                      {formatRewardDateTime(c.requestedAt)} น.
                    </p>
                  )}
                </div>
                <ClaimStatus status={c.status} />
              </div>
              <div className="rw-compare">
                <div className="rw-line">
                  <RewardImage
                    imageId={c.snapshotImageId}
                    title={c.snapshotTierTitle}
                  />
                  <div className="rw-grow">
                    <strong>{c.snapshotTierTitle}</strong>
                    <p className="rw-muted">
                      เกณฑ์ {rewardValue(c.snapshotTierRequiredScore, c.basis)}
                    </p>
                  </div>
                </div>
                <dl>
                  <div>
                    <dt>ตอนยื่น</dt>
                    <dd>{requestScore(c)}</dd>
                  </div>
                  <div>
                    <dt>ปัจจุบัน</dt>
                    <dd className={c.qualified ? "rw-key" : "rw-alert"}>
                      {c.currentScore
                        ? rewardValue(
                            c.basis === "PERCENT_V1"
                              ? c.currentScore.percent
                              : c.currentScore.earnedScore,
                            c.basis
                          )
                        : "ยังไม่มีคะแนน"}
                    </dd>
                  </div>
                </dl>
              </div>
              {!c.qualified ? (
                <div className="rw-note rw-warm">
                  <TriangleAlert size={18} aria-hidden />
                  <strong>ต้องทบทวน</strong> · คะแนนยังไม่ถึงเกณฑ์
                  {c.status === "APPROVED"
                    ? " ถอนอนุมัติหรือระบุเหตุผลหากมอบกรณีพิเศษ"
                    : " จึงยังอนุมัติไม่ได้"}
                </div>
              ) : (
                c.status === "APPROVED" && (
                  <p className="rw-muted">
                    วิธีรับ:{" "}
                    {c.snapshotTierFulfillmentInstructions ||
                      "ติดต่อครูประจำวิชา"}
                  </p>
                )
              )}
              <ClaimHistory events={c.events} claim={c} />
              {!readOnly && (
                <ClaimDecisions
                  teacher
                  key={c.rowVersion}
                  courseId={courseId}
                  claim={c}
                  qualified={c.qualified}
                />
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
