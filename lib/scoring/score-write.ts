import type { Prisma } from "@prisma/client";
import { Conflict, Forbidden, NotFound } from "@/lib/errors";

// Acquire the course writer lock before reading mutable scores, not after
// writing them. NO KEY UPDATE is compatible with FK checks (KEY SHARE).
export async function lockScoreItemCourse(
  tx: Prisma.TransactionClient,
  item: string
) {
  const [course] = await tx.$queryRaw<{ archivedAt: Date | null }[]>`
    SELECT c."archivedAt" FROM "CourseOffering" c
    JOIN "ScoreItem" i ON i."courseOfferingId" = c.id
    WHERE i.id = ${item} FOR NO KEY UPDATE OF c`;
  if (!course) throw new NotFound("score_item_not_found");
  if (course.archivedAt) throw new Forbidden("course_archived");
}

type Cell = {
  id: string;
  updatedAt: Date;
  value: number;
  note: string | null;
  editCount: number;
};
export function cellVersion(entry?: Cell | null) {
  return entry
    ? JSON.stringify([
        entry.id,
        entry.updatedAt,
        entry.value,
        entry.note,
        entry.editCount,
      ])
    : "empty";
}

export function checkCell(expected: string | undefined, current?: Cell | null) {
  // Older internal callers predate grade publication. Teacher actions always
  // pass a string (including "" for missing form data), regardless of flag.
  if (
    expected === undefined &&
    process.env.GRADE_PUBLICATION_ENABLED !== "true"
  )
    return;
  if (expected !== cellVersion(current))
    throw new Conflict("stale_score_entry");
}
