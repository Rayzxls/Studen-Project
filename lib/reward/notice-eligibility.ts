import { Prisma } from "@prisma/client";
import {
  courseRewardScoreSnapshot,
  rewardEligibility,
} from "./milestone-policy";

export const ACTIVE_REWARD_ITEMS = {
  OR: [
    { assignment: null },
    { assignment: { cancelledAt: null, deletedAt: null } },
  ],
} satisfies Prisma.ScoreItemWhereInput;

// Caller holds the course writer lock. Fetch the class in bulk, never evaluate
// a paged dashboard or a rounded grade. Closed requests need no cursor.
export async function syncRewardEligibility(
  tx: Prisma.TransactionClient,
  courseOfferingId: string,
  resetClaimId?: string
) {
  const open = await tx.courseRewardClaim.findMany({
    where: {
      id: resetClaimId,
      status: { in: ["PENDING", "APPROVED"] },
      enrollment: { courseOfferingId, removedAt: null },
    },
    select: {
      id: true,
      enrollmentId: true,
      eligibilityWatch: true,
      enrollment: {
        select: {
          studentId: true, // dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
          rewardClaims: {
            where: { status: { in: ["PENDING", "APPROVED", "FULFILLED"] } },
            select: {
              tierId: true,
              basis: true,
              status: true,
              snapshotTierRequiredScore: true,
              legacyFloor: { select: { pointsFloor: true } },
            },
          },
        },
      },
    },
  });
  if (!open.length) return;
  const course = await tx.courseOffering.findUniqueOrThrow({
    where: { id: courseOfferingId },
    select: { teacherId: true },
  });
  const tiers = await tx.courseRewardTier.findMany({
    where: { courseOfferingId, archivedAt: null },
    select: { id: true, basis: true, requiredScore: true },
  });
  const items = await tx.scoreItem.findMany({
    where: { courseOfferingId, ...ACTIVE_REWARD_ITEMS },
    select: {
      id: true,
      fullScore: true,
      publishedAt: true,
      entries: {
        where: { enrollmentId: { in: open.map((c) => c.enrollmentId) } },
        select: { enrollmentId: true, scoreItemId: true, value: true },
      },
    },
  });
  const byStudent = new Map<string, { scoreItemId: string; value: number }[]>();
  for (const item of items)
    for (const entry of item.entries) {
      const list = byStudent.get(entry.enrollmentId) ?? [];
      list.push(entry);
      byStudent.set(entry.enrollmentId, list);
    }
  const planned = items.reduce((sum, i) => sum + i.fullScore, 0);
  const watches: Prisma.CourseRewardWatchCreateManyInput[] = [];
  const notices: Prisma.CourseRewardNoticeCreateManyInput[] = [];
  for (const claim of open) {
    const score = courseRewardScoreSnapshot(
      items,
      byStudent.get(claim.enrollmentId) ?? []
    );
    const decision = rewardEligibility({
      score,
      planned,
      tiers,
      claims: claim.enrollment.rewardClaims,
    });
    const qualified = decision.pendingQualified === true;
    const alternativeId = decision.replacementTierId;
    const prev = claim.eligibilityWatch;
    if (
      prev &&
      prev.qualified === qualified &&
      prev.alternativeId === alternativeId
    )
      continue;
    // A newly submitted request always starts qualified for the best tier.
    const changed =
      !resetClaimId &&
      ((prev?.qualified ?? true) !== qualified ||
        (prev?.alternativeId ?? null) !== alternativeId);
    const generation = (prev?.generation ?? 0) + (changed ? 1 : 0);
    const claimId = claim.id;
    watches.push({ claimId, qualified, alternativeId, generation });
    if (!changed) continue;
    const eventKey = "eligibility:" + generation;
    notices.push({
      claimId,
      eventKey,
      recipientId: claim.enrollment.studentId, // dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
      kind: "ELIGIBILITY",
    });
    if (!qualified && (prev?.qualified ?? true))
      notices.push({
        claimId,
        eventKey,
        recipientId: course.teacherId,
        kind: "REVIEW",
      });
  }
  if (watches.length) {
    await tx.$executeRaw`
    INSERT INTO "CourseRewardWatch" ("claimId",qualified,"alternativeId",generation)
    SELECT * FROM jsonb_to_recordset(${JSON.stringify(watches)}::jsonb)
    AS v("claimId" text,qualified boolean,"alternativeId" text,generation integer)
    ON CONFLICT ("claimId") DO UPDATE SET qualified=excluded.qualified,
       "alternativeId"=excluded."alternativeId",generation=excluded.generation`;
  }
  if (notices.length) await tx.courseRewardNotice.createMany({ data: notices });
}
