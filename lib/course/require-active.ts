import type { Prisma } from "@prisma/client";
import { Forbidden, NotFound } from "@/lib/errors";

export function courseWriteError(message: string) {
  if (message === "stale_score_entry")
    return "คะแนนหรือหมายเหตุมีการเปลี่ยนแปลง ยังไม่ได้บันทึกชุดนี้ กรุณารีเฟรชหน้าเพื่อตรวจข้อมูลล่าสุดก่อนบันทึกอีกครั้ง";
  return message === "course_archived"
    ? "วิชานี้เก็บถาวรแล้ว อ่านงานเดิมได้แต่ไม่สามารถบันทึกการเปลี่ยนแปลงได้"
    : message;
}

/**
 * Keep the course active through commit, even when an old form races an
 * archive. Readers can share the lock; changing archivedAt must wait.
 */
export async function requireActiveCourse(
  tx: Prisma.TransactionClient,
  courseId: string
) {
  const [course] = await tx.$queryRaw<{ archivedAt: Date | null }[]>`
    SELECT "archivedAt" FROM "CourseOffering"
    WHERE "id" = ${courseId} FOR SHARE
  `;
  if (!course) throw new NotFound("course_not_found");
  if (course.archivedAt) throw new Forbidden("course_archived");
}
