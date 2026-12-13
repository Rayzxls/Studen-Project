"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/lib/auth/guards";
import { HttpError, ValidationError } from "@/lib/errors";
import { identityFoundationMutationsEnabled } from "@/lib/identity/feature-flags";
import { createPrismaTeacherInviteService } from "@/lib/identity/teacher-invite-prisma";
import {
  MAX_CSV_BYTES,
  TeacherInviteCsvError,
} from "@/lib/identity/teacher-invite-csv";

import {
  previewTeacherInvites,
  confirmTeacherInvites,
  type InvitePreview,
} from "@/lib/identity/teacher-invite-batch";
import { Prisma } from "@prisma/client";

export type InviteState = {
  error?: string;
  fieldErrors?: { email?: string };
  issued?: {
    email: string;
    rawToken: string;
    expiresAt: string;
    replaced: number;
  };
};

export type BulkInviteState = {
  preview?: InvitePreview & { filename: string };
  error?: string;
  detail?: string;
  result?: {
    issued: Array<{
      email: string;
      rawToken: string;
      expiresAt: string;
      replaced: number;
    }>;
  };
};

const DISABLED_ERROR = "ระบบเชิญครูยังไม่เปิดใช้งาน";

function inviteErrorMessage(error: HttpError): string {
  if (error.code === "teacher_invite_account_exists") {
    return "อีเมลนี้เป็นบัญชีครูอยู่แล้ว";
  }
  if (error.code === "teacher_invite_role_collision") {
    return "อีเมลนี้ถูกใช้กับบัญชีบทบาทอื่นแล้ว";
  }
  return "ไม่สามารถสร้างคำเชิญได้";
}

export async function issueInviteAction(
  _prev: InviteState,
  formData: FormData
): Promise<InviteState> {
  const session = await requireRole(["ADMIN"]);
  if (!identityFoundationMutationsEnabled()) return { error: DISABLED_ERROR };

  const email = String(formData.get("email") ?? "").trim();
  if (!email) return { fieldErrors: { email: "กรุณากรอกอีเมล" } };

  try {
    const issued = await createPrismaTeacherInviteService().issue({
      actorUserId: session.user.id,
      email,
      occurredAt: new Date(),
    });
    revalidatePath("/admin/teachers/invites");
    return {
      issued: {
        email: issued.email,
        rawToken: issued.rawToken,
        expiresAt: issued.expiresAt.toISOString(),
        replaced: issued.replacedInviteCount,
      },
    };
  } catch (err) {
    if (err instanceof ValidationError) {
      return { fieldErrors: { email: "อีเมลไม่ถูกต้อง" } };
    }
    if (err instanceof HttpError) {
      return { error: inviteErrorMessage(err) };
    }
    throw err;
  }
}

export async function issueBulkInvitesAction(
  previous: BulkInviteState,
  formData: FormData
): Promise<BulkInviteState> {
  const session = await requireRole(["ADMIN"]);
  if (!identityFoundationMutationsEnabled()) return { error: DISABLED_ERROR };
  const secret = process.env.AUTH_SECRET ?? "";
  const actor = session.user.id;
  if (formData.get("intent") === "cancel") return {};
  if (formData.get("intent") === "confirm") {
    if (!previous.preview) return { error: "กรุณาตรวจสอบไฟล์ก่อนยืนยัน" };
    try {
      const issued = await confirmTeacherInvites(
        actor,
        previous.preview,
        secret
      );
      revalidatePath("/admin/teachers/invites");
      return { result: { issued } };
    } catch (error) {
      if (
        error instanceof HttpError ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2034", "P2002"].includes(error.code))
      ) {
        return {
          error:
            "ข้อมูลเปลี่ยนแปลงหรือหมดเวลายืนยัน กรุณาเลือกไฟล์และตรวจสอบอีกครั้ง",
        };
      }
      throw error;
    }
  }

  const file = formData.get("file");
  if (
    !(file instanceof File) ||
    !file.size ||
    !file.name.toLowerCase().endsWith(".csv")
  )
    return { error: "กรุณาเลือกไฟล์ CSV" };
  if (file.size > MAX_CSV_BYTES)
    return { error: "ไฟล์ CSV ต้องมีขนาดไม่เกิน 1 MB" };
  try {
    return {
      preview: {
        ...(await previewTeacherInvites(actor, await file.text(), secret)),
        filename: file.name,
      },
    };
  } catch (error) {
    if (error instanceof TeacherInviteCsvError)
      return { error: error.message, detail: error.detail };
    throw error;
  }
}

export async function revokeInviteAction(
  _prev: InviteState,
  formData: FormData
): Promise<InviteState> {
  const session = await requireRole(["ADMIN"]);
  const inviteId = String(formData.get("inviteId") ?? "");
  if (!inviteId) return { error: "ไม่พบคำเชิญ" };

  try {
    await createPrismaTeacherInviteService().revoke({
      actorUserId: session.user.id,
      inviteId,
      reason: "ยกเลิกโดยผู้ดูแลระบบ",
      occurredAt: new Date(),
    });
    revalidatePath("/admin/teachers/invites");
    return {};
  } catch (err) {
    if (err instanceof HttpError) {
      return { error: "ยกเลิกคำเชิญไม่สำเร็จ (อาจถูกใช้หรือยกเลิกไปแล้ว)" };
    }
    throw err;
  }
}
