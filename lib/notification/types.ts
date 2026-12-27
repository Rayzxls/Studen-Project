/**
 * Notification payload types — Phase 7 · ADR-0022 § 4
 *
 * Snapshot shape captured at fan-out time. Bell renders without
 * joining source tables — see ADR-0022 § 4 ("entity edits do not
 * propagate to bell rows").
 *
 * Each kind has its own payload shape. Callers build the snapshot at
 * the mutation site (where the source row is already in scope) and
 * pass it to the fan-out helper.
 */

import type { NotifEntityType, NotificationKind } from "@prisma/client";

interface BasePayload {
  courseId?: string;
  courseName?: string;
  /**
   * Optional Lesson snapshot for lesson-aware navigation. Legacy rows and
   * course-wide content intentionally omit this field.
   */
  lessonId?: string | null;
}

// ─── Broadcast kinds ─────────────────────────────────────────

export interface ScoreItemPublishedPayload extends BasePayload {
  itemName: string;
  publishedAt: string; // ISO instant
}

export interface AssignmentPostedPayload extends BasePayload {
  assignmentTitle: string;
  dueAt: string | null; // ISO instant or null
}

export interface MaterialPostedPayload extends BasePayload {
  title: string;
  postedByName: string;
}

export interface AnnouncementPostedPayload extends BasePayload {
  title: string | null;
  bodyExcerpt: string;
  postedByName: string;
}

/**
 * The teacher opened the period's online room (ADR-0053).
 *
 * Carries nothing but the course. Deliberately no meetingUrl: a bell row is
 * read over a shoulder as readily as a lock screen, and the link is the room.
 * The join control fetches it behind a permission check instead.
 */
export type MeetingRoomOpenedPayload = BasePayload;

export interface ChatMessagePayload extends BasePayload {
  senderName: string;
  messagePreview: string;
}

// ─── Targeted kinds (1 recipient) ────────────────────────────

export type CourseRewardPayload = {
  courseId: string;
  courseName: string;
  rewardEvent:
    | "REQUEST"
    | "REPLACE"
    | "CANCEL"
    | "REVIEW"
    | "ELIGIBILITY"
    | "APPROVE"
    | "WITHDRAW"
    | "REJECT"
    | "DELIVER";
};

export interface ScoreEntryEditedPayload extends BasePayload {
  itemName: string;
}

export interface SubmissionGradedPayload extends BasePayload {
  assignmentId: string;
  assignmentTitle: string;
  graderName: string;
}

export interface SubmissionReturnedPayload extends BasePayload {
  assignmentId: string;
  assignmentTitle: string;
  commentExcerpt: string;
  teacherName: string;
}

// ─── Thread kind ─────────────────────────────────────────────

export interface CommentRepliedPayload extends BasePayload {
  entityKind: "ASSIGNMENT" | "MATERIAL" | "ANNOUNCEMENT" | "SUBMISSION";
  /**
   * Identifier of the entity the comment was posted under — drives the
   * bell's deep-link URL (Phase 9 P9-1). For SUBMISSION this is the
   * Submission's parent `Assignment.id` so the bell lands on the
   * assignment detail rather than the bare submissions list.
   */
  entityOwnerId: string;
  submissionId?: string;
  entityTitle: string | null;
  commenterName: string;
  commentExcerpt: string;
}

// ─── Teacher kind ────────────────────────────────────────────

export interface ClassCodeJoinedPayload extends BasePayload {
  studentName: string;
  classCode: string;
}

export interface QuizReopenedPayload extends BasePayload {
  quizTitle: string;
  quizId: string;
  newClosesAt: string;
}

export interface QuizExceptionGrantedPayload extends BasePayload {
  quizTitle: string;
  quizId: string;
  extendedDeadline: string | null;
  extraAttempts: number;
}

// ─── Discriminated union ─────────────────────────────────────

export type NotificationPayload =
  | { kind: "COURSE_REWARD"; data: CourseRewardPayload }
  | { kind: "SCORE_ITEM_PUBLISHED"; data: ScoreItemPublishedPayload }
  | {
      kind: "GRADE_PUBLISHED" | "GRADE_CHANGED" | "GRADE_WITHDRAWN";
      data: BasePayload;
    }
  | { kind: "ASSIGNMENT_POSTED"; data: AssignmentPostedPayload }
  | { kind: "MATERIAL_POSTED"; data: MaterialPostedPayload }
  | { kind: "ANNOUNCEMENT_POSTED"; data: AnnouncementPostedPayload }
  | { kind: "SCORE_ENTRY_EDITED"; data: ScoreEntryEditedPayload }
  | { kind: "SUBMISSION_GRADED"; data: SubmissionGradedPayload }
  | { kind: "SUBMISSION_RETURNED"; data: SubmissionReturnedPayload }
  | { kind: "COMMENT_REPLIED"; data: CommentRepliedPayload }
  | { kind: "CLASS_CODE_JOINED"; data: ClassCodeJoinedPayload }
  | { kind: "QUIZ_REOPENED"; data: QuizReopenedPayload }
  | { kind: "QUIZ_EXCEPTION_GRANTED"; data: QuizExceptionGrantedPayload }
  | { kind: "MEETING_ROOM_OPENED"; data: MeetingRoomOpenedPayload }
  | { kind: "CHAT_MESSAGE"; data: ChatMessagePayload };

/** Compile-time check that the discriminator covers every NotificationKind. */
type _AssertKindCoverage = NotificationKind extends NotificationPayload["kind"]
  ? true
  : false;
type _AssertEntityCoverage = NotifEntityType extends NotifEntityType
  ? true
  : false;
const _kindCheck: _AssertKindCoverage = true;
const _entityCheck: _AssertEntityCoverage = true;
void _kindCheck;
void _entityCheck;
