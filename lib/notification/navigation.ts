/**
 * Bell-row href resolver — Phase 7 · P7-5
 *
 * Pure (no I/O, no async). Given a notification's metadata + role +
 * payload snapshot, returns the URL the bell should navigate to on
 * click.
 *
 * Resolution policy (Q5 lock):
 *  - Deep link when the snapshot carries enough to address the entity
 *    (SCORE_ITEM_PUBLISHED → scores tab; ASSIGNMENT_POSTED →
 *    assignment detail since sourceEntityId IS the assignment id).
 *  - When Lesson Workspace is enabled and the immutable notification
 *    snapshot includes a Lesson id, open the content checkpoint inside
 *    that Lesson. Legacy rows and a disabled flag keep their direct entity URL.
 *  - Fall back to course root (or a tab one level up) only when the snapshot
 *    lacks enough addressing data.
 *
 * Fallback strategy = better than a broken deep-link: the user still
 * lands in the relevant course and can navigate one step further.
 *
 */

import type { NotificationKind, Role } from "@prisma/client";

const DASHBOARD = "/dashboard";

/** Safely extract a string field from an unknown JSON payload. */
function payloadString(payload: unknown, key: string): string | null {
  if (payload && typeof payload === "object" && key in payload) {
    const v = (payload as Record<string, unknown>)[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return null;
}

export interface ResolveNotificationHrefArgs {
  kind: NotificationKind;
  role: Role;
  courseOfferingId: string | null;
  sourceEntityId: string;
  payload: unknown;
  lessonWorkspaceEnabled?: boolean;
}

export interface ResolveNotificationDestinationLabelArgs {
  kind: NotificationKind;
  role: Role;
  payload: unknown;
}

/** Human-facing action label shown on every notification row. */
export function resolveNotificationDestinationLabel(
  args: ResolveNotificationDestinationLabelArgs
): string {
  if (args.role === "ADMIN") return "เปิดแดชบอร์ด";

  switch (args.kind) {
    case "COURSE_REWARD":
      return args.role === "TEACHER" ? "ดูคำขอรับรางวัล" : "ดูรางวัลของฉัน";
    case "GRADE_PUBLISHED":
    case "GRADE_CHANGED":
    case "GRADE_WITHDRAWN":
    case "SCORE_ITEM_PUBLISHED":
    case "SCORE_ENTRY_EDITED":
      return "ดูคะแนน";
    case "ASSIGNMENT_POSTED":
    case "SUBMISSION_GRADED":
    case "SUBMISSION_RETURNED":
      return "ดูงาน";
    case "MATERIAL_POSTED":
      return "เปิดเอกสาร";
    case "ANNOUNCEMENT_POSTED":
      return "อ่านประกาศ";
    case "CLASS_CODE_JOINED":
      return args.role === "TEACHER" ? "ดูสมาชิก" : "เปิดวิชา";
    case "QUIZ_REOPENED":
    case "QUIZ_EXCEPTION_GRANTED":
      return "เปิดแบบทดสอบ";
    case "MEETING_ROOM_OPENED":
      // Into the course, not out to Meet: the room may already be closed by
      // the time this is tapped, and the join control is what knows.
      return "เข้าห้องเรียน";
    case "CHAT_MESSAGE":
      return "เปิดแชต";
    case "COMMENT_REPLIED": {
      switch (payloadString(args.payload, "entityKind")) {
        case "ASSIGNMENT":
        case "SUBMISSION":
          return "ดูงาน";
        case "MATERIAL":
          return "เปิดเอกสาร";
        case "ANNOUNCEMENT":
          return "อ่านประกาศ";
        default:
          return "เปิดวิชา";
      }
    }
  }
}

function lessonContentHref(args: {
  role: "STUDENT" | "TEACHER";
  courseOfferingId: string;
  lessonId: string | null;
  anchor: string;
  fallback: string;
  enabled: boolean;
}): string {
  if (!args.enabled || !args.lessonId) return args.fallback;
  const rolePath = args.role === "STUDENT" ? "student" : "teacher";
  return `/${rolePath}/courses/${args.courseOfferingId}/lessons/${args.lessonId}#${args.anchor}`;
}

export function resolveNotificationHref(
  args: ResolveNotificationHrefArgs
): string {
  const { kind, role, courseOfferingId, sourceEntityId } = args;
  const lessonId = payloadString(args.payload, "lessonId");
  const useLessonWorkspace = args.lessonWorkspaceEnabled === true;

  // A Course Channel returns to its course tab; a DM intentionally has no
  // course context and addresses only the guarded conversation route.
  if (kind === "CHAT_MESSAGE") {
    if (role === "ADMIN") return DASHBOARD;
    if (!courseOfferingId) return `/chat/${sourceEntityId}`;
    const rolePath = role === "TEACHER" ? "teacher" : "student";
    return `/${rolePath}/courses/${courseOfferingId}/chat`;
  }

  // Ultimate fallback when the course context is missing.
  if (!courseOfferingId) return DASHBOARD;

  if (role === "ADMIN") return DASHBOARD;

  if (kind === "COURSE_REWARD") {
    const rolePath = role === "TEACHER" ? "teacher" : "student";
    return `/${rolePath}/courses/${courseOfferingId}/rewards`;
  }

  if (role === "TEACHER") {
    switch (kind) {
      case "CLASS_CODE_JOINED":
        return `/teacher/courses/${courseOfferingId}/members`;
      case "QUIZ_REOPENED":
      case "QUIZ_EXCEPTION_GRANTED": {
        const quizId = payloadString(args.payload, "quizId") ?? sourceEntityId;
        return quizId
          ? `/teacher/courses/${courseOfferingId}/quizzes/${quizId}/results`
          : `/teacher/courses/${courseOfferingId}/quizzes`;
      }
      case "COMMENT_REPLIED": {
        // P9-1: payload now carries `entityOwnerId`. Teacher branches
        // deep-link to the teacher-side detail page for each entity.
        const entityKind = payloadString(args.payload, "entityKind");
        const entityOwnerId = payloadString(args.payload, "entityOwnerId");
        if (!entityOwnerId) return `/teacher/courses/${courseOfferingId}`;
        const submissionId = payloadString(args.payload, "submissionId");
        if (entityKind === "SUBMISSION" && submissionId)
          return `/teacher/courses/${courseOfferingId}/assignments/${entityOwnerId}?filter=all&sid=${encodeURIComponent(submissionId)}`;
        switch (entityKind) {
          case "ASSIGNMENT":
          case "SUBMISSION":
            return lessonContentHref({
              role: "TEACHER",
              courseOfferingId,
              lessonId,
              anchor: `assignment-${entityOwnerId}`,
              fallback: `/teacher/courses/${courseOfferingId}/assignments/${entityOwnerId}`,
              enabled: useLessonWorkspace,
            });
          case "MATERIAL":
            return lessonContentHref({
              role: "TEACHER",
              courseOfferingId,
              lessonId,
              anchor: `material-${entityOwnerId}`,
              fallback: `/teacher/courses/${courseOfferingId}/materials/${entityOwnerId}`,
              enabled: useLessonWorkspace,
            });
          case "ANNOUNCEMENT":
            return `/teacher/courses/${courseOfferingId}/announcements/${entityOwnerId}`;
          default:
            return `/teacher/courses/${courseOfferingId}`;
        }
      }
      default:
        return `/teacher/courses/${courseOfferingId}`;
    }
  }

  // STUDENT
  if (
    kind === "GRADE_CHANGED" ||
    kind === "GRADE_PUBLISHED" ||
    kind === "GRADE_WITHDRAWN"
  ) {
    const view = payloadString(args.payload, "gradeView");
    if (view === "active" || view === "archive")
      return "/student/terms?view=" + view;
  }
  switch (kind) {
    case "GRADE_PUBLISHED":
    case "GRADE_CHANGED":
    case "GRADE_WITHDRAWN":
    case "SCORE_ITEM_PUBLISHED":
    case "SCORE_ENTRY_EDITED":
      return `/student/courses/${courseOfferingId}/scores`;

    case "ASSIGNMENT_POSTED":
      // sourceEntityId IS the assignment id by construction (fan-out
      // passes assignment.id to sourceEntityId for this kind).
      return lessonContentHref({
        role: "STUDENT",
        courseOfferingId,
        lessonId,
        anchor: `assignment-${sourceEntityId}`,
        fallback: `/student/courses/${courseOfferingId}/assignments/${sourceEntityId}`,
        enabled: useLessonWorkspace,
      });

    case "SUBMISSION_GRADED":
    case "SUBMISSION_RETURNED": {
      // P9-1: payload now carries the parent `assignmentId`. Deep-link
      // to assignment detail; fall back to the assignments list for
      // legacy rows that pre-date the enrichment.
      const aid = payloadString(args.payload, "assignmentId");
      if (!aid) return `/student/courses/${courseOfferingId}/assignments`;
      return lessonContentHref({
        role: "STUDENT",
        courseOfferingId,
        lessonId,
        anchor: `assignment-${aid}`,
        fallback: `/student/courses/${courseOfferingId}/assignments/${aid}`,
        enabled: useLessonWorkspace,
      });
    }

    case "MATERIAL_POSTED": {
      // P7-8 student Material detail route is live now.
      return lessonContentHref({
        role: "STUDENT",
        courseOfferingId,
        lessonId,
        anchor: `material-${sourceEntityId}`,
        fallback: `/student/courses/${courseOfferingId}/materials/${sourceEntityId}`,
        enabled: useLessonWorkspace,
      });
    }

    case "ANNOUNCEMENT_POSTED": {
      return `/student/courses/${courseOfferingId}/announcements/${sourceEntityId}`;
    }

    case "MEETING_ROOM_OPENED": {
      // The course page, not the Meet link. By the time this is tapped the
      // room may be shut, and the join control is the thing that knows.
      return `/student/courses/${courseOfferingId}`;
    }

    case "COMMENT_REPLIED": {
      // P9-1: payload now carries `entityOwnerId` so we can route to the
      // commented entity. For SUBMISSION this is the parent
      // Assignment.id (set in lib/assignment/comment.ts).
      const entityKind = payloadString(args.payload, "entityKind");
      const entityOwnerId = payloadString(args.payload, "entityOwnerId");
      if (!entityOwnerId) return `/student/courses/${courseOfferingId}`;
      if (entityKind === "SUBMISSION")
        return `/student/courses/${courseOfferingId}/assignments/${entityOwnerId}`;
      switch (entityKind) {
        case "ASSIGNMENT":
          return lessonContentHref({
            role: "STUDENT",
            courseOfferingId,
            lessonId,
            anchor: `assignment-${entityOwnerId}`,
            fallback: `/student/courses/${courseOfferingId}/assignments/${entityOwnerId}`,
            enabled: useLessonWorkspace,
          });
        case "MATERIAL":
          return lessonContentHref({
            role: "STUDENT",
            courseOfferingId,
            lessonId,
            anchor: `material-${entityOwnerId}`,
            fallback: `/student/courses/${courseOfferingId}/materials/${entityOwnerId}`,
            enabled: useLessonWorkspace,
          });
        case "ANNOUNCEMENT":
          return `/student/courses/${courseOfferingId}/announcements/${entityOwnerId}`;
        default:
          return `/student/courses/${courseOfferingId}`;
      }
    }

    case "CLASS_CODE_JOINED":
      // Shouldn't reach a student recipient, but stay safe.
      return `/student/courses/${courseOfferingId}`;
    case "QUIZ_REOPENED":
    case "QUIZ_EXCEPTION_GRANTED": {
      const quizId = payloadString(args.payload, "quizId") ?? sourceEntityId;
      return quizId
        ? `/student/courses/${courseOfferingId}/quizzes/${quizId}`
        : `/student/courses/${courseOfferingId}/quizzes`;
    }
  }
}
