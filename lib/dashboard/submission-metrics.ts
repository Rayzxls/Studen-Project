import type { SubmissionStatus } from "@prisma/client";

type Member = { id: string; enrolledAt: Date };
type Work = {
  enrollmentId: string;
  status: SubmissionStatus;
  _count: { versions: number };
};
type Assignment = {
  id: string;
  title: string;
  dueAt: Date | null;
  submissions: Work[];
};

// Viewing a brief materialises a DRAFT. Only a submission status or actual
// version (including a withdrawn one) evidences work before joining.
export function requiredPair(
  enrolledAt: Date,
  dueAt: Date | null,
  work?: Work
) {
  return (
    dueAt === null ||
    enrolledAt <= dueAt ||
    (!!work &&
      (work._count.versions > 0 ||
        (work.status !== "NOT_SUBMITTED" && work.status !== "DRAFT")))
  );
}

// Count the implicit NOT_SUBMITTED pairs without building a roster × work grid.
function joinedBy(sorted: Date[], dueAt: Date | null) {
  if (!dueAt) return sorted.length;
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (sorted[mid] <= dueAt) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Inputs: one course's current roster and live assignments only. */
export function summarizeSubmissions(
  members: Member[],
  assignments: Assignment[]
) {
  const byStatus: Record<SubmissionStatus, number> = {
    NOT_SUBMITTED: 0,
    DRAFT: 0,
    SUBMITTED: 0,
    LATE_SUBMITTED: 0,
    RETURNED: 0,
    GRADED: 0,
  };
  const queue: { assignmentId: string; title: string; pendingCount: number }[] =
    [];
  const roster = new Map(members.map((m) => [m.id, m.enrolledAt]));
  const joined = [...roster.values()].sort((a, b) => +a - +b);
  for (const assignment of assignments) {
    byStatus.NOT_SUBMITTED += joinedBy(joined, assignment.dueAt);
    let pendingCount = 0;
    for (const work of assignment.submissions) {
      const enrolledAt = roster.get(work.enrollmentId);
      if (!enrolledAt || !requiredPair(enrolledAt, assignment.dueAt, work))
        continue;
      if (!assignment.dueAt || enrolledAt <= assignment.dueAt)
        byStatus.NOT_SUBMITTED--;
      byStatus[work.status]++;
      if (work.status === "SUBMITTED" || work.status === "LATE_SUBMITTED") {
        pendingCount++;
      }
    }
    if (pendingCount) {
      queue.push({
        assignmentId: assignment.id,
        title: assignment.title,
        pendingCount,
      });
    }
  }
  const pendingReview = byStatus.SUBMITTED + byStatus.LATE_SUBMITTED;
  const submitted = pendingReview + byStatus.RETURNED + byStatus.GRADED;
  const required = submitted + byStatus.DRAFT + byStatus.NOT_SUBMITTED;
  return {
    byStatus,
    queue,
    required,
    submitted,
    pendingReview,
    submitRate: required ? Math.round((100 * submitted) / required) : null,
  };
}

type DetailMember = Member & {
  student: { firstName: string; lastName: string };
};
type DetailWork = Work & {
  id?: string;
  versions: { submittedAt: Date; isLate: boolean }[];
};
type DetailAssignment = Omit<Assignment, "submissions"> & {
  submissions: DetailWork[];
};

/** Detail only: latest submitted version first; the status is always current. */
export function submissionSnapshot(
  members: DetailMember[],
  assignments: DetailAssignment[],
  now: Date,
  status?: SubmissionStatus
) {
  const summary = summarizeSubmissions(members, assignments);
  const rows = [];
  for (const assignment of assignments) {
    const submissions = new Map(
      assignment.submissions.map((s) => [s.enrollmentId, s])
    );
    const { dueAt } = assignment;
    for (const member of members) {
      const work = submissions.get(member.id);
      if (!requiredPair(member.enrolledAt, dueAt, work)) continue;
      const current = work?.status ?? "NOT_SUBMITTED";
      if (status && current !== status) continue;
      const latest = work?.versions[0];
      rows.push({
        enrollmentId: member.id,
        submissionId: work?.id ?? null,
        firstName: member.student.firstName,
        lastName: member.student.lastName,
        assignmentId: assignment.id,
        title: assignment.title,
        dueAt,
        status: current,
        submittedAt: latest?.submittedAt ?? null,
        isLate: latest?.isLate ?? null,
        isOverdue:
          (current === "NOT_SUBMITTED" || current === "DRAFT") &&
          dueAt !== null &&
          dueAt < now,
      });
    }
  }
  return { ...summary, matched: rows.length, rows };
}
