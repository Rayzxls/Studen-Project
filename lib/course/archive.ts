import { createHash } from "node:crypto";
import { db } from "@/lib/db/client";
import { courseRewardMilestonesEnabled } from "@/lib/reward/feature-flags";
import { gradesEnabled } from "@/lib/scoring/grade-service";
import { audit } from "@/lib/audit/log";
import { Conflict, Forbidden, NotFound, ValidationError } from "@/lib/errors";

const REASON_MIN = 5;
const REASON_MAX = 500;
const TX_OPTS = { maxWait: 10_000, timeout: 15_000 } as const;

/**
 * Archive a CourseOffering instead of deleting it. This removes the course
 * from active dashboards, blocks future joins, and keeps historical work,
 * scores, attendance, files, and audit rows intact.
 */
export async function archiveCourseOffering(params: {
  courseOfferingId: string;
  actorUserId: string;
  reason: string;
  acknowledgedVersion?: string;
  acknowledgedRewardVersion?: string;
  ipAddress?: string;
  userAgent?: string;
}): Promise<void> {
  const reason = params.reason.trim();
  if (reason.length < REASON_MIN) {
    throw new ValidationError({
      reason: `เหตุผลสั้นเกินไป (อย่างน้อย ${REASON_MIN} ตัวอักษร)`,
    });
  }
  if (reason.length > REASON_MAX) {
    throw new ValidationError({
      reason: `เหตุผลยาวเกินไป (ไม่เกิน ${REASON_MAX} ตัวอักษร)`,
    });
  }

  await db.$transaction(async (tx) => {
    const checkGrades = gradesEnabled();
    const checkRewards = courseRewardMilestonesEnabled();
    if (checkGrades || checkRewards)
      await tx.$queryRaw`SELECT id FROM "CourseOffering" WHERE id=${params.courseOfferingId} FOR UPDATE`;
    const course = await tx.courseOffering.findUnique({
      where: { id: params.courseOfferingId },
      select: {
        id: true,
        teacherId: true,
        name: true,
        classCode: true,
        codeActive: true,
        archivedAt: true,
      },
    });

    if (!course) throw new NotFound("course_not_found");
    if (course.teacherId !== params.actorUserId) {
      throw new Forbidden("not_course_owner");
    }
    if (course.archivedAt !== null) {
      throw new Conflict("course_already_archived");
    }

    const latest = checkGrades
      ? await tx.gradeRevision.findFirst({
          where: { courseOfferingId: course.id },
          orderBy: { version: "desc" },
          select: { version: true, state: true },
        })
      : null;
    const needsAck = checkGrades && latest?.state !== "PUBLISHED";
    // Reward writers take the same course lock. Confirm the exact set, not
    // only a count: a replacement or a withdrawal can leave totals unchanged.
    const open = checkRewards
      ? await tx.courseRewardClaim.findMany({
          where: {
            tier: { courseOfferingId: course.id },
            status: { in: ["PENDING", "APPROVED"] },
          },
          select: { id: true, status: true, rowVersion: true },
          orderBy: { id: "asc" },
        })
      : [];
    const warnings: Record<string, string> = {};
    if (needsAck) warnings.gradeVersion = String(latest?.version ?? 0);
    if (open.length) {
      const pending = open.filter((claim) => claim.status === "PENDING").length;
      warnings.rewardPending = String(pending);
      warnings.rewardApproved = String(open.length - pending);
      warnings.rewardVersion = createHash("sha256")
        .update(JSON.stringify([course.id, open]))
        .digest("hex");
    }
    if (
      (needsAck && params.acknowledgedVersion !== warnings.gradeVersion) ||
      (open.length &&
        params.acknowledgedRewardVersion !== warnings.rewardVersion)
    ) {
      throw new ValidationError(warnings);
    }
    const now = new Date();
    await tx.courseOffering.update({
      where: { id: course.id },
      data: {
        archivedAt: now,
        archivedById: params.actorUserId,
        archivedReason: reason,
        codeActive: false,
      },
    });

    await audit(
      {
        actorId: params.actorUserId,
        actorRole: "TEACHER",
        action: "COURSE_OFFERING_ARCHIVED",
        targetType: "CourseOffering",
        targetId: course.id,
        targetLabel: course.name,
        reason,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        before: {
          archivedAt: null,
          codeActive: course.codeActive,
          classCode: course.classCode,
        },
        after: {
          ...(open.length ? { acknowledgedOpenRewards: open.length } : {}),
          ...(checkGrades
            ? {
                gradeVersion: latest?.version ?? 0,
                gradeState: latest?.state ?? "PENDING",
                acknowledgedUnpublished: needsAck,
              }
            : {}),
          archivedAt: now.toISOString(),
          archivedById: params.actorUserId,
          archivedReason: reason,
          codeActive: false,
        },
      },
      tx
    );
  }, TX_OPTS);
}
