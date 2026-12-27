import {
  ACTIVE_REWARD_ITEMS as ACTIVE_ITEMS,
  syncRewardEligibility,
} from "./notice-eligibility";
import { Prisma, type CourseRewardClaimStatus } from "@prisma/client";

import { lockScoreBudget } from "@/lib/scoring/course-budget";
import { commandId, replay, recordRewardEvent } from "./claim-events";
import { decideRewardTransition, type RewardDecision } from "./claim-policy";
import { audit } from "@/lib/audit/log";
import { db } from "@/lib/db/client";
import { checkTierImage } from "./images";
import { isRewardDraftId } from "./image-policy";
import { Conflict, Forbidden, NotFound, ValidationError } from "@/lib/errors";
import {
  courseRewardMilestoneMutationsEnabled,
  courseRewardMilestonesEnabled,
  type RewardFeatureFlagEnv,
} from "@/lib/reward/feature-flags";
import {
  courseRewardScoreSnapshot,
  POINTS,
  LEGACY,
  rewardEligibility,
  normalizeCourseRewardTierInput,
  scoreSnapshotMeetsThreshold,
  type CourseRewardScoreSnapshot,
} from "@/lib/reward/milestone-policy";

const TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 20_000,
  isolationLevel: "ReadCommitted" as const,
};

export type CourseRewardMilestoneContext = {
  actorUserId: string;
  env?: RewardFeatureFlagEnv;
};

export type CourseRewardTierView = {
  basis: string;
  imageId: string | null;
  id: string;
  title: string;
  description: string | null;
  fulfillmentInstructions: string | null;
  requiredScore: number;
  version: number;
  archivedAt: Date | null;
};

export type CourseRewardClaimView = {
  rowVersion: number;
  replacesClaimId: string | null;
  events: {
    rowVersion: number;
    fromStatus: string | null;
    action: string;
    earned: number;
    possible: number;
    reason: string | null;
    createdAt: Date;
  }[];
  basis: string;
  snapshotImageId: string | null;
  id: string;
  tierId: string;
  enrollmentId: string;
  attempt: number;
  status: CourseRewardClaimStatus;
  snapshotTierTitle: string;
  snapshotTierDescription: string | null;
  snapshotTierFulfillmentInstructions: string | null;
  snapshotTierRequiredScore: number;
  snapshotTierVersion: number;
  snapshotScorePercent: number;
  snapshotEarnedScore: number;
  snapshotPublishedFullScore: number;
  requestedAt: Date | null;
  resolvedAt: Date | null;
  resolutionReason: string | null;
  supersededByClaimId: string | null;
};

export type TeacherCourseRewardMilestoneDashboard = {
  planned: number;
  courseOfferingId: string;
  tiers: CourseRewardTierView[];
  pendingClaims: (TeacherCourseRewardClaimItem & {
    currentScore: CourseRewardScoreSnapshot | null;
    qualified: boolean;
  })[];
  recentClaims: TeacherCourseRewardClaimItem[];
  awaitingEvidence: {
    id: string;
    snapshotTierTitle: string;
    snapshotTierRequiredScore: number;
    enrollment: { student: { firstName: string; lastName: string } };
  }[];
};

export type TeacherCourseRewardClaimItem = Omit<
  CourseRewardClaimView,
  "events"
> & {
  events: (CourseRewardClaimView["events"][number] & {
    internalNote: string | null;
  })[];
  student: {
    userId: string;
    firstName: string;
    lastName: string;
    profileImageId: string | null;
  };
};

export type StudentCourseRewardTierItem = CourseRewardTierView & {
  latestClaim: CourseRewardClaimView | null;
};

export type StudentCourseRewardMilestoneDashboard = ReturnType<
  typeof rewardEligibility
> & {
  courseOfferingId: string;
  enrollmentId: string;
  score: CourseRewardScoreSnapshot | null;
  tiers: StudentCourseRewardTierItem[];
  claims: CourseRewardClaimView[];
  pendingClaimId: string | null;
};

type ClaimProjection = CourseRewardClaimView;

function policyValidation(error: unknown): never {
  const code = error instanceof Error ? error.message : "reward_invalid";
  throw new ValidationError({ reward: code }, code);
}

function claimView(claim: ClaimProjection): CourseRewardClaimView {
  return { ...claim };
}

