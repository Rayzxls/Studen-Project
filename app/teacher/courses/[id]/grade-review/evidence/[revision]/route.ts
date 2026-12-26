import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { reviewOwner } from "@/lib/scoring/legacy-review";
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; revision: string }> }
) {
  const { id, revision } = await params;
  const actor = (await requireRole(["TEACHER"]).catch(() => null))?.user.id;
  if (!actor || !(await reviewOwner(db, id, actor).catch(() => null)))
    return new Response(null, { status: 404 });
  const file = await db.gradeReview.findFirst({
    where: {
      revisionId: revision,
      revision: { courseOfferingId: id, course: { teacherId: actor } },
    },
    select: { evidence: true },
  });
  if (!file?.evidence) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(file.evidence), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment; filename=grade-evidence.pdf",
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
