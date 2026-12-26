import { EditScoreItemDialog } from "@/components/scoring/edit-score-item-dialog";
import { COURSE_SCORE_LIMIT } from "@/lib/scoring/constants";
import { GradeWorkspace } from "@/components/scoring/grade-workspace";
import {
  gradeState,
  awaitingPolicy,
  formerScoreTotals,
  gradesEnabled,
  fingerprint,
} from "@/lib/scoring/grade-service";
import { saveGrade } from "./grade-actions";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  Users,
  ClipboardCheck,
  ChevronRight,
  BookOpen,
  Download,
  FileText,
  PencilLine,
} from "lucide-react";
import { requireRole } from "@/lib/auth/guards";
import { getCourseOfferingForTeacher } from "@/lib/course/queries";
import { db } from "@/lib/db/client";
import { gradeForCourseOffering, scoreTotal } from "@/lib/scoring/calc";
import { formatPercent } from "@/lib/scoring/format";
import { CourseShell } from "@/components/course/course-shell";
import {
  ScoreOverview,
  ReviewNotice,
} from "@/components/scoring/score-overview";
import { PublishScoreItemDialog } from "@/components/scoring/publish-score-item-dialog";
import { DeleteScoreItemDialog } from "@/components/scoring/delete-score-item-dialog";
import { teacherCourseTabs } from "../_tabs";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}

