import { recordContent } from "@/lib/publishing/history";
/**
 * Material mutations — Phase 7 · P7-3
 *
 * Record edits and lifecycle changes inside the content transaction.
 *
 * Fan-out: `createMaterial` → MATERIAL_POSTED broadcast (Pattern 2 in-tx).
 * Soft-delete: cascade-suppress notifications that reference this Material.
 */

import type { Material, Prisma } from "@prisma/client";
import { db } from "@/lib/db/client";
import { isPublished } from "@/lib/publishing/visibility";
import { sendCoursePush } from "@/lib/notification/push";
import { audit } from "@/lib/audit/log";
import { Forbidden, NotFound, ValidationError } from "@/lib/errors";
import {
  fanOutBroadcast,
  suppressNotificationsForDeletedEntity,
} from "@/lib/notification";
import { REASON_MAX, REASON_MIN, TX_OPTS } from "./constants";
import { assertLinkableLesson } from "@/lib/lesson/linking";
import {
  CreateMaterialSchema,
  UpdateMaterialSchema,
  type CreateMaterialInput,
  type UpdateMaterialInput,
} from "./validation";

export interface ActorCtx {
  actorUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

// ─────────────────────────────────────────────────────────────
// createMaterial
// ─────────────────────────────────────────────────────────────

export async function createMaterial(
  input: CreateMaterialInput,
  ctx: ActorCtx
): Promise<Material> {
  const parsed = CreateMaterialSchema.parse(input);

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
    await assertLinkableLesson(tx, {
      lessonId: parsed.lessonId,
      courseOfferingId: parsed.courseOfferingId,
    });

    if (parsed.fileAttachmentIds.length > 0 && !parsed.id) {
      throw new ValidationError({
        fileAttachmentIds: "missing_attachment_owner_id",
      });
    }
    if (parsed.fileAttachmentIds.length > 0 && parsed.id) {
      await assertOwnedFiles(tx, {
        ownerType: "MATERIAL",
        ownerId: parsed.id,
        uploadedById: ctx.actorUserId,
        fileAttachmentIds: parsed.fileAttachmentIds,
      });
    }

    const publishAt = parsed.publishAt ?? null;
    const liveNow = isPublished({ publishAt });

    const material = await tx.material.create({
      data: {
        ...(parsed.id && { id: parsed.id }),
        courseOfferingId: parsed.courseOfferingId,
        lessonId: parsed.lessonId ?? null,
        title: parsed.title,
        body: parsed.body,
        fileAttachmentIds: parsed.fileAttachmentIds as Prisma.InputJsonValue,
        linkUrls: parsed.linkUrls as Prisma.InputJsonValue,
        postedById: ctx.actorUserId,
        publishAt,
        // Stamped now when already live, so a past publish time cannot be
        // notified here and again by the sweep.
        notifiedAt: liveNow ? new Date() : null,
      },
    });

    // A scheduled material notifies when it goes live (ADR-0046).
    await recordContent(
      tx,
      ctx.actorUserId,
      "CONTENT_CREATED",
      "Material",
      material
    );
    if (!liveNow) return material;

    // P7-3 fan-out — MATERIAL_POSTED broadcast.
    const teacher = await tx.teacher.findUniqueOrThrow({
      where: { userId: ctx.actorUserId },
      select: { firstName: true, lastName: true },
    });
    await fanOutBroadcast(tx, {
      kind: "MATERIAL_POSTED",
      sourceEntityType: "MATERIAL",
      sourceEntityId: material.id,
      courseOfferingId: parsed.courseOfferingId,
      payload: {
        courseId: parsed.courseOfferingId,
        courseName: course.name,
        lessonId: parsed.lessonId ?? null,
        title: parsed.title,
        postedByName: `${teacher.firstName} ${teacher.lastName}`,
      },
    });

    return material;
  }, TX_OPTS);

  // Keep third-party delivery outside the database transaction. Scheduled
  // materials are pushed by the sweep only when they become visible.
  if (isPublished({ publishAt: created.publishAt })) {
    await sendCoursePush(created.courseOfferingId, {
      title: courseName,
      body: "มีเอกสารใหม่",
      url: `/student/courses/${created.courseOfferingId}/feed`,
      tag: `material:${created.id}`,
    });
  }

  return created;
}

// ─────────────────────────────────────────────────────────────
// updateMaterial — Verbose, no audit (Q4.2 lock)
// ─────────────────────────────────────────────────────────────

export async function updateMaterial(
  materialId: string,
  patch: UpdateMaterialInput,
  ctx: ActorCtx
): Promise<Material> {
  const parsed = UpdateMaterialSchema.parse(patch);

  return db.$transaction(async (tx) => {
    const current = await tx.material.findUnique({
      where: { id: materialId },
      include: { course: { select: { teacherId: true, archivedAt: true } } },
    });
    if (!current) throw new NotFound("material_not_found");
    if (current.deletedAt !== null) throw new NotFound("material_deleted");
    if (current.course.archivedAt) throw new Forbidden("course_archived");

    if (current.course.teacherId !== ctx.actorUserId) {
      throw new Forbidden("not_course_owner");
    }
    if (parsed.lessonId !== undefined) {
      await assertLinkableLesson(tx, {
        lessonId: parsed.lessonId,
        courseOfferingId: current.courseOfferingId,
      });
    }

    const updated = await tx.material.update({
      where: { id: materialId, deletedAt: null },
      data: {
        editedAt: new Date(),
        ...(parsed.lessonId !== undefined && { lessonId: parsed.lessonId }),
        ...(parsed.title !== undefined && { title: parsed.title }),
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
      "Material",
      updated,
      current,
      Object.keys(parsed).filter(
        (k) => parsed[k as keyof typeof parsed] !== undefined
      )
    );
    return updated;
  }, TX_OPTS);
}

// ─────────────────────────────────────────────────────────────
// softDeleteMaterial — Important audit MATERIAL_DELETED
// ─────────────────────────────────────────────────────────────

export async function softDeleteMaterial(
  materialId: string,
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
    const current = await tx.material.findUnique({
      where: { id: materialId },
      select: {
        id: true,
        courseOfferingId: true,
        title: true,
        deletedAt: true,
        course: { select: { teacherId: true, archivedAt: true } },
      },
    });
    if (!current) throw new NotFound("material_not_found");
    if (current.course.archivedAt) throw new Forbidden("course_archived");
    if (current.deletedAt !== null) {
      throw new ValidationError({ _: "material_already_deleted" });
    }
    if (current.course.teacherId !== ctx.actorUserId) {
      throw new Forbidden("not_course_owner");
    }

    const now = new Date();
    await tx.material.update({
      where: { id: materialId },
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
        action: "MATERIAL_DELETED",
        targetType: "Material",
        targetId: materialId,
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

    // ADR-0022 § 5 cascade — suppress MATERIAL_POSTED notifications
    // referencing this Material so the bell stops linking to a 404.
    await suppressNotificationsForDeletedEntity(tx, {
      sourceEntityType: "MATERIAL",
      sourceEntityId: materialId,
    });
  }, TX_OPTS);
}

async function assertOwnedFiles(
  tx: Prisma.TransactionClient,
  args: {
    ownerType: "MATERIAL";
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
      fileAttachmentIds: `file_not_owned_by_material — ${missing.join(",")}`,
    });
  }
}
