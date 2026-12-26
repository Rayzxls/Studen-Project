import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { previewReview } from "@/lib/scoring/legacy-review";
import { ReviewForm } from "./review-form";
export default async function GradeReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = (await requireRole(["TEACHER"])).user.id;
  const view = await previewReview(db, id, actor).catch((e: unknown) => {
    if (e instanceof Error && e.message === "not_imported") return null;
    if (e instanceof Error && ["disabled", "denied"].includes(e.message))
      notFound();
    throw e;
  });
  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-8 text-ink sm:px-8">
      <Link
        href={
          view?.archived || !view
            ? "/teacher/courses/archived"
            : `/teacher/courses/${id}/scores`
        }
        className="text-sm text-blue-700 hover:underline"
      >
        ← {view?.archived || !view ? "กลับวิชาที่เก็บถาวร" : "กลับสมุดคะแนน"}
      </Link>
      <h1 className="text-2xl font-bold">ตรวจสอบผลการเรียน</h1>
      {view ? (
        <ReviewForm key={id} courseId={id} initial={view} />
      ) : (
        <p>รายวิชานี้ไม่มีข้อมูลที่ต้องตรวจสอบ</p>
      )}
    </main>
  );
}
