"use server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { commitGrade, type GradeCommand } from "@/lib/scoring/grade-service";
import { deliverGradeNotices } from "@/lib/scoring/grade-notices";
import { sendPushToUsers } from "@/lib/notification/push";

export async function saveGrade(id: string, input: GradeCommand) {
  try {
    const session = await requireRole(["TEACHER"]);
    await commitGrade(db, id, session.user.id, input);
  } catch (error) {
    return error instanceof Error && error.message === "stale"
      ? "คะแนน สมาชิก หรือเกณฑ์เปลี่ยนแล้ว กรุณาโหลดใหม่และตรวจผลอีกครั้ง"
      : "บันทึกไม่สำเร็จ กรุณาตรวจสิทธิ์ เกณฑ์ และเหตุผล แล้วลองใหม่";
  }
  after(async () => {
    await deliverGradeNotices(db, sendPushToUsers);
  });
  revalidatePath(`/teacher/courses/${id}/scores`);
  revalidatePath(`/student/courses/${id}/scores`);
  return null;
}
