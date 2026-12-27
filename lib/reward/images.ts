import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db/client";
import { Forbidden, ValidationError } from "@/lib/errors";
import {
  courseRewardMilestonesEnabled,
  courseRewardMilestoneMutationsEnabled,
} from "./feature-flags";
import { isRewardDraftId, validRewardImage } from "./image-policy";

type Actor = { id: string; role: "ADMIN" | "TEACHER" | "STUDENT" };

// Used at both presign and commit. Existing tier IDs never fall back to draft permissions.
export async function assertRewardUpload(ownerId: string, actor: Actor) {
  if (
    actor.role !== "TEACHER" ||
    !courseRewardMilestoneMutationsEnabled() ||
    ownerId.length > 64
  )
    throw new Forbidden();
  const tier = await db.courseRewardTier.findUnique({
    where: { id: ownerId },
    select: {
      archivedAt: true,
      course: { select: { teacherId: true, archivedAt: true } },
    },
  });
  if (tier) {
    if (
      tier.archivedAt ||
      tier.course.archivedAt ||
      tier.course.teacherId !== actor.id
    )
      throw new Forbidden();
    return;
  }
  const id = ownerId.split("_d_")[0];
  if (
    !id ||
    !isRewardDraftId(ownerId, id) ||
    !(await db.courseOffering.findFirst({
      where: { id, teacherId: actor.id, archivedAt: null },
      select: { id: true },
    }))
  )
    throw new Forbidden();
}

export async function checkTierImage(
  tx: Prisma.TransactionClient,
  imageId: string,
  ownerId: string,
  teacherId: string
) {
  const file = await tx.fileAttachment.findFirst({
    where: {
      id: imageId,
      ownerType: "COURSE_REWARD_TIER",
      ownerId,
      uploadedById: teacherId,
      deletedAt: null,
    },
    select: { mimeType: true, sizeBytes: true },
  });
  if (
    !file ||
    !validRewardImage(file.mimeType, file.sizeBytes) ||
    (await tx.moderationCase.findFirst({
      where: {
        targetType: "FILE_ATTACHMENT",
        targetId: imageId,
        restrictionKind: { not: null },
      },
      select: { id: true },
    }))
  )
    throw new ValidationError({ reward: "reward_image_invalid" });
}

// A historical image is private to the course teacher and the student who claimed it.
export async function assertRewardRead(
  tierId: string,
  fileId: string,
  actor: Actor,
  client: Pick<Prisma.TransactionClient, "courseRewardTier"> = db
) {
  if (!courseRewardMilestonesEnabled() || actor.role === "ADMIN")
    throw new Forbidden();
  const teacher = actor.role === "TEACHER";
  const tier = await client.courseRewardTier.findFirst({
    where: {
      id: tierId,
      course: teacher
        ? { teacherId: actor.id }
        : {
            archivedAt: null,
            enrollments: {
              some: {
                studentId: actor.id, // dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
                removedAt: null,
              },
            },
          },
      OR: [
        { imageId: fileId, ...(teacher ? {} : { archivedAt: null }) },
        {
          claims: {
            some: {
              snapshotImageId: fileId,
              requestedAt: { not: null },
              ...(teacher
                ? {}
                : { enrollment: { studentId: actor.id, removedAt: null } }), // dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
            },
          },
        },
      ],
    },
    select: { courseOfferingId: true },
  });
  if (!tier) throw new Forbidden();
  return tier.courseOfferingId;
}
