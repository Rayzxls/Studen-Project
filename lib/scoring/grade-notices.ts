import type { PrismaClient } from "@prisma/client";
import { gradesEnabled } from "./grade-service";
import type { sendPushToUsers } from "@/lib/notification/push";

// Claim a batch inside the transaction. Bell delivery is durable; push is a
// best-effort nudge after commit and never contains marks or reasons.
export async function deliverGradeNotices(
  db: PrismaClient,
  push: typeof sendPushToUsers
) {
  if (!gradesEnabled()) return 0;
  const jobs = await db.$transaction(async (tx) => {
    const batch = await tx.$queryRaw<
      {
        revisionId: string;
        recipientId: string;
        kind: "GRADE_PUBLISHED" | "GRADE_CHANGED" | "GRADE_WITHDRAWN";
        courseOfferingId: string;
        name: string;
        eligible: boolean;
        destination: string;
      }[]
    >`
 SELECT o.*,r."courseOfferingId",c.name,
 CASE WHEN c."archivedAt" IS NOT NULL OR e."removedAt" IS NOT NULL THEN 'archive'
      WHEN r.event='REVIEW' THEN 'active' ELSE 'course' END AS destination,
 ((e."removedAt" IS NULL OR (r.event='REVIEW' AND EXISTS (
 SELECT FROM "GradeReview" g WHERE g."revisionId"=r.id AND e.id=ANY(g.resolved)
 ))) AND e.id IS NOT NULL AND u."isActive" AND u."accountStatus"='ACTIVE' AND u.role='STUDENT'
 AND (r.event<>'REVIEW' OR NOT EXISTS(SELECT FROM "GradeRevision" later WHERE later."courseOfferingId"=c.id AND later.version>r.version AND later.state='WITHDRAWN'))) AS eligible
 FROM "GradeNoticeOutbox" o JOIN "GradeRevision" r ON r.id=o."revisionId"
 JOIN "CourseOffering" c ON c.id=r."courseOfferingId"
 JOIN "User" u ON u.id=o."recipientId"
 LEFT JOIN "Enrollment" e ON e."courseOfferingId"=c.id AND e."studentId"=u.id -- dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
 WHERE o."processedAt" IS NULL ORDER BY r."createdAt",r.version,o."recipientId" LIMIT 200 FOR UPDATE OF o SKIP LOCKED`;
    const eligible = batch.filter((x) => x.eligible);
    if (eligible.length)
      await tx.notification.createMany({
        data: eligible.map((j) => ({
          recipientId: j.recipientId,
          courseOfferingId: j.courseOfferingId,
          kind: j.kind,
          sourceEntityType: "GRADE_REVISION",
          sourceEntityId: j.revisionId,
          payloadJson: {
            courseId: j.courseOfferingId,
            courseName: j.name,
            gradeView: j.destination,
          },
        })),
      });
    if (batch.length)
      await tx.gradeNoticeOutbox.updateMany({
        where: {
          OR: batch.map(({ revisionId, recipientId }) => ({
            revisionId,
            recipientId,
          })),
        },
        data: { processedAt: new Date() },
      });
    return eligible;
  });
  const groups = new Map<string, typeof jobs>();
  for (const job of jobs) {
    const key = job.revisionId + ":" + job.destination;
    const group = groups.get(key) ?? [];
    group.push(job);
    groups.set(key, group);
  }
  for (const [revision, group] of groups) {
    await push(
      group.map((j) => j.recipientId),
      {
        title: "Beagle Classroom",
        body: "มีการอัปเดตผลการเรียนรายวิชา",
        url:
          group[0].destination === "course"
            ? `/student/courses/${group[0].courseOfferingId}/scores`
            : `/student/terms?view=${group[0].destination}`,
        tag: "grade-" + revision,
      }
    ).catch(() => null);
  }
  return jobs.length;
}