const CLAIM_SELECT = {
  rowVersion: true,
  replacesClaimId: true,
  events: {
    select: {
      rowVersion: true,
      fromStatus: true,
      action: true,
      earned: true,
      possible: true,
      reason: true,
      createdAt: true,
    },
    orderBy: { rowVersion: "asc" },
  },
  basis: true,
  snapshotImageId: true,
  id: true,
  tierId: true,
  enrollmentId: true,
  attempt: true,
  status: true,
  snapshotTierTitle: true,
  snapshotTierDescription: true,
  snapshotTierFulfillmentInstructions: true,
  snapshotTierRequiredScore: true,
  snapshotTierVersion: true,
  snapshotScorePercent: true,
  snapshotEarnedScore: true,
  snapshotPublishedFullScore: true,
  requestedAt: true,
  resolvedAt: true,
  resolutionReason: true,
  supersededByClaimId: true,
} satisfies Prisma.CourseRewardClaimSelect;

function tierSnapshotData(
  tier: CourseRewardTierView,
  snapshot: CourseRewardScoreSnapshot
) {
  return {
    basis: POINTS,
    snapshotTierTitle: tier.title,
    snapshotImageId: tier.imageId,
    snapshotTierDescription: tier.description,
    snapshotTierFulfillmentInstructions: tier.fulfillmentInstructions,
    snapshotTierRequiredScore: tier.requiredScore,
    snapshotTierVersion: tier.version,
    snapshotScorePercent: snapshot.percent,
    snapshotEarnedScore: snapshot.earnedScore,
    snapshotPublishedFullScore: snapshot.publishedFullScore,
  };
}

export async function createCourseRewardTier(input: {
  imageId?: string | null;
  draftId?: string;
  courseOfferingId: string;
  title: string;
  description?: string | null;
  fulfillmentInstructions?: string | null;
  requiredScore: number;
  now?: Date;
  ctx: CourseRewardMilestoneContext;
}): Promise<CourseRewardTierView> {
  if (!courseRewardMilestoneMutationsEnabled(input.ctx.env)) {
    throw new Forbidden("course_reward_milestone_mutations_disabled");
  }

  let normalized: ReturnType<typeof normalizeCourseRewardTierInput>;
  try {
    normalized = normalizeCourseRewardTierInput(input);
  } catch (error) {
    policyValidation(error);
  }
  const now = input.now ?? new Date();

  try {
    return await db.$transaction(async (tx) => {
      await lockScoreBudget(tx, input.courseOfferingId);
      const course = await tx.courseOffering.findUnique({
        where: { id: input.courseOfferingId },
        select: { id: true, name: true, teacherId: true, archivedAt: true },
      });
      if (!course) throw new NotFound("course_reward_course_not_found");
      if (course.teacherId !== input.ctx.actorUserId) {
        throw new Forbidden("course_reward_not_course_owner");
      }
      if (course.archivedAt !== null) {
        throw new Forbidden("course_reward_course_archived");
      }

      const imageId = input.imageId ?? null;
      if (imageId !== null) {
        if (!input.draftId || !isRewardDraftId(input.draftId, course.id))
          throw new Forbidden("course_reward_not_course_owner");
        await checkTierImage(tx, imageId, input.draftId, input.ctx.actorUserId);
      }
      const tier = await tx.courseRewardTier.create({
        data: {
          id: imageId ? input.draftId : undefined,
          imageId,
          courseOfferingId: course.id,
          ...normalized,
          basis: POINTS,
          createdAt: now,
          revisions: {
            create: {
              version: 1,
              imageId,
              ...normalized,
              basis: POINTS,
              archivedAt: null,
              actorUserId: input.ctx.actorUserId,
              createdAt: now,
            },
          },
        },
        select: {
          id: true,
          title: true,
          description: true,
          fulfillmentInstructions: true,
          basis: true,
          imageId: true,
          requiredScore: true,
          version: true,
          archivedAt: true,
        },
      });

      await audit(
        {
          actorId: input.ctx.actorUserId,
          actorRole: "TEACHER",
          action: "COURSE_REWARD_TIER_CREATED",
          targetType: "CourseRewardTier",
          targetId: tier.id,
          targetLabel: `${tier.title} (${course.name})`,
          after: {
            courseOfferingId: course.id,
            imageId,
            requiredScore: tier.requiredScore,
            version: tier.version,
          },
        },
        tx
      );
      await syncRewardEligibility(tx, input.courseOfferingId);
      return tier;
    }, TX_OPTIONS);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new Conflict("course_reward_threshold_exists");
    }
    throw error;
  }
}

type EnrollmentClaimScope = {
  enrollmentId: string;
  studentUserId: string;
  removedAt: Date | null;
  course: {
    id: string;
    name: string;
    teacherId: string;
    archivedAt: Date | null;
  };
  scoreItems: {
    id: string;
    fullScore: number;
    publishedAt: Date | null;
    entries: { scoreItemId: string; value: number }[];
  }[];
};

