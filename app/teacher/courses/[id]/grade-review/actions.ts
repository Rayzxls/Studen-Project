"use server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { confirmReview, previewReview } from "@/lib/scoring/legacy-review";
import { deliverGradeNotices } from "@/lib/scoring/grade-notices";
import { sendPushToUsers } from "@/lib/notification/push";
export async function submitReview(id: string, data: FormData) {
  const actor = (await requireRole(["TEACHER"])).user.id;
  try {
    const file = data.get("file");
    const proofId = String(data.get("evidenceFor") ?? "");
    const bounds = data
      .getAll("bound")
      .map((v) => (v === "" ? NaN : Number(v)));
    const policy = {
      mode: "CUSTOM" as const,
      rounding:
        data.get("rounding") === "HALF_UP"
          ? ("HALF_UP" as const)
          : ("NONE" as const),
      bounds,
    };
    const attached = file instanceof File && file.size > 0;
    if (
      proofId &&
      (!attached ||
        file.size > 524288 ||
        !data.get("earned") ||
        !data.get("possible"))
    )
      return { error: "กรอกคะแนนเดิมและคะแนนเต็ม พร้อมแนบ PDF ไม่เกิน 512 KB" };
    const proof =
      proofId && attached
        ? {
            id: proofId,
            earned: Number(data.get("earned")),
            possible: Number(data.get("possible")),
            file: new Uint8Array(await file.arrayBuffer()),
          }
        : undefined;
    const input = { policy, proof };
    const token = String(data.get("token") ?? "");
    if (!token) return { view: await previewReview(db, id, actor, input) };
    const version = await confirmReview(
      db,
      id,
      actor,
      input,
      token,
      String(data.get("reason") ?? "")
    );
    after(async () => {
      await deliverGradeNotices(db, sendPushToUsers);
    });
    for (const path of [
      `/teacher/courses/${id}/scores`,
      `/student/courses/${id}/scores`,
      "/student/terms",
    ])
      revalidatePath(path);
    return { version };
  } catch (e) {
    const key = e instanceof Error ? e.message : "";
    return {
      error:
        key === "stale"
          ? "ข้อมูลเปลี่ยนแล้ว กรุณาโหลดหน้าใหม่และตรวจผลอีกครั้ง"
          : key === "proof"
            ? "ตรวจคะแนนและไฟล์หลักฐาน PDF อีกครั้ง"
            : "ยืนยันไม่ได้ กรุณาตรวจเกณฑ์ทั้ง 8 ระดับ เหตุผล และสิทธิ์ของคุณ",
    };
  }
}
