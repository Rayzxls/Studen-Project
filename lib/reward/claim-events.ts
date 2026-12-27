import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { audit } from "@/lib/audit/log";
import { Conflict, ValidationError } from "@/lib/errors";
import type { CourseRewardClaimView } from "./course-milestones";
import type { CourseRewardScoreSnapshot } from "./milestone-policy";

export function commandId(value?: string) {
  if (value === undefined) return randomUUID();
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(value))
    throw new ValidationError({ reward: "invalid_command" });
  return value;
}
export async function replay(
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string,
  key: string
) {
  const event = await tx.courseRewardEvent.findUnique({
    where: { commandId: id },
    select: { claimId: true, actorId: true, requestKey: true },
  });
  if (!event) return null;
  if (event.actorId !== actorId || event.requestKey !== key)
    throw new Conflict("course_reward_claim_changed");
  return event.claimId;
}
const kinds = {
  REQUESTED: "REQUEST",
  CANCELLED: "CANCEL",
  REPLACED: "REPLACE",
  APPROVED: "APPROVE",
  WITHDRAWN: "WITHDRAW",
  REJECTED: "REJECT",
  FULFILLED: "DELIVER",
  EXCEPTION: "DELIVER",
} as const;
export async function recordRewardEvent(
  tx: Prisma.TransactionClient,
  input: {
    commandId: string;
    requestKey: string;
    action: keyof typeof kinds;
    actorId: string;
    recipientId: string | null;
    claim: CourseRewardClaimView;
    fromStatus: string | null;
    score: CourseRewardScoreSnapshot | null;
    eligible: boolean;
    reason?: string | null;
    internalNote?: string | null;
    courseOfferingId: string;
  }
) {
  const {
    commandId,
    requestKey,
    action,
    actorId,
    recipientId,
    claim,
    fromStatus,
    score,
    eligible,
    reason,
    internalNote,
    courseOfferingId,
  } = input;
  const earned = score?.earnedScore ?? 0,
    possible = score?.publishedFullScore ?? 0;
  const data = {
    claimId: claim.id,
    rowVersion: claim.rowVersion,
    fromStatus,
    toStatus: claim.status,
    earned,
    possible,
    eligible,
  };
  await tx.courseRewardEvent.create({
    data: {
      ...data,
      actorId,
      commandId,
      action,
      requestKey,
      reason,
      internalNote,
    },
  });
  await audit(
    {
      actorId,
      actorRole: ["REQUESTED", "CANCELLED", "REPLACED"].includes(action)
        ? "STUDENT"
        : "TEACHER",
      action: `COURSE_REWARD_CLAIM_${action}`,
      targetType: "CourseRewardClaim",
      targetId: claim.id,
      targetLabel: claim.snapshotTierTitle,
      reason: reason ?? undefined,
      after: {
        ...data,
        courseOfferingId,
        tierId: claim.tierId,
        basis: claim.basis,
        requiredScore: claim.snapshotTierRequiredScore,
        replacesClaimId: claim.replacesClaimId,
      },
    },
    tx
  );
  if (recipientId)
    await tx.courseRewardNotice.create({
      data: {
        claimId: claim.id,
        eventKey: commandId,
        recipientId,
        kind: kinds[action],
      },
    });
}
