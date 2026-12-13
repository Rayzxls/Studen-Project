import { recordContent } from "@/lib/publishing/history";
/**
 * Announcement mutations — Phase 7 · P7-3
 *
 * Record edits and lifecycle changes inside the content transaction.
 */

import type { Announcement, Prisma } from "@prisma/client";
import { db } from "@/lib/db/client";
import { isPublished } from "@/lib/publishing/visibility";
import { sendCoursePush } from "@/lib/notification/push";
import { audit } from "@/lib/audit/log";
import { Forbidden, NotFound, ValidationError } from "@/lib/errors";
import {
  clipExcerpt,
  fanOutBroadcast,
  suppressNotificationsForDeletedEntity,
} from "@/lib/notification";
import { REASON_MAX, REASON_MIN, TX_OPTS } from "./constants";
import {
  CreateAnnouncementSchema,
  UpdateAnnouncementSchema,
  type CreateAnnouncementInput,
  type UpdateAnnouncementInput,
} from "./validation";

export interface ActorCtx {
  actorUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

export async function createAnnouncement(
  input: CreateAnnouncementInput,
  ctx: ActorCtx
): Promise<Announcement> {
  const parsed = CreateAnnouncementSchema.parse(input);

  // Captured inside the transaction so the push, which runs after commit, can
  // name the course without a second query.
  let courseName = "";

  const created = await db.$transaction(async (tx) => {
    const course = await tx.courseOffering.findUnique({
      where: { id: parsed.courseOfferingId },
      select: { teacherId: true, name: true, archivedAt: true },
    });
    if (!course) throw new NotFound("course_not_found");
    if (course.archivedAt) throw new Forbidden("course_archived");
    courseName = course.name;
    if (course.teacherId !== ctx.actorUserId) {
      throw new Forbidden("not_course_owner");
    }

    if (parsed.fileAttachmentIds.length > 0 && !parsed.id) {
      throw new ValidationError({
        fileAttachmentIds: "missing_attachment_owner_id",
      });
    }
    if (parsed.fileAttachmentIds.length > 0 && parsed.id) {
      await assertOwnedFiles(tx, {
        ownerType: "ANNOUNCEMENT",
        ownerId: parsed.id,
        uploadedById: ctx.actorUserId,
        fileAttachmentIds: parsed.fileAttachmentIds,
      });
    }

    const publishAt = parsed.publishAt ?? null;
    const liveNow = isPublished({ publishAt });

    const announcement = await tx.announcement.create({
      data: {
        ...(parsed.id && { id: parsed.id }),
        courseOfferingId: parsed.courseOfferingId,
        title: parsed.title,
        body: parsed.body,
        fileAttachmentIds: parsed.fileAttachmentIds as Prisma.InputJsonValue,
        linkUrls: parsed.linkUrls as Prisma.InputJsonValue,
        postedById: ctx.actorUserId,
        publishAt,
        // Stamped up front when the post is already live, so a publish time in
        // the past cannot be notified twice: once here and again by the sweep,
        // which claims rows that are due and unstamped.
        notifiedAt: liveNow ? new Date() : null,
      },
    });

    // A scheduled post notifies when it goes live, not when it is written
    // (ADR-0046). The sweep fans out for it later.
    await recordContent(
      tx,
      ctx.actorUserId,
      "CONTENT_CREATED",
      "Announcement",
      announcement
    );
    if (!liveNow) return announcement;

    const teacher = await tx.teacher.findUniqueOrThrow({
      where: { userId: ctx.actorUserId },
      select: { firstName: true, lastName: true },
    });
    await fanOutBroadcast(tx, {
      kind: "ANNOUNCEMENT_POSTED",
      sourceEntityType: "ANNOUNCEMENT",
      sourceEntityId: announcement.id,
      courseOfferingId: parsed.courseOfferingId,
      payload: {
        courseId: parsed.courseOfferingId,
        courseName: course.name,
        title: parsed.title,
        bodyExcerpt: clipExcerpt(parsed.body),
        postedByName: `${teacher.firstName} ${teacher.lastName}`,
      },
    });

    return announcement;
  }, TX_OPTS);

  // After the commit, never inside it: a push is a call to a third party, and
  // holding the transaction open across one would put their outage on the
  // critical path of a teacher posting. A scheduled post is pushed by the sweep
  // instead, when it goes live.
  if (isPublished({ publishAt: created.publishAt })) {
    await sendCoursePush(created.courseOfferingId, {
      title: courseName,
      body: "มีประกาศใหม่",
      url: `/student/courses/${created.courseOfferingId}/feed`,
      tag: `announcement:${created.id}`,
    });
  }

  return created;
}

export async function updateAnnouncement(
  announcementId: string,
  patch: UpdateAnnouncementInput,
  ctx: ActorCtx
): Promise<Announcement> {
  const parsed = UpdateAnnouncementSchema.parse(patch);

  return db.$transaction(async (tx) => {
    const current = await tx.announcement.findUnique({
      where: { id: announcementId },
      include: { course: { select: { teacherId: true, archivedAt: true } } },
    });
    if (!current) throw new NotFound("announcement_not_found");
    if (current.deletedAt !== null) throw new NotFound("announcement_deleted");
    if (current.course.archivedAt) throw new Forbidden("course_archived");

    if (current.course.teacherId !== ctx.actorUserId) {
      throw new Forbidden("not_course_owner");
    }

    const updated = await tx.announcement.update({
      where: { id: announcementId, deletedAt: null },
      data: {
        editedAt: new Date(),
        ...(parsed.title !== undefined && {
          title: parsed.title?.trim() ? parsed.title.trim() : null,
        }),
        ...(parsed.body !== undefined && { body: parsed.body }),
        ...(parsed.fileAttachmentIds !== undefined && {
          fileAttachmentIds: parsed.fileAttachmentIds as Prisma.InputJsonValue,
        }),
        ...(parsed.linkUrls !== undefined && {
          linkUrls: parsed.linkUrls as Prisma.InputJsonValue,
        }),
      },
    });
    await recordContent(
      tx,
      ctx.actorUserId,
      "CONTENT_EDITED",
      "Announcement",
      updated,
      current,
      Object.keys(parsed).filter(
        (k) => parsed[k as keyof typeof parsed] !== undefined
      )
    );
    return updated;
  }, TX_OPTS);
}

export async function softDeleteAnnouncement(
  announcementId: string,
  ctx: ActorCtx & { reason: string }
): Promise<void> {
  const reason = ctx.reason.trim();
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
    const current = await tx.announcement.findUnique({
      where: { id: announcementId },
      select: {
        id: true,
        courseOfferingId: true,
        title: true,
        deletedAt: true,
        course: { select: { teacherId: true, archivedAt: true } },
      },
    });
    if (!current) throw new NotFound("announcement_not_found");
    if (current.course.archivedAt) throw new Forbidden("course_archived");
    if (current.deletedAt !== null) {
      throw new ValidationError({ _: "announcement_already_deleted" });
    }
    if (current.course.teacherId !== ctx.actorUserId) {
      throw new Forbidden("not_course_owner");
    }

    const now = new Date();
    await tx.announcement.update({
      where: { id: announcementId },
      data: {
        deletedAt: now,
        deletedById: ctx.actorUserId,
        deletedReason: reason,
      },
    });

    await audit(
      {
        actorId: ctx.actorUserId,
        actorRole: "TEACHER",
        action: "ANNOUNCEMENT_DELETED",
        targetType: "Announcement",
        targetId: announcementId,
        targetLabel: current.title || "ประกาศไม่มีหัวข้อ",
        reason,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        before: {
          courseOfferingId: current.courseOfferingId,
          title: current.title,
        },
        after: { deletedAt: now.toISOString() },
      },
      tx
    );

    await suppressNotificationsForDeletedEntity(tx, {
      sourceEntityType: "ANNOUNCEMENT",
      sourceEntityId: announcementId,
    });
  }, TX_OPTS);
}

async function assertOwnedFiles(
  tx: Prisma.TransactionClient,
  args: {
    ownerType: "ANNOUNCEMENT";
    ownerId: string;
    uploadedById: string;
    fileAttachmentIds: string[];
  }
): Promise<void> {
  const rows = await tx.fileAttachment.findMany({
    where: {
      id: { in: args.fileAttachmentIds },
      ownerType: args.ownerType,
      ownerId: args.ownerId,
      uploadedById: args.uploadedById,
      deletedAt: null,
    },
    select: { id: true },
  });
  const found = new Set(rows.map((r) => r.id));
  const missing = args.fileAttachmentIds.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new ValidationError({
      fileAttachmentIds: `file_not_owned_by_announcement — ${missing.join(",")}`,
    });
  }
}