export default async function ScoresListPage({
  params,
  searchParams,
}: PageProps) {
  let session;
  try {
    session = await requireRole(["TEACHER"]);
  } catch {
    redirect("/dashboard");
  }

  const { id } = await params;
  const course = await getCourseOfferingForTeacher(id, session.user.id);
  if (!course) notFound();

  const [items, enrollments, activeMemberCount] = await Promise.all([
    db.scoreItem.findMany({
      where: {
        courseOfferingId: id,
        OR: [
          { assignment: null },
          { assignment: { deletedAt: null, cancelledAt: null } },
        ],
      },
      select: {
        id: true,
        name: true,
        fullScore: true,
        source: true,
        position: true,
        publishedAt: true,
        assignment: { select: { id: true } },
        _count: { select: { entries: true } },
      },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    }),
    db.enrollment.findMany({
      where: {
        courseOfferingId: id,
        OR: [
          { removedAt: null },
          { scoreEntries: { some: { scoreItem: { courseOfferingId: id } } } },
        ],
      },
      select: {
        id: true,
        removedAt: true,
        student: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
        scoreEntries: {
          where: { scoreItem: { courseOfferingId: id } },
          select: { scoreItemId: true, value: true },
        },
      },
      orderBy: [
        { student: { firstName: "asc" } },
        { student: { lastName: "asc" } },
      ],
    }),
    db.enrollment.count({
      where: { courseOfferingId: id, removedAt: null },
    }),
  ]);

  const publishedItems = items.filter((item) => item.publishedAt !== null);
  const state = gradesEnabled() ? await gradeState(db, id) : null;
  if ((await searchParams).view === "grades") {
    const included = new Set(publishedItems.map((item) => item.id));
    const token = state
      ? fingerprint(id, state.version, {
          items,
          rows: enrollments
            .filter((r) => !r.removedAt)
            .map((r) => ({
              enrollmentId: r.id,
              removedAt: null,
              entries: r.scoreEntries.filter((e) =>
                included.has(e.scoreItemId)
              ),
            })),
        })
      : "";
    return (
      <CourseShell
        session={session}
        course={course}
        eyebrow="รายวิชาที่สอน"
        backHref="/teacher/courses"
        tabs={teacherCourseTabs(id)}
      >
        <Link
          href={`/teacher/courses/${id}/scores`}
          className="mb-3 inline-block text-sm text-blue-700 hover:underline"
        >
          ← กลับหน้าคะแนน
        </Link>
        {state && (
          <ReviewNotice
            courseId={id}
            needsPolicy={state.needsPolicy}
            count={state.pending.length}
          />
        )}
        <GradeWorkspace
          key={id + token}
          live={
            state
              ? { ...state, token, save: saveGrade.bind(null, id) }
              : undefined
          }
          board={{
            items: items.map(({ id, name, fullScore, publishedAt }) => ({
              id,
              name,
              fullScore,
              publishedAt,
            })),
            rows: enrollments
              .filter((row) => row.removedAt === null)
              .map((row) => ({
                enrollmentId: row.id,
                removedAt: null,
                name: [row.student.firstName, row.student.lastName]
                  .join(" ")
                  .trim(),
                entries: row.scoreEntries.filter((entry) =>
                  included.has(entry.scoreItemId)
                ),
              })),
          }}
        />
      </CourseShell>
    );
  }
  const fullScoreSum = items.reduce((acc, item) => acc + item.fullScore, 0);
  const remaining = Math.max(0, COURSE_SCORE_LIMIT - fullScoreSum);
  const publishedFullScore = publishedItems.reduce(
    (sum, item) => sum + Math.max(0, item.fullScore),
    0
  );
  const columns = [
    ...publishedItems,
    ...items.filter((item) => !item.publishedAt),
  ];
  return (
    <CourseShell
      session={session}
      course={course}
      eyebrow="รายวิชาที่สอน"
      backHref="/teacher/courses"
      tabs={teacherCourseTabs(id)}
    >
      <div className="space-y-4">
        <ScoreOverview
          courseId={id}
          total={fullScoreSum}
          published={publishedFullScore}
          count={items.length}
          postedCount={publishedItems.length}
          remaining={remaining}
          students={activeMemberCount}
        />
        {state && (
          <ReviewNotice
            courseId={id}
            needsPolicy={state.needsPolicy}
            count={state.pending.length}
          />
        )}
        <section className="card-flat min-w-0 border border-hairline p-4 sm:px-6 sm:pb-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h3 className="flex items-center gap-2 text-lg font-semibold">
              <Users size={18} aria-hidden className="text-blue-700" />
              คะแนนรายคน
            </h3>
            <div className="flex flex-wrap gap-2 text-sm font-medium text-ink-soft">
              {state && (
                <Link
                  href={`/teacher/courses/${id}/scores/report`}
                  prefetch={false}
                  className="flex min-h-11 items-center gap-2 rounded-xl px-3 transition-colors hover:bg-bg hover:text-blue-700"
                >
                  <FileText size={16} aria-hidden />
                  รายงาน PDF
                </Link>
              )}
              <a
                href={`/teacher/courses/${id}/scores/export`}
                className="flex min-h-11 items-center gap-2 rounded-xl px-3 transition-colors hover:bg-bg hover:text-blue-700"
              >
                <Download size={16} aria-hidden />
                ดาวน์โหลด CSV
              </a>
            </div>
          </div>
          {items.length === 0 ? (
            <EmptyState />
          ) : enrollments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-black/15 p-8 text-center text-sm text-ink-soft">
              ยังไม่มีนักเรียนให้แสดงคะแนน
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-label="ตารางคะแนนรายคน เลื่อนเพื่อดูรายการคะแนน"
              className="overflow-x-auto rounded-xl border border-hairline focus-visible:outline-2 focus-visible:outline-blue-700"
            >
              <table className="w-full border-collapse text-center text-sm tabular-nums max-sm:block">
                <thead className="bg-bg/70 text-ink-soft max-sm:sr-only">
                  <tr>
                    <th
                      scope="col"
                      className="sticky left-0 z-10 w-44 min-w-32 bg-bg px-3 py-4 text-left font-medium sm:min-w-44"
                    >
                      นักเรียน
                    </th>
                    <th
                      scope="col"
                      className="min-w-20 px-2 font-medium text-blue-700"
                    >
                      รวม
                    </th>
                    <th scope="col" className="min-w-20 px-2 font-medium">
                      ร้อยละ
                    </th>
                    <th scope="col" className="min-w-20 px-2 font-medium">
                      เกรด
                    </th>
                    {columns.map((item) => (
                      <th
                        key={item.id}
                        scope="col"
                        className="min-w-32 border-l border-hairline px-2 py-3 align-bottom font-medium"
                      >
                        <Link
                          href={scoreItemTarget(id, item).href}
                          className="mx-auto flex min-h-11 max-w-48 flex-col justify-end gap-1 text-ink hover:text-blue-700 hover:underline"
                        >
                          <span className="text-xs font-normal text-ink-soft">
                            {scoreItemKindLabel(item)}
                          </span>
                          <span className="[overflow-wrap:anywhere]">
                            {item.name}
                          </span>
                        </Link>
                        <span
                          className={
                            "mt-1 inline-flex rounded-md px-2 py-1 text-xs " +
                            (item.publishedAt
                              ? "bg-blue-50 text-blue-700"
                              : "bg-orange-50 text-orange-700")
                          }
                        >
                          {item.publishedAt ? "เผยแพร่" : "ร่าง"} · เต็ม{" "}
                          {item.fullScore}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="max-sm:block">
                  {enrollments.map((enrollment) => {
                    const entries = enrollment.scoreEntries.map((entry) => ({
                      scoreItemId: entry.scoreItemId,
                      value: entry.value,
                    }));
                    const entryByItem = new Map(
                      entries.map((entry) => [entry.scoreItemId, entry.value])
                    );
                    const scoreSum = publishedItems.reduce((sum, item) => {
                      if (item.fullScore <= 0) return sum;
                      return sum + (entryByItem.get(item.id) ?? 0);
                    }, 0);
                    const frozen = formerScoreTotals(state, enrollment);
                    const percent =
                      frozen === undefined
                        ? scoreTotal(items, entries)
                        : frozen
                          ? (frozen.earned * 100) / frozen.possible
                          : null;
                    const grade = state
                      ? { grade: state.published?.get(enrollment.id) ?? null }
                      : gradeForCourseOffering(items, entries);

                    return (
                      <tr
                        key={enrollment.id}
                        className="group border-t border-hairline hover:bg-bg/60 max-sm:grid max-sm:grid-cols-3 max-sm:items-center max-sm:gap-y-2 max-sm:p-3"
                      >
                        <th
                          scope="row"
                          className="sm:sticky left-0 z-10 bg-surface sm:px-3 sm:py-4 max-sm:col-span-full text-left font-normal [overflow-wrap:anywhere] group-hover:bg-bg"
                        >
                          <p className="font-medium text-black">
                            {enrollment.student.firstName}{" "}
                            {enrollment.student.lastName}
                          </p>
                          {enrollment.removedAt && (
                            <p className="mt-0.5 text-xs text-ink-soft">
                              ออกจากรายวิชาแล้ว
                            </p>
                          )}
                        </th>
                        <td className="bg-blue-50 px-2 font-semibold text-blue-700 max-sm:rounded-md max-sm:py-1">
                          <span className="block text-xs sm:hidden">รวม</span>
                          {frozen === null
                            ? "—"
                            : `${frozen?.earned ?? scoreSum}/${frozen?.possible ?? publishedFullScore}`}
                        </td>
                        <td className="px-2 font-medium">
                          <span className="block text-xs sm:hidden">
                            ร้อยละ
                          </span>
                          {percent === null ? "—" : formatPercent(percent)}
                        </td>
                        <td className="px-2 font-semibold text-blue-700">
                          <span className="block text-xs sm:hidden">เกรด</span>
                          {awaitingPolicy(state, enrollment) ? (
                            "รอครูยืนยันเกณฑ์"
                          ) : state?.published &&
                            state.pending.includes(enrollment.id) ? (
                            "อยู่ระหว่างตรวจสอบ"
                          ) : grade.grade === null ? (
                            state && !state.published ? (
                              <span className="text-xs font-normal text-ink-soft">
                                ยังไม่ประกาศ
                              </span>
                            ) : (
                              "—"
                            )
                          ) : (
                            grade.grade.toFixed(1)
                          )}
                        </td>
                        {columns.map((item) => (
                          <td
                            key={item.id}
                            className={
                              "max-sm:col-span-full max-sm:flex max-sm:justify-between max-sm:items-center max-sm:gap-3 max-sm:border-t sm:border-l border-hairline px-2 sm:py-3 " +
                              (item.publishedAt
                                ? "font-medium"
                                : "bg-bg/40 text-ink-soft")
                            }
                          >
                            <Link
                              className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-left text-xs [overflow-wrap:anywhere] sm:hidden"
                              href={scoreItemTarget(id, item).href}
                            >
                              <span className="text-sm text-ink">
                                {item.name}
                              </span>
                              <span
                                className={
                                  item.publishedAt
                                    ? "text-blue-700"
                                    : "text-orange-700"
                                }
                              >
                                {item.publishedAt ? "เผยแพร่แล้ว" : "ฉบับร่าง"}{" "}
                                · เต็ม {item.fullScore}
                              </span>
                            </Link>
                            {entryByItem.get(item.id) ?? (
                              <span
                                aria-label="ยังไม่กรอก"
                                className="text-ink-soft"
                              >
                                —
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {items.length > 0 && (
          <section className="card-flat border border-hairline p-4 sm:p-6">
            <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-ink">
              <FileText className="h-4 w-4 text-blue-600" />
              รายการคะแนนทั้งหมด{" "}
              <span className="rounded-md bg-bg px-2 py-0.5 text-sm font-medium text-ink-soft">
                {items.length}
              </span>
            </h2>
            <ul className="divide-y divide-hairline">
              {items.map((item) => {
                const published = item.publishedAt !== null;
                const target = scoreItemTarget(id, item);
                const isAssignmentLinked = item.source === "ASSIGNMENT_LINKED";
                const isQuizLinked = item.source === "QUIZ_LINKED";
                const KindIcon = isQuizLinked
                  ? BookOpen
                  : isAssignmentLinked
                    ? ClipboardCheck
                    : PencilLine;
                return (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center gap-2 py-2"
                  >
                    <Link
                      href={target.href}
                      className="flex min-w-0 basis-full sm:flex-1 items-center justify-between gap-3 rounded-lg px-1 py-2 transition-colors hover:bg-slate-50/60"
                    >
                      <span
                        className={
                          "hidden size-10 shrink-0 place-items-center rounded-xl sm:grid " +
                          (published
                            ? "bg-blue-50 text-blue-700"
                            : "bg-bg text-ink-soft")
                        }
                      >
                        <KindIcon size={20} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium [overflow-wrap:anywhere]">
                          {item.name}
                        </p>
                        <p className="mt-1 text-xs text-ink-soft">
                          {scoreItemKindLabel(item)} · เต็ม {item.fullScore}{" "}
                          คะแนน · บันทึกแล้ว{" "}
                          {item._count.entries.toLocaleString("th-TH")} รายการ
                        </p>
                      </div>
                      <span
                        className={
                          "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium " +
                          (published
                            ? "bg-blue-50 text-blue-700"
                            : "bg-orange-50 text-orange-700")
                        }
                      >
                        <span className="size-1.5 rounded-full bg-current" />
                        {published ? "เผยแพร่แล้ว" : "ฉบับร่าง"}
                      </span>
                      <span className="hidden shrink-0 items-center justify-end gap-1 text-sm font-medium text-blue-700 lg:flex lg:min-w-28">
                        {target.actionLabel}
                        <ChevronRight size={16} aria-hidden />
                      </span>
                      <span className="sr-only lg:hidden">
                        {target.actionLabel}
                      </span>
                    </Link>
                    <div className="flex flex-wrap items-center gap-1 sm:min-w-64 sm:justify-end [&>button]:min-h-11 [&>button]:min-w-11 [&>button]:cursor-pointer">
                      {!isQuizLinked && (
                        <EditScoreItemDialog
                          remaining={remaining}
                          key={JSON.stringify([
                            item.name,
                            item.fullScore,
                            published,
                          ])}
                          courseId={id}
                          scoreItemId={item.id}
                          name={item.name}
                          fullScore={item.fullScore}
                          published={published}
                        />
                      )}
                      {!published && !isQuizLinked && (
                        <PublishScoreItemDialog
                          courseId={id}
                          scoreItemId={item.id}
                          scoreItemName={item.name}
                          fullScore={item.fullScore}
                          entriesCount={item._count.entries}
                          activeMemberCount={activeMemberCount}
                        />
                      )}
                      {!isQuizLinked && (
                        <DeleteScoreItemDialog
                          courseId={id}
                          scoreItemId={item.id}
                          scoreItemName={item.name}
                          isPublished={published}
                          entriesCount={item._count.entries}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </CourseShell>
  );
}

type ScoreItemListItem = {
  id: string;
  source: "MANUAL" | "ASSIGNMENT_LINKED" | "QUIZ_LINKED";
  assignment: { id: string } | null;
};

function scoreItemKindLabel(item: ScoreItemListItem): string {
  if (item.source === "QUIZ_LINKED") return "แบบทดสอบ";
  return item.source === "ASSIGNMENT_LINKED" ? "งานส่ง" : "คะแนนครูกรอกเอง";
}

function scoreItemTarget(courseId: string, item: ScoreItemListItem) {
  if (item.source === "QUIZ_LINKED") {
    return {
      href: `/teacher/courses/${courseId}/lessons`,
      actionLabel: "ไปที่บทเรียน",
    };
  }
  if (item.source === "ASSIGNMENT_LINKED" && item.assignment) {
    return {
      href: `/teacher/courses/${courseId}/assignments/${item.assignment.id}`,
      actionLabel: "ไปตรวจงาน",
    };
  }

  return {
    href: `/teacher/courses/${courseId}/scores/${item.id}`,
    actionLabel: "กรอกคะแนน",
  };
}

function EmptyState() {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center">
      <p className="text-sm text-ink-soft">ยังไม่มีรายการคะแนน</p>
      <p className="mt-1 text-xs text-ink-soft">
        กด &ldquo;เพิ่มรายการคะแนน&rdquo; ด้านบนเพื่อสร้างช่องคะแนนแรก
      </p>
    </div>
  );
}
