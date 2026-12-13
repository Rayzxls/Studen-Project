import { db } from "@/lib/db/client";
import { Conflict, Forbidden, NotFound, ValidationError } from "@/lib/errors";
import type { ScheduledContentKind } from "@/lib/publishing/schedule";
import { notifyPublishedNow } from "@/lib/publishing/sweep";
import { canReschedule } from "@/lib/publishing/visibility";

import { recordContent } from "./history";

export interface RescheduleCtx {
  actorUserId: string;
  courseId?: string;
  // Protect a teacher from applying an action to a newer schedule in another tab.
  expectedTime?: string;
}

export async function reschedulePublishAt(
  kind: ScheduledContentKind,
  id: string,
  publishAt: Date,
  ctx: RescheduleCtx,
  now = new Date()
) {
  if (Number.isNaN(publishAt.getTime()))
    throw new ValidationError({ publishAt: "invalid_publish_at" });
  if (publishAt <= now)
    throw new ValidationError({ publishAt: "publish_at_must_be_future" });
  return changeSchedule(kind, id, ctx, now, publishAt);
}
export async function withdrawSchedule(
  kind: ScheduledContentKind,
  id: string,
  ctx: RescheduleCtx,
  now = new Date()
) {
  return changeSchedule(kind, id, ctx, now, null);
}

export async function publishScheduledNow(
  kind: ScheduledContentKind,
  id: string,
  ctx: RescheduleCtx,
  now = new Date()
) {
  const result = await changeSchedule(kind, id, ctx, now, now);
  await notifyPublishedNow(kind, id, now);
  return result;
}

async function changeSchedule(
  kind: ScheduledContentKind,
  id: string,
  ctx: RescheduleCtx,
  now: Date,
  next: Date | null
) {
  return db.$transaction(async (tx) => {
    const include = {
      course: { select: { teacherId: true, archivedAt: true } },
    };
    const filter = { id, deletedAt: null };
    const current =
      kind === "ANNOUNCEMENT"
        ? await tx.announcement.findFirst({ where: filter, include })
        : kind === "MATERIAL"
          ? await tx.material.findFirst({ where: filter, include })
          : await tx.assignment.findFirst({
              where: { ...filter, cancelledAt: null },
              include,
            });
    if (!current) throw new NotFound("scheduled_content_not_found");
    if (
      current.course.teacherId !== ctx.actorUserId ||
      (ctx.courseId && current.courseOfferingId !== ctx.courseId)
    )
      throw new Forbidden("not_course_owner");
    if (current.course.archivedAt) throw new Conflict("course_archived");
    const draft = !!current.draftedAt;
    if (draft ? !next || current.notifiedAt : !canReschedule(current, now))
      throw new Conflict("already_published");
    const token = (current.draftedAt ?? current.publishAt)?.toISOString();
    if (ctx.expectedTime && ctx.expectedTime !== token)
      throw new Conflict("stale_schedule");
    const where = {
      ...filter,
      notifiedAt: null,
      publishAt: current.publishAt,
      draftedAt: current.draftedAt,
      course: { teacherId: ctx.actorUserId, archivedAt: null },
    };
    const data = { publishAt: next, draftedAt: next ? null : now };
    const result =
      kind === "ANNOUNCEMENT"
        ? await tx.announcement.updateMany({ where, data })
        : kind === "MATERIAL"
          ? await tx.material.updateMany({ where, data })
          : await tx.assignment.updateMany({
              where: { ...where, cancelledAt: null },
              data,
            });
    if (result.count !== 1) throw new Conflict("stale_schedule");
    await recordContent(
      tx,
      ctx.actorUserId,
      !next
        ? "CONTENT_DRAFTED"
        : next.getTime() === now.getTime()
          ? "CONTENT_PUBLISHED"
          : "CONTENT_RESCHEDULED",
      kind === "ANNOUNCEMENT"
        ? "Announcement"
        : kind === "MATERIAL"
          ? "Material"
          : "Assignment",
      { ...current, ...data },
      current
    );
    return { courseOfferingId: current.courseOfferingId };
  });
}
