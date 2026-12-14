import Link from "next/link";
import { Archive, ChevronLeft, ChevronRight, FileText } from "lucide-react";
import { db } from "@/lib/db/client";
import { getModerationRestrictions } from "@/lib/moderation/queries";
import {
  studentAssignment,
  activeAssignment,
} from "@/lib/publishing/visibility";

type Role = "teacher" | "student";

export function ArchivedWorkLink({
  role,
  courseId,
}: {
  role: Role;
  courseId: string;
}) {
  return (
    <Link
      href={`/${role}/courses/${courseId}/assignments`}
      className="btn-secondary mt-4 inline-flex min-h-11 items-center gap-2"
    >
      <FileText className="h-4 w-4" aria-hidden="true" /> ดูงานย้อนหลัง
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}

export function ArchiveNotice() {
  return (
    <div className="my-4 flex items-center gap-2 rounded-xl bg-hairline/60 px-4 py-3 text-sm font-medium text-ink">
      <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
      วิชานี้เก็บถาวรแล้ว · อ่านอย่างเดียว
    </div>
  );
}

// Both route handlers verify ownership or an active enrollment first.
export async function ArchivedAssignments({
  role,
  course,
}: {
  role: Role;
  course: { id: string; name: string; archivedAt: Date };
}) {
  const rows = await db.assignment.findMany({
    where: {
      courseOfferingId: course.id,
      ...(role === "student"
        ? studentAssignment(course.archivedAt)
        : activeAssignment),
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      dueAt: true,
      scoreItem: { select: { fullScore: true } },
    },
  });
  const restricted = await getModerationRestrictions(
    rows.map(({ id }) => ({ targetType: "ASSIGNMENT", targetId: id }))
  );
  const visible = rows.filter(({ id }) => !restricted.has("ASSIGNMENT:" + id));
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <Link
        className="inline-flex min-h-11 items-center gap-1 text-sm text-ink-soft hover:underline"
        href={`/${role}/courses/archived`}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />{" "}
        กลับไปยังวิชาที่เก็บถาวร
      </Link>
      <h1 className="mt-4 break-words text-2xl font-semibold text-ink">
        {course.name}
      </h1>
      <ArchiveNotice />
      <h2 className="mb-3 mt-6 text-lg font-semibold text-ink">
        งานย้อนหลัง ({visible.length})
      </h2>
      {!visible.length && (
        <p className="card p-5 text-ink-soft">ไม่มีงานย้อนหลังในวิชานี้</p>
      )}
      <ul className="space-y-3">
        {visible.map((row) => (
          <li key={row.id}>
            <Link
              className="card flex items-center gap-3 p-4 transition-colors hover:bg-hairline/50 focus-visible:ring-2 focus-visible:ring-blue-500"
              href={`/${role}/courses/${course.id}/assignments/${row.id}`}
            >
              <FileText
                className="h-5 w-5 shrink-0 text-ink-soft"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-ink">{row.title}</p>
                <p className="mt-1 text-sm text-ink-soft">
                  {row.dueAt
                    ? "กำหนดส่ง " +
                      row.dueAt.toLocaleDateString("th-TH", {
                        timeZone: "Asia/Bangkok",
                      })
                    : "ไม่มีกำหนดส่ง"}
                  {row.scoreItem &&
                    " · เต็ม " + row.scoreItem.fullScore + " คะแนน"}
                </p>
              </div>
              <ChevronRight
                className="h-5 w-5 shrink-0 text-ink-soft"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
