import type { Prisma } from "@prisma/client";
import { Forbidden, NotFound, ValidationError } from "@/lib/errors";
import { COURSE_SCORE_LIMIT } from "./constants";

// Share the grade writer lock. Read the sum in a separate statement after
// acquiring it, so concurrent saves see the previous committed allocation.
export async function lockScoreBudget(
  tx: Prisma.TransactionClient,
  id: string
) {
  const [course] = await tx.$queryRaw<{ archivedAt: Date | null }[]>`
    SELECT "archivedAt" FROM "CourseOffering" WHERE id = ${id} FOR NO KEY UPDATE`;
  if (!course) throw new NotFound("course_not_found");
  if (course.archivedAt) throw new Forbidden("course_archived");
}

// Caller holds the course lock before reading the current item's points.
export async function checkScoreBudget(
  tx: Prisma.TransactionClient,
  courseOfferingId: string,
  next: number,
  previous = 0
) {
  if (next <= previous) return; // Allow legacy totals to be reduced in stages.
  const { _sum } = await tx.scoreItem.aggregate({
    where: {
      courseOfferingId,
      OR: [
        { assignment: null },
        { assignment: { cancelledAt: null, deletedAt: null } },
      ],
    },
    _sum: { fullScore: true },
  });
  const used = _sum.fullScore ?? 0;
  const available = Math.max(0, COURSE_SCORE_LIMIT - used);
  if (used - previous + next > COURSE_SCORE_LIMIT)
    throw new ValidationError({
      fullScore: `คะแนนเต็มรวมทั้งวิชาต้องไม่เกิน ${COURSE_SCORE_LIMIT} คะแนน (รวมฉบับร่าง) ใช้แล้ว ${used} คะแนน เพิ่มได้อีก ${available} คะแนน`,
    });
}
