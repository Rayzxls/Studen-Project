import { NextResponse } from "next/server";
import { assertRewardRead } from "@/lib/reward/images";
import { assert, requireAuth } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { isPublished } from "@/lib/publishing/visibility";
import { Forbidden, NotFound, errorResponse } from "@/lib/errors";
import { getModerationRestriction } from "@/lib/moderation/queries";
import { resolveFileDisposition } from "@/lib/storage/delivery";
import {
  buildContentDisposition,
  type FileOwnerTypeLiteral,
} from "@/lib/storage/keys";
import {
  isLocalStorageFallbackEnabled,
  readLocalObject,
} from "@/lib/storage/local-dev";
import { signDownloadUrl, SIGNED_URL_TTL_SEC } from "@/lib/storage/sign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteProps {
  params: Promise<{ fileId: string }>;
}

export async function GET(req: Request, { params }: RouteProps) {
  try {
    const { fileId } = await params;
    const file = await db.fileAttachment.findFirst({
      where: { id: fileId, deletedAt: null },
      select: {
        id: true,
        r2Key: true,
        ownerType: true,
        ownerId: true,
        originalFilename: true,
        mimeType: true,
      },
    });
    if (!file) throw new NotFound("file_not_found");

    const session = await requireAuth();
    await assertCanReadFile(file, session.user);
    const restriction = await getModerationRestriction(
      "FILE_ATTACHMENT",
      file.id
    );
    if (restriction && session.user.role !== "ADMIN") {
      throw new Forbidden("file_temporarily_restricted");
    }

    const forceDownload = new URL(req.url).searchParams.get("download") === "1";
    const disposition = buildContentDisposition({
      filename: file.originalFilename,
      disposition: resolveFileDisposition(file.mimeType, forceDownload),
    });

    if (isLocalStorageFallbackEnabled()) {
      const bytes = await readLocalObject(file.r2Key);
      return new NextResponse(new Uint8Array(bytes), {
        headers: {
          "content-type": file.mimeType,
          "content-length": String(bytes.length),
          "content-disposition": disposition,
          "cache-control": "private, no-store",
        },
      });
    }

    const signedUrl = await signDownloadUrl({
      permanentKey: file.r2Key,
      contentDisposition: disposition,
    });
    const res = NextResponse.redirect(signedUrl);
    res.headers.set(
      "cache-control",
      file.ownerType === "COURSE_REWARD_TIER"
        ? "private, no-store"
        : `private, max-age=${SIGNED_URL_TTL_SEC}`
    );
    return res;
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}

async function assertCanReadFile(
  {
    id,
    ownerType,
    ownerId,
  }: {
    id: string;
    ownerType: FileOwnerTypeLiteral;
    ownerId: string;
  },
  actor: { id: string; role: "ADMIN" | "TEACHER" | "STUDENT" }
): Promise<void> {
  if (ownerType === "COURSE_REWARD_TIER") {
    await assertRewardRead(ownerId, id, actor);
    return;
  }
  if (ownerType === "SUBMISSION") {
    await assert.canViewSubmission(ownerId);
    return;
  }
  if (ownerType === "ASSIGNMENT") {
    const row = await db.assignment.findUnique({
      where: { id: ownerId, cancelledAt: null, deletedAt: null },
      select: {
        fileAttachmentIds: true,
        courseOfferingId: true,
        publishAt: true,
        draftedAt: true,
        course: { select: { teacherId: true } },
      },
    });
    if (!row) throw new NotFound("assignment_not_found");
    assertPublishedForReader(
      row,
      row.course.teacherId,
      actor,
      "assignment_not_found"
    );
    await assertCanReadCourseFile(
      row.courseOfferingId,
      row.course.teacherId,
      actor,
      {
        assignmentId: ownerId,
        publishAt: row.publishAt,
        attached:
          Array.isArray(row.fileAttachmentIds) &&
          row.fileAttachmentIds.includes(id),
      }
    );
    return;
  }
  if (ownerType === "MATERIAL") {
    const row = await db.material.findUnique({
      where: { id: ownerId, deletedAt: null },
      select: {
        courseOfferingId: true,
        publishAt: true,
        draftedAt: true,
        course: { select: { teacherId: true } },
      },
    });
    if (!row) throw new NotFound("material_not_found");
    assertPublishedForReader(
      row,
      row.course.teacherId,
      actor,
      "material_not_found"
    );
    await assertCanReadCourseFile(
      row.courseOfferingId,
      row.course.teacherId,
      actor
    );
    return;
  }
  if (ownerType === "ANNOUNCEMENT") {
    const row = await db.announcement.findUnique({
      where: { id: ownerId, deletedAt: null },
      select: {
        courseOfferingId: true,
        publishAt: true,
        draftedAt: true,
        course: { select: { teacherId: true } },
      },
    });
    if (!row) throw new NotFound("announcement_not_found");
    assertPublishedForReader(
      row,
      row.course.teacherId,
      actor,
      "announcement_not_found"
    );
    await assertCanReadCourseFile(
      row.courseOfferingId,
      row.course.teacherId,
      actor
    );
    return;
  }
  if (ownerType === "QUIZ") {
    const row = await db.quiz.findUnique({
      where: { id: ownerId },
      select: {
        courseOfferingId: true,
        status: true,
        opensAt: true,
        cancelledAt: true,
        archivedAt: true,
        course: { select: { teacherId: true } },
      },
    });
    if (!row) throw new NotFound("quiz_not_found");
    await assertCanReadQuizFile(row, actor);
    return;
  }
  if (ownerType === "QUIZ_QUESTION") {
    const row = await db.quizQuestion.findUnique({
      where: { id: ownerId },
      select: {
        quiz: {
          select: {
            courseOfferingId: true,
            status: true,
            opensAt: true,
            cancelledAt: true,
            archivedAt: true,
            course: { select: { teacherId: true } },
          },
        },
      },
    });
    if (!row) throw new NotFound("quiz_question_not_found");
    await assertCanReadQuizFile(row.quiz, actor);
    return;
  }
  if (ownerType === "QUIZ_OPTION") {
    const row = await db.quizOption.findUnique({
      where: { id: ownerId },
      select: {
        question: {
          select: {
            quiz: {
              select: {
                courseOfferingId: true,
                status: true,
                opensAt: true,
                cancelledAt: true,
                archivedAt: true,
                course: { select: { teacherId: true } },
              },
            },
          },
        },
      },
    });
    if (!row) throw new NotFound("quiz_option_not_found");
    await assertCanReadQuizFile(row.question.quiz, actor);
    return;
  }
  throw new Forbidden("file_owner_type_not_readable");
}

async function assertCanReadQuizFile(
  quiz: {
    courseOfferingId: string;
    status: "DRAFT" | "OPEN" | "CLOSED";
    opensAt: Date | null;
    cancelledAt: Date | null;
    archivedAt: Date | null;
    course: { teacherId: string };
  },
  actor: { id: string; role: "ADMIN" | "TEACHER" | "STUDENT" }
): Promise<void> {
  if (
    actor.role === "STUDENT" &&
    (quiz.status === "DRAFT" ||
      quiz.cancelledAt !== null ||
      quiz.archivedAt !== null ||
      (quiz.opensAt !== null && quiz.opensAt.getTime() > Date.now()))
  ) {
    throw new Forbidden("quiz_file_not_visible");
  }
  await assertCanReadCourseFile(
    quiz.courseOfferingId,
    quiz.course.teacherId,
    actor
  );
}

/**
 * Refuses a file hanging off content that has not published yet (ADR-0046).
 *
 * Without this the brief is hidden but its worksheet is not: an attachment id
 * is enough to fetch the file. Only the owning teacher, who can already see the
 * scheduled item, is let through — an Admin observer is not, matching how the
 * feed treats them.
 */
function assertPublishedForReader(
  row: { publishAt: Date | null },
  teacherId: string,
  actor: { id: string; role: "ADMIN" | "TEACHER" | "STUDENT" },
  notFoundCode: string
): void {
  if (isPublished(row)) return;
  if (actor.role === "TEACHER" && actor.id === teacherId) return;
  throw new NotFound(notFoundCode);
}

async function assertCanReadCourseFile(
  courseOfferingId: string,
  teacherId: string,
  actor: { id: string; role: "ADMIN" | "TEACHER" | "STUDENT" },
  worksheet?: {
    assignmentId: string;
    publishAt: Date | null;
    attached: boolean;
  }
): Promise<void> {
  if (actor.role === "ADMIN") return;
  if (actor.role === "TEACHER" && actor.id === teacherId) return;
  if (actor.role === "STUDENT") {
    const enrollment = await db.enrollment.findUnique({
      where: {
        studentId_courseOfferingId: {
          studentId: actor.id,
          courseOfferingId,
        },
      },
      select: { removedAt: true, course: { select: { archivedAt: true } } },
    });
    if (enrollment?.removedAt !== null) throw new Forbidden();
    const { archivedAt } = enrollment.course;
    if (!archivedAt) return;

    // Only assignment history is readable, frozen at the course's archive time.
    if (!worksheet) throw new Forbidden();
    if (
      !worksheet.attached ||
      !isPublished(worksheet, archivedAt) ||
      (await getModerationRestriction("ASSIGNMENT", worksheet.assignmentId))
    ) {
      throw new NotFound("assignment_not_found");
    }
    return;
  }
  throw new Forbidden();
}