async function loadEnrollmentClaimScope(
  tx: Prisma.TransactionClient,
  enrollmentId: string
): Promise<EnrollmentClaimScope> {
  const enrollment = await tx.enrollment.findUnique({
    where: { id: enrollmentId },
    select: {
      id: true,
      studentId: true, // dependency-gate-allow(student-id-symbol-review): internal Enrollment foreign key to User.id
      removedAt: true,
      course: {
        select: {
          id: true,
          name: true,
          teacherId: true,
          archivedAt: true,
          scoreItems: {
            where: ACTIVE_ITEMS,
            select: {
              id: true,
              fullScore: true,
              publishedAt: true,
              entries: {
                where: { enrollmentId },
                select: { scoreItemId: true, value: true },
              },
            },
          },
        },
      },
    },
  });
  if (!enrollment) throw new NotFound("course_reward_enrollment_not_found");
  return {
    enrollmentId: enrollment.id,
    studentUserId: enrollment.studentId, // dependency-gate-allow(student-id-symbol-review): map the internal Enrollment FK to an explicit User.id name
    removedAt: enrollment.removedAt,
    course: {
      id: enrollment.course.id,
      name: enrollment.course.name,
      teacherId: enrollment.course.teacherId,
      archivedAt: enrollment.course.archivedAt,
    },
    scoreItems: enrollment.course.scoreItems,
  };
}

function scoreSnapshotFromScope(
  scope: EnrollmentClaimScope
): CourseRewardScoreSnapshot | null {
  return courseRewardScoreSnapshot(
    scope.scoreItems,
    scope.scoreItems.flatMap((item) => item.entries)
  );
}

