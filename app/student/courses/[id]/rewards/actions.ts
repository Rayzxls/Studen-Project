"use server";

import { scheduleRewardNotices } from "@/lib/reward/schedule-notices";
import { revalidatePath } from "next/cache";

import { requireRole } from "@/lib/auth/guards";
import { HttpError, ValidationError } from "@/lib/errors";
import {
  claimHighestEligibleCourseReward,
  resolveCourseRewardClaim,
} from "@/lib/reward/course-milestones";

export type ClaimCourseRewardState = {
  ok?: boolean;
  error?: string;
};

export async function claimCourseRewardAction(
  _previous: ClaimCourseRewardState,
  formData: FormData
): Promise<ClaimCourseRewardState> {
  const session = await requireRole(["STUDENT"]);
  const courseId = String(formData.get("courseId") ?? "");
  const enrollmentId = String(formData.get("enrollmentId") ?? "");
  const expectedTierId = String(formData.get("tierId") ?? "");
  const expectedVersion = Number(formData.get("version"));
  if (
    !courseId ||
    !enrollmentId ||
    !expectedTierId ||
    !Number.isInteger(expectedVersion) ||
    expectedVersion < 1
  )
    return { error: "กรุณาโหลดหน้าใหม่เพื่อตรวจสอบสิทธิ์" };

  try {
    await claimHighestEligibleCourseReward({
      commandId: String(formData.get("commandId") ?? ""),
      expectedTierId,
      expectedVersion,
      expectedCourseId: courseId,
      enrollmentId,
      ctx: { actorUserId: session.user.id },
    });
  } catch (error) {
    if (error instanceof ValidationError) return { error: error.message };
    if (error instanceof HttpError) {
      const messages: Record<string, string> = {
        course_reward_milestone_mutations_disabled:
          "ระบบรับรางวัลจากคะแนนยังไม่เปิดใช้งาน",
        course_reward_claim_changed: "สถานะคำขอเปลี่ยนแล้ว กรุณาโหลดหน้าใหม่",
        course_archived: "วิชานี้ถูกเก็บถาวรแล้ว",
        course_reward_no_published_score: "ยังไม่มีคะแนนที่ครูประกาศ",
        course_reward_unpublished: "ยังไม่มีคะแนนที่ครูประกาศ",
        course_reward_tier_changed:
          "สิทธิ์หรือเกณฑ์เปลี่ยนแล้ว กรุณาโหลดหน้าใหม่ก่อนยืนยัน",
        course_reward_over_budget: "คะแนนเต็มของวิชาเกิน 100 กรุณารอครูตรวจสอบ",
        course_reward_legacy_tiers: "กรุณารอครูยืนยันเกณฑ์คะแนนสะสม",
        course_reward_legacy_review: "กรุณารอครูตรวจประวัติการมอบรางวัลเดิม",
        course_reward_no_eligible_tier: "ยังไม่มีรางวัลใหม่ที่รับได้",
        course_reward_enrollment_removed: "คุณไม่ได้อยู่ในรายวิชานี้แล้ว",
      };
      return { error: messages[error.code] ?? error.message };
    }
    throw error;
  }

  revalidatePath(`/student/courses/${courseId}/rewards`);
  scheduleRewardNotices(courseId);
  revalidatePath(`/teacher/courses/${courseId}/rewards`);
  return { ok: true };
}

export async function changeCourseRewardAction(
  _: ClaimCourseRewardState,
  form: FormData
): Promise<ClaimCourseRewardState> {
  const session = await requireRole(["STUDENT"]);
  const courseId = String(form.get("courseId") ?? "");
  const claimId = String(form.get("claimId") ?? "");
  const outcome = form.get("outcome");
  const version = String(form.get("rowVersion") ?? "");
  if (
    !courseId ||
    !claimId ||
    !/^\d+$/.test(version) ||
    form.get("confirm") !== "yes" ||
    (outcome !== "CANCELLED" && outcome !== "REPLACED")
  )
    return { error: "กรุณาตรวจข้อมูลและยืนยันอีกครั้ง" };
  try {
    await resolveCourseRewardClaim({
      claimId,
      expectedVersion: Number(version),
      expectedCourseId: courseId,
      outcome,
      commandId: String(form.get("commandId") ?? ""),
      expectedTierId:
        outcome === "REPLACED" ? String(form.get("tierId") ?? "") : undefined,
      expectedTierVersion:
        outcome === "REPLACED" ? Number(form.get("version")) : undefined,
      ctx: { actorUserId: session.user.id },
    });
  } catch (error) {
    if (error instanceof HttpError)
      return {
        error:
          "ไม่สามารถเปลี่ยนคำขอได้ กรุณาโหลดหน้าใหม่เพื่อตรวจคะแนนและสถานะล่าสุด",
      };
    throw error;
  }
  revalidatePath(`/student/courses/${courseId}/rewards`);
  scheduleRewardNotices(courseId);
  revalidatePath(`/teacher/courses/${courseId}/rewards`);
  return { ok: true };
}
