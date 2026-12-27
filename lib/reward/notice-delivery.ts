import { rewardPushMessage } from "./notice-message";
import type { PrismaClient, Prisma } from "@prisma/client";
import type { CourseRewardPayload } from "@/lib/notification/types";
import type { sendPushToUsers } from "@/lib/notification/push";
import { courseRewardMilestoneMutationsEnabled } from "./feature-flags";

type NoticeKey = { claimId: string; eventKey: string; recipientId: string };
type Notice = NoticeKey & {
  courseId: string;
  courseName: string;
  role: "TEACHER" | "STUDENT";
  allowed: boolean;
  subscribed: boolean;
  kind: CourseRewardPayload["rewardEvent"];
  notificationId: string | null;
  pushAttempts: number;
};
const keyOf = ({ claimId, eventKey, recipientId }: NoticeKey) => ({
  claimId,
  eventKey,
  recipientId,
});

const MAX_ATTEMPTS = 4;
const BATCH = 40;
type Job = Notice & { notificationId: string; lease: Date };
async function reserve(tx: Prisma.TransactionClient, courseId?: string) {
  const scope = courseId ?? null;
  const rows = await tx.$queryRaw<Notice[]>`
 SELECT n.*, c.id AS "courseId",c.name AS "courseName", u.role::text AS role,
  EXISTS (SELECT FROM "WebPushSubscription" s WHERE s."userId"=u.id) AS subscribed,
  (c."archivedAt" IS NULL AND e."removedAt" IS NULL AND u."isActive" AND u."accountStatus"='ACTIVE'
    AND b."suppressedAt" IS NULL
    AND CASE WHEN n.kind IN ('REQUEST','CANCEL','REPLACE','REVIEW')
      THEN u.role='TEACHER' AND c."teacherId"=u.id
      ELSE u.role='STUDENT' AND e."studentId"=u.id END) AS allowed -- dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
 FROM "CourseRewardNotice" n
 JOIN "CourseRewardClaim" r ON r.id=n."claimId"
 JOIN "Enrollment" e ON e.id=r."enrollmentId"
 JOIN "CourseRewardTier" t ON t.id=r."tierId" AND t."courseOfferingId"=e."courseOfferingId"
 JOIN "CourseOffering" c ON c.id=e."courseOfferingId"
 JOIN "User" u ON u.id=n."recipientId"
 LEFT JOIN "Notification" b ON b.id=n."notificationId"
 WHERE n."pushState" IN ('WAITING','FAILED','SENDING') AND n."nextAttemptAt"<=now()
 AND (${scope}::text IS NULL OR c.id=${scope})
 ORDER BY n."createdAt",n."claimId",n."eventKey",n."recipientId"
 LIMIT ${BATCH} FOR UPDATE OF n SKIP LOCKED`;
  const jobs: Job[] = [];
  const lease = new Date(Date.now() + 120_000);
  for (const row of rows) {
    const where = { claimId_eventKey_recipientId: keyOf(row) };
    let notificationId = row.notificationId;
    if (row.allowed && !notificationId && row.pushAttempts === 0) {
      const payload: CourseRewardPayload = {
        courseName: row.courseName,
        courseId: row.courseId,
        rewardEvent: row.kind,
      };
      const bell = await tx.notification.create({
        data: {
          kind: "COURSE_REWARD",
          sourceEntityType: "COURSE_REWARD_CLAIM",
          sourceEntityId: row.claimId,
          courseOfferingId: row.courseId,
          recipientId: row.recipientId,
          payloadJson: payload,
        },
        select: { id: true },
      });
      notificationId = bell.id;
    }
    if (
      row.allowed &&
      notificationId &&
      row.subscribed &&
      row.pushAttempts < MAX_ATTEMPTS
    ) {
      await tx.courseRewardNotice.update({
        where,
        data: {
          notificationId,
          pushState: "SENDING",
          pushAttempts: { increment: 1 },
          nextAttemptAt: lease,
        },
      });
      jobs.push({
        ...row,
        notificationId,
        pushAttempts: row.pushAttempts + 1,
        lease,
      });
    } else
      await tx.courseRewardNotice.update({
        where,
        data: { notificationId, pushState: "SKIPPED" },
      });
  }
  return { count: rows.length, jobs };
}

// Never hold the course or queue locks while waiting for the external push service.
// A partial success is terminal: resending to the entire account would duplicate
// the banner on working devices. Expired leases can be recovered by the cron.
async function dispatch(
  db: PrismaClient,
  push: typeof sendPushToUsers,
  job: Job
) {
  const where = {
    ...keyOf(job),
    pushState: "SENDING",
    pushAttempts: job.pushAttempts,
    nextAttemptAt: job.lease,
  };
  const active = await db.courseRewardNotice.findFirst({
    where: {
      ...where,
      notification: { suppressedAt: null, recipientId: job.recipientId },
      recipient: {
        isActive: true,
        role: job.role,
        accountStatus: "ACTIVE",
        webPushSubscriptions: { some: {} },
      },
      claim: {
        enrollment: {
          removedAt: null,
          courseOfferingId: job.courseId,
          ...(job.role === "STUDENT" ? { studentId: job.recipientId } : {}), // dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
          course: {
            archivedAt: null,
            ...(job.role === "TEACHER" ? { teacherId: job.recipientId } : {}),
          },
        },
      },
    },
    select: { claimId: true },
  });
  let state = "SKIPPED";
  if (active && job.lease.getTime() > Date.now()) {
    const result = await push(
      [job.recipientId],
      rewardPushMessage(job.role, job.courseId, job.notificationId)
    ).catch(() => null);
    if (result?.sent) state = "SENT";
    else if ((!result || result.failed > 0) && job.pushAttempts < MAX_ATTEMPTS)
      state = "FAILED";
  }
  await db.courseRewardNotice.updateMany({
    where,
    data: {
      pushState: state,
      nextAttemptAt: new Date(
        Date.now() + 60_000 * 2 ** (job.pushAttempts - 1)
      ),
    },
  });
}
export async function deliverRewardNotices(
  db: PrismaClient,
  push: typeof sendPushToUsers,
  courseId?: string
) {
  if (!courseRewardMilestoneMutationsEnabled()) return 0;
  let total = 0;
  for (let page = 0; page < 10; page++) {
    const { count, jobs } = await db.$transaction(
      (tx) => reserve(tx, courseId),
      { timeout: 15000 }
    );
    total += count;
    for (let i = 0; i < jobs.length; i += 6)
      await Promise.all(
        jobs.slice(i, i + 6).map((job) => dispatch(db, push, job))
      );
    if (count < BATCH) break;
  }
  return total;
}
