import type { Prisma } from "@prisma/client";
import { audit, type AuditEvent } from "@/lib/audit/log";

type Content = {
  id: string;
  title: string | null;
  courseOfferingId: string;
  publishAt: Date | null;
  draftedAt: Date | null;
  editedAt: Date | null;
  deletedAt: Date | null;
  cancelledAt?: Date | null;
};
export type ContentKind = "Announcement" | "Material" | "Assignment";

// Record lifecycle state and changed field names, never copy attachments,
// access links or post bodies into the administrator log.
function snapshot(item: Content) {
  return {
    courseOfferingId: item.courseOfferingId,
    title: item.title,
    publishAt: item.publishAt?.toISOString() ?? null,
    draftedAt: item.draftedAt?.toISOString() ?? null,
    editedAt: item.editedAt?.toISOString() ?? null,
    cancelledAt: item.cancelledAt?.toISOString() ?? null,
    deletedAt: item.deletedAt?.toISOString() ?? null,
  };
}

export async function recordContent(
  tx: Prisma.TransactionClient,
  actorId: string,
  action: AuditEvent,
  kind: ContentKind,
  item: Content,
  before?: Content,
  submittedFields?: string[]
) {
  const fields = submittedFields?.filter(
    (field) =>
      !before ||
      JSON.stringify(Reflect.get(before, field)) !==
        JSON.stringify(Reflect.get(item, field))
  );
  await audit(
    {
      actorId,
      actorRole: "TEACHER",
      action,
      targetType: kind,
      targetId: item.id,
      targetLabel: item.title || "ประกาศไม่มีหัวข้อ",
      before: before ? snapshot(before) : undefined,
      after: { ...snapshot(item), ...(fields ? { fields } : {}) },
    },
    tx
  );
}