async function eligibilityFor(
  tx: Prisma.TransactionClient,
  scope: EnrollmentClaimScope
) {
  const { enrollmentId, course } = scope;
  const tiers = await tx.courseRewardTier.findMany({
    where: { courseOfferingId: course.id, archivedAt: null },
    orderBy: [{ requiredScore: "asc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      description: true,
      fulfillmentInstructions: true,
      imageId: true,
      basis: true,
      requiredScore: true,
      version: true,
      archivedAt: true,
      claims: {
        where: { enrollmentId },
        orderBy: { attempt: "desc" },
        take: 1,
        select: CLAIM_SELECT,
      },
    },
  });
  const history = await tx.courseRewardClaim.findMany({
    where: {
      enrollmentId,
      status: { in: ["PENDING", "APPROVED", "FULFILLED"] },
    },
    select: {
      id: true,
      tierId: true,
      status: true,
      basis: true,
      snapshotTierRequiredScore: true,
      legacyFloor: { select: { pointsFloor: true } },
    },
  });
  const score = scoreSnapshotFromScope(scope);
  const planned = scope.scoreItems.reduce(
    (total, item) => total + item.fullScore,
    0
  );
  const decision = rewardEligibility({
    score,
    tiers,
    claims: history,
    planned,
  });
  return {
    score,
    tiers,
    decision,
    pending: history.find(
      (c) => c.status === "PENDING" || c.status === "APPROVED"
    ),
  };
}

// Same row lock as the score writers. Read committed gives the next statement
// a fresh snapshot after waiting for an in-flight score update.
async function lockEnrollment(tx: Prisma.TransactionClient, id: string) {
  const row = await tx.enrollment.findUnique({
    where: { id },
    select: { courseOfferingId: true },
  });
  if (!row) throw new NotFound("course_reward_enrollment_not_found");
  await lockScoreBudget(tx, row.courseOfferingId);
  // After the course lock, wait for in-flight membership edits, then hold
  // membership stable through the final score check and event write.
  const [member] = await tx.$queryRaw<{ id: string }[]>`
    SELECT e.id FROM "Enrollment" e
    JOIN "Student" s ON s."userId"=e."studentId" -- dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
    JOIN "User" u ON u.id=s."userId"
    WHERE e.id=${id} AND e."courseOfferingId"=${row.courseOfferingId} AND e."removedAt" IS NULL
      AND NOT s.anonymized AND u."isActive" AND u."accountStatus"='ACTIVE'
    FOR SHARE OF e,s,u`;
  if (!member) throw new Forbidden("course_reward_enrollment_removed");
}

async function lockTier(tx: Prisma.TransactionClient, id: string) {
  const row = await tx.courseRewardTier.findUnique({
    where: { id },
    select: { courseOfferingId: true },
  });
  if (!row) throw new NotFound("course_reward_tier_not_found");
  await lockScoreBudget(tx, row.courseOfferingId);
}

type RequestInput = {
  expectedTierId?: string;
  expectedVersion?: number;
  expectedCourseId?: string;
  enrollmentId: string;
  now?: Date;
  ctx: CourseRewardMilestoneContext;
  commandId?: string;
};
async function readClaim(tx: Prisma.TransactionClient, id: string) {
  return claimView(
    await tx.courseRewardClaim.findUniqueOrThrow({
      where: { id },
      select: CLAIM_SELECT,
    })
  );
}
export async function claimHighestEligibleCourseReward(
  input: RequestInput
): Promise<CourseRewardClaimView> {
  if (!courseRewardMilestoneMutationsEnabled(input.ctx.env))
    throw new Forbidden("course_reward_milestone_mutations_disabled");
  const actorId = input.ctx.actorUserId;
  const id = commandId(input.commandId);
  const key = JSON.stringify([
    "REQUEST",
    input.enrollmentId,
    input.expectedTierId,
    input.expectedVersion,
  ]);
  return db.$transaction(async (tx) => {
    await lockEnrollment(tx, input.enrollmentId);
    const scope = await loadEnrollmentClaimScope(tx, input.enrollmentId);
    if (
      scope.studentUserId !== actorId ||
      (input.expectedCourseId !== undefined &&
        scope.course.id !== input.expectedCourseId)
    )
      throw new Forbidden("course_reward_claim_not_student");
    if (scope.removedAt)
      throw new Forbidden("course_reward_enrollment_removed");
    const previous = await replay(tx, id, actorId, key);
    if (previous) return readClaim(tx, previous);
    const { score, tiers, decision, pending } = await eligibilityFor(tx, scope);
    if (pending) {
      const existing = await readClaim(tx, pending.id);
      if (
        input.expectedTierId !== undefined &&
        (input.expectedTierId !== existing.tierId ||
          existing.snapshotTierVersion !== input.expectedVersion)
      )
        throw new Conflict("course_reward_claim_changed");
      return existing;
    }
    if (decision.blocked)
      throw new Conflict("course_reward_" + decision.blocked);
    const tier = tiers.find((t) => t.id === decision.claimableTierId);
    if (
      (input.expectedTierId !== undefined &&
        tier?.id !== input.expectedTierId) ||
      (input.expectedVersion !== undefined &&
        tier?.version !== input.expectedVersion)
    )
      throw new Conflict("course_reward_tier_changed");
    if (!tier || !score) throw new Conflict("course_reward_no_eligible_tier");
    return insertRequest(
      tx,
      scope,
      tier,
      score,
      id,
      key,
      input.now ?? new Date()
    );
  }, TX_OPTIONS);
}

async function insertRequest(
  tx: Prisma.TransactionClient,
  scope: EnrollmentClaimScope,
  tier: Awaited<ReturnType<typeof eligibilityFor>>["tiers"][number],
  score: CourseRewardScoreSnapshot,
  id: string,
  key: string,
  now: Date,
  replacesClaimId?: string
) {
  const claim = await tx.courseRewardClaim.create({
    data: {
      rowVersion: 1,
      tierId: tier.id,
      enrollmentId: scope.enrollmentId,
      attempt: (tier.claims[0]?.attempt ?? 0) + 1,
      status: "PENDING",
      replacesClaimId,
      ...tierSnapshotData(tier, score),
      requestedAt: now,
      createdAt: now,
    },
    select: CLAIM_SELECT,
  });
  await recordRewardEvent(tx, {
    commandId: id,
    requestKey: key,
    actorId: scope.studentUserId,
    claim,
    score,
    eligible: true,
    fromStatus: null,
    action: replacesClaimId ? "REPLACED" : "REQUESTED",
    recipientId: scope.course.teacherId,
    courseOfferingId: scope.course.id,
  });
  return readClaim(tx, claim.id);
}

type DecisionInput = {
  claimId: string;
  outcome: RewardDecision;
  expectedVersion: number;
  expectedCourseId?: string;
  commandId?: string;
  reason?: string | null;
  internalNote?: string | null;
  expectedTierId?: string;
  expectedTierVersion?: number;
  now?: Date;
  ctx: CourseRewardMilestoneContext;
};

export async function resolveCourseRewardClaim(
  input: DecisionInput
): Promise<CourseRewardClaimView> {
  if (!courseRewardMilestoneMutationsEnabled(input.ctx.env))
    throw new Forbidden("course_reward_milestone_mutations_disabled");
  const { outcome, claimId, expectedVersion } = input;
  const actorId = input.ctx.actorUserId;
  const student = outcome === "CANCELLED" || outcome === "REPLACED";
  const id = commandId(input.commandId);
  const note = input.internalNote?.trim() || null;
  if (note && (student || note.length > 500))
    throw new ValidationError({ reward: "invalid_internal_note" });
  const key = JSON.stringify([
    outcome,
    claimId,
    expectedVersion,
    input.expectedTierId,
    input.expectedTierVersion,
    input.reason?.trim() || null,
    note,
  ]);
  return db.$transaction(async (tx) => {
    const row = await tx.courseRewardClaim.findUnique({
      where: { id: claimId },
      select: { enrollmentId: true },
    });
    if (!row) throw new NotFound("course_reward_claim_not_found");
    await lockEnrollment(tx, row.enrollmentId);
    const scope = await loadEnrollmentClaimScope(tx, row.enrollmentId);
    if (scope.removedAt)
      throw new Forbidden("course_reward_enrollment_removed");
    const courseOfferingId = scope.course.id;
    if (
      input.expectedCourseId !== undefined &&
      input.expectedCourseId !== courseOfferingId
    )
      throw new Forbidden("course_reward_tiers_forbidden");
    if (
      student
        ? scope.studentUserId !== actorId
        : scope.course.teacherId !== actorId
    )
      throw new Forbidden(
        student
          ? "course_reward_claim_not_student"
          : "course_reward_not_course_owner"
      );
    const previous = await replay(tx, id, actorId, key);
    if (previous) return readClaim(tx, previous);
    const current = await tx.courseRewardClaim.findFirst({
      where: {
        id: claimId,
        tier: { courseOfferingId },
        enrollmentId: scope.enrollmentId,
      },
      select: CLAIM_SELECT,
    });
    if (!current || current.rowVersion !== expectedVersion)
      throw new Conflict("course_reward_claim_changed");
    const score = scoreSnapshotFromScope(scope);
    const eligible =
      !!score &&
      scoreSnapshotMeetsThreshold(
        score,
        current.snapshotTierRequiredScore,
        current.basis
      );
    let decision;
    try {
      decision = decideRewardTransition(
        current.status,
        outcome,
        eligible,
        input.reason
      );
    } catch (error) {
      if (error instanceof Conflict) throw error;
      policyValidation(error);
    }
    const { status, reason } = decision;
    const now = input.now ?? new Date();
    const closed = status !== "APPROVED" && status !== "PENDING";

    const replacing = outcome === "REPLACED";
    const alternative = replacing ? await eligibilityFor(tx, scope) : null;
    const tier = alternative?.tiers.find(
      (t) => t.id === alternative.decision.replacementTierId
    );
    if (
      replacing &&
      (!tier ||
        tier.id !== input.expectedTierId ||
        tier.version !== input.expectedTierVersion ||
        !score)
    )
      throw new Conflict("course_reward_tier_changed");
    const updated = await tx.courseRewardClaim.updateMany({
      where: {
        id: claimId,
        status: current.status,
        rowVersion: expectedVersion,
      },
      data: {
        status,
        rowVersion: { increment: 1 },
        resolvedAt: closed ? now : null,
        resolvedByUserId: closed ? actorId : null,
        resolutionReason: closed ? reason : null,
      },
    });
    if (updated.count !== 1) throw new Conflict("course_reward_claim_changed");
    const claim = await readClaim(tx, claimId);
    await recordRewardEvent(tx, {
      commandId: replacing ? id + ":close" : id,
      requestKey: key,
      action: outcome === "WITHDRAW" ? "WITHDRAWN" : outcome,
      actorId,
      recipientId: replacing
        ? null
        : student
          ? scope.course.teacherId
          : scope.studentUserId,
      claim,
      fromStatus: current.status,
      score,
      eligible,
      reason,
      internalNote: note,
      courseOfferingId,
    });
    // An approval or withdrawal is itself the notice. Rebase choices so
    // the next score update cannot repeat this change as eligibility.
    if (!closed) await syncRewardEligibility(tx, courseOfferingId, claimId);
    if (replacing && tier && score)
      return insertRequest(tx, scope, tier, score, id, key, now, claimId);
    return readClaim(tx, claimId);
  }, TX_OPTIONS);
}

export async function listCourseRewardTiers(input: {
  courseOfferingId: string;
  includeArchived?: boolean;
  ctx: CourseRewardMilestoneContext;
}): Promise<CourseRewardTierView[]> {
  if (!courseRewardMilestonesEnabled(input.ctx.env)) {
    throw new NotFound("course_reward_milestones_not_found");
  }
  const course = await db.courseOffering.findUnique({
    where: { id: input.courseOfferingId },
    select: {
      teacherId: true,
      enrollments: {
        where: {
          removedAt: null,
          studentId: input.ctx.actorUserId, // dependency-gate-allow(student-id-symbol-review): internal Enrollment foreign key to User.id
        },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (!course) throw new NotFound("course_reward_course_not_found");
  const isTeacher = course.teacherId === input.ctx.actorUserId;
  if (!isTeacher && course.enrollments.length === 0) {
    throw new Forbidden("course_reward_tiers_forbidden");
  }

  return db.courseRewardTier.findMany({
    where: {
      courseOfferingId: input.courseOfferingId,
      ...(!isTeacher || !input.includeArchived ? { archivedAt: null } : {}),
    },
    orderBy: [{ requiredScore: "asc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      description: true,
      fulfillmentInstructions: true,
      basis: true,
      imageId: true,
      requiredScore: true,
      version: true,
      archivedAt: true,
    },
  });
}

export async function updateCourseRewardTier(input: {
  expectedCourseId?: string;
  confirmPointConversion?: boolean;
  imageId?: string | null;
  expectedVersion?: number;
  tierId: string;
  title: string;
  description?: string | null;
  fulfillmentInstructions?: string | null;
  requiredScore: number;
  now?: Date;
  ctx: CourseRewardMilestoneContext;
}): Promise<CourseRewardTierView> {
  if (!courseRewardMilestoneMutationsEnabled(input.ctx.env)) {
    throw new Forbidden("course_reward_milestone_mutations_disabled");
  }

  let normalized: ReturnType<typeof normalizeCourseRewardTierInput>;
  try {
    normalized = normalizeCourseRewardTierInput(input);
  } catch (error) {
    policyValidation(error);
  }
  const now = input.now ?? new Date();

  try {
    return await db.$transaction(async (tx) => {
      await lockTier(tx, input.tierId);
      const current = await tx.courseRewardTier.findUnique({
        where: { id: input.tierId },
        select: {
          id: true,
          basis: true,
          imageId: true,
          version: true,
          archivedAt: true,
          course: {
            select: { id: true, name: true, teacherId: true, archivedAt: true },
          },
        },
      });
      if (!current) throw new NotFound("course_reward_tier_not_found");
      if (
        input.expectedCourseId !== undefined &&
        input.expectedCourseId !== current.course.id
      ) {
        throw new NotFound("course_reward_tier_not_found");
      }
      if (current.course.teacherId !== input.ctx.actorUserId) {
        throw new Forbidden("course_reward_not_course_owner");
      }
      if (current.course.archivedAt !== null || current.archivedAt !== null) {
        throw new Forbidden("course_reward_tier_archived");
      }

      if (
        input.expectedVersion !== undefined &&
        input.expectedVersion !== current.version
      )
        throw new Conflict("course_reward_tier_changed");
      const imageId =
        input.imageId === undefined ? current.imageId : input.imageId;
      if (current.basis === LEGACY && !input.confirmPointConversion)
        throw new Conflict("course_reward_legacy_tiers");
      if (imageId !== null && imageId !== current.imageId)
        await checkTierImage(tx, imageId, current.id, input.ctx.actorUserId);
      const nextVersion = current.version + 1;
      const updated = await tx.courseRewardTier.updateMany({
        where: { id: current.id, version: current.version, archivedAt: null },
        data: { ...normalized, basis: POINTS, imageId, version: nextVersion },
      });
      if (updated.count !== 1) {
        throw new Conflict("course_reward_tier_changed");
      }
      await tx.courseRewardTierRevision.create({
        data: {
          tierId: current.id,
          version: nextVersion,
          imageId,
          ...normalized,
          basis: POINTS,
          archivedAt: null,
          actorUserId: input.ctx.actorUserId,
          createdAt: now,
        },
      });
      const tier = await tx.courseRewardTier.findUniqueOrThrow({
        where: { id: current.id },
        select: {
          id: true,
          title: true,
          description: true,
          fulfillmentInstructions: true,
          basis: true,
          imageId: true,
          requiredScore: true,
          version: true,
          archivedAt: true,
        },
      });
      await audit(
        {
          actorId: input.ctx.actorUserId,
          actorRole: "TEACHER",
          action: "COURSE_REWARD_TIER_UPDATED",
          targetType: "CourseRewardTier",
          targetId: tier.id,
          targetLabel: `${tier.title} (${current.course.name})`,
          before: { imageId: current.imageId, basis: current.basis },
          after: {
            imageId,
            courseOfferingId: current.course.id,
            requiredScore: tier.requiredScore,
            version: tier.version,
          },
        },
        tx
      );
      await syncRewardEligibility(tx, current.course.id);
      return tier;
    }, TX_OPTIONS);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new Conflict("course_reward_threshold_exists");
    }
    throw error;
  }
}

export async function archiveCourseRewardTier(input: {
  expectedVersion?: number;
  expectedCourseId?: string;
  expectedOpen?: number;
  tierId: string;
  now?: Date;
  ctx: CourseRewardMilestoneContext;
}): Promise<CourseRewardTierView> {
  if (!courseRewardMilestoneMutationsEnabled(input.ctx.env)) {
    throw new Forbidden("course_reward_milestone_mutations_disabled");
  }
  const now = input.now ?? new Date();

  return db.$transaction(async (tx) => {
    await lockTier(tx, input.tierId);
    const current = await tx.courseRewardTier.findUnique({
      where: { id: input.tierId },
      select: {
        id: true,
        title: true,
        description: true,
        fulfillmentInstructions: true,
        basis: true,
        imageId: true,
        requiredScore: true,
        version: true,
        archivedAt: true,
        course: {
          select: { id: true, name: true, teacherId: true, archivedAt: true },
        },
      },
    });
    if (!current) throw new NotFound("course_reward_tier_not_found");
    if (current.course.teacherId !== input.ctx.actorUserId) {
      throw new Forbidden("course_reward_not_course_owner");
    }
    if (current.course.archivedAt !== null) {
      throw new Forbidden("course_reward_course_archived");
    }
    if (
      input.expectedCourseId !== undefined &&
      input.expectedCourseId !== current.course.id
    )
      throw new NotFound("course_reward_tier_not_found");
    if (current.archivedAt !== null) return current;
    if (
      (input.expectedVersion !== undefined &&
        input.expectedVersion !== current.version) ||
      (input.expectedOpen !== undefined &&
        input.expectedOpen !==
          (await tx.courseRewardClaim.count({
            where: {
              tierId: current.id,
              status: { in: ["PENDING", "APPROVED"] },
              enrollment: { removedAt: null },
            },
          })))
    )
      throw new Conflict("course_reward_tier_changed");

    const nextVersion = current.version + 1;
    const updated = await tx.courseRewardTier.updateMany({
      where: { id: current.id, version: current.version, archivedAt: null },
      data: { archivedAt: now, version: nextVersion },
    });
    if (updated.count !== 1) {
      throw new Conflict("course_reward_tier_changed");
    }
    await tx.courseRewardTierRevision.create({
      data: {
        tierId: current.id,
        version: nextVersion,
        basis: current.basis,
        title: current.title,
        imageId: current.imageId,
        description: current.description,
        fulfillmentInstructions: current.fulfillmentInstructions,
        requiredScore: current.requiredScore,
        archivedAt: now,
        actorUserId: input.ctx.actorUserId,
        createdAt: now,
      },
    });
    const tier = await tx.courseRewardTier.findUniqueOrThrow({
      where: { id: current.id },
      select: {
        id: true,
        title: true,
        description: true,
        fulfillmentInstructions: true,
        basis: true,
        imageId: true,
        requiredScore: true,
        version: true,
        archivedAt: true,
      },
    });
    await audit(
      {
        actorId: input.ctx.actorUserId,
        actorRole: "TEACHER",
        action: "COURSE_REWARD_TIER_ARCHIVED",
        targetType: "CourseRewardTier",
        targetId: tier.id,
        targetLabel: `${tier.title} (${current.course.name})`,
        after: {
          courseOfferingId: current.course.id,
          requiredScore: tier.requiredScore,
          version: tier.version,
          archivedAt: now.toISOString(),
        },
      },
      tx
    );
    await syncRewardEligibility(tx, current.course.id);
    return tier;
  }, TX_OPTIONS);
}

const CLAIM_WITH_STUDENT_SELECT = {
  ...CLAIM_SELECT,
  events: {
    ...CLAIM_SELECT.events,
    select: { ...CLAIM_SELECT.events.select, internalNote: true },
  },
  enrollment: {
    select: {
      student: {
        select: {
          userId: true,
          firstName: true,
          lastName: true,
          user: { select: { profileImageId: true } },
        },
      },
    },
  },
} satisfies Prisma.CourseRewardClaimSelect;

function teacherClaimItem(
  claim: Prisma.CourseRewardClaimGetPayload<{
    select: typeof CLAIM_WITH_STUDENT_SELECT;
  }>
): TeacherCourseRewardClaimItem {
  const { enrollment, ...view } = claim;
  return {
    ...view,
    student: {
      userId: enrollment.student.userId,
      firstName: enrollment.student.firstName,
      lastName: enrollment.student.lastName,
      profileImageId: enrollment.student.user.profileImageId,
    },
  };
}

export async function getTeacherCourseRewardMilestoneDashboard(input: {
  courseOfferingId: string;
  ctx: CourseRewardMilestoneContext;
}): Promise<TeacherCourseRewardMilestoneDashboard> {
  if (!courseRewardMilestonesEnabled(input.ctx.env)) {
    throw new NotFound("course_reward_milestones_not_found");
  }
  const course = await db.courseOffering.findUnique({
    where: { id: input.courseOfferingId },
    select: { id: true, teacherId: true },
  });
  if (!course) throw new NotFound("course_reward_course_not_found");
  if (course.teacherId !== input.ctx.actorUserId) {
    throw new Forbidden("course_reward_not_course_owner");
  }

  const [tiers, pendingClaims, recentClaims, awaitingEvidence] =
    await Promise.all([
      db.courseRewardTier.findMany({
        where: { courseOfferingId: course.id, archivedAt: null },
        orderBy: [{ requiredScore: "asc" }, { id: "asc" }],
        select: {
          id: true,
          title: true,
          description: true,
          fulfillmentInstructions: true,
          basis: true,
          imageId: true,
          requiredScore: true,
          version: true,
          archivedAt: true,
        },
      }),
      db.courseRewardClaim.findMany({
        where: {
          status: { in: ["PENDING", "APPROVED"] },
          tier: { courseOfferingId: course.id },
          enrollment: { removedAt: null },
        },
        orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
        select: CLAIM_WITH_STUDENT_SELECT,
      }),
      db.courseRewardClaim.findMany({
        where: {
          status: { in: ["FULFILLED", "REJECTED", "CANCELLED", "REPLACED"] },
          tier: { courseOfferingId: course.id },
        },
        orderBy: [{ resolvedAt: "desc" }, { id: "desc" }],
        take: 20,
        select: CLAIM_WITH_STUDENT_SELECT,
      }),
      // These may be much older than the recent history window. Never infer
      // points from a percentage, or expose another learner's hold to students.
      db.courseRewardClaim.findMany({
        where: {
          status: "FULFILLED",
          basis: LEGACY,
          legacyFloor: null,
          tier: { courseOfferingId: course.id },
          enrollment: { removedAt: null },
        },
        orderBy: [{ resolvedAt: "desc" }, { id: "asc" }],
        select: {
          id: true,
          snapshotTierTitle: true,
          snapshotTierRequiredScore: true,
          enrollment: {
            select: {
              student: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
    ]);

  const items = await db.scoreItem.findMany({
    where: { courseOfferingId: course.id, ...ACTIVE_ITEMS },
    select: {
      id: true,
      fullScore: true,
      publishedAt: true,
      entries: {
        where: {
          enrollmentId: { in: pendingClaims.map((c) => c.enrollmentId) },
        },
        select: { scoreItemId: true, value: true, enrollmentId: true },
      },
    },
  });
  const byStudent = new Map<string, { scoreItemId: string; value: number }[]>();
  for (const item of items)
    for (const entry of item.entries) {
      const rows = byStudent.get(entry.enrollmentId) ?? [];
      rows.push(entry);
      byStudent.set(entry.enrollmentId, rows);
    }
  return {
    courseOfferingId: course.id,
    planned: items.reduce((sum, item) => sum + item.fullScore, 0),
    tiers,
    pendingClaims: pendingClaims.map((claim) => {
      const currentScore = courseRewardScoreSnapshot(
        items,
        byStudent.get(claim.enrollmentId) ?? []
      );
      return {
        ...teacherClaimItem(claim),
        currentScore,
        qualified:
          !!currentScore &&
          scoreSnapshotMeetsThreshold(
            currentScore,
            claim.snapshotTierRequiredScore,
            claim.basis
          ),
      };
    }),
    recentClaims: recentClaims.map(teacherClaimItem),
    awaitingEvidence,
  };
}

export async function getStudentCourseRewardMilestoneDashboard(input: {
  courseOfferingId: string;
  ctx: CourseRewardMilestoneContext;
}): Promise<StudentCourseRewardMilestoneDashboard> {
  if (!courseRewardMilestonesEnabled(input.ctx.env)) {
    throw new NotFound("course_reward_milestones_not_found");
  }
  return db.$transaction(
    async (tx) => {
      const enrollment = await tx.enrollment.findUnique({
        where: {
          studentId_courseOfferingId: {
            studentId: input.ctx.actorUserId, // dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
            courseOfferingId: input.courseOfferingId,
          },
        },
        select: { id: true },
      });
      if (!enrollment) throw new Forbidden("course_reward_tiers_forbidden");
      const scope = await loadEnrollmentClaimScope(tx, enrollment.id);
      if (scope.removedAt || scope.course.archivedAt)
        throw new Forbidden("course_reward_enrollment_removed");
      const { tiers, score, decision, pending } = await eligibilityFor(
        tx,
        scope
      );
      const claims = await tx.courseRewardClaim.findMany({
        where: { enrollmentId: enrollment.id },
        select: CLAIM_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
      });
      if (pending && !claims.some((c) => c.id === pending.id)) {
        claims.unshift(
          await tx.courseRewardClaim.findUniqueOrThrow({
            where: { id: pending.id },
            select: CLAIM_SELECT,
          })
        );
      }
      return {
        courseOfferingId: scope.course.id,
        enrollmentId: enrollment.id,
        score,
        ...decision,
        tiers: tiers.map(({ claims: history, ...tier }) => ({
          ...tier,
          latestClaim: history[0] ?? null,
        })),
        claims: claims.map(claimView),
        pendingClaimId: pending?.id ?? null,
      };
    },
    { ...TX_OPTIONS, isolationLevel: "RepeatableRead" }
  );
}
