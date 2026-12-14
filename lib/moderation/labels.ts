import type {
  ModerationCaseStatus,
  ModerationRestrictionKind,
  ModerationTargetType,
} from "@prisma/client";

const targets: Record<ModerationTargetType, string> = {
  COMMENT: "ความคิดเห็น",
  ANNOUNCEMENT: "ประกาศ",
  MATERIAL: "เอกสาร",
  ASSIGNMENT: "การบ้าน",
  QUIZ: "แบบทดสอบ",
  QUIZ_QUESTION: "คำถามแบบทดสอบ",
  FILE_ATTACHMENT: "ไฟล์แนบ",
  PROFILE_IMAGE: "รูปโปรไฟล์",
  CHAT_MESSAGE: "ข้อความแชท",
};

export function targetTypeLabel(type: ModerationTargetType) {
  return targets[type];
}

export function restrictionLabel(
  status: ModerationCaseStatus,
  kind: ModerationRestrictionKind
) {
  const action = kind === "HIDDEN" ? "เนื้อหานี้ถูกซ่อน" : "ไฟล์นี้ถูกกักไว้";
  if (status === "RESOLVED") return action + "ตามผลการพิจารณา";
  if (status === "APPEALED") return action + "ระหว่างพิจารณาอุทธรณ์";
  if (status === "IN_REVIEW") return action + "ชั่วคราวระหว่างการตรวจสอบ";
  return action;
}
