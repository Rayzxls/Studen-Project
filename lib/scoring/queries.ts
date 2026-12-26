import { cellVersion } from "./score-write";
import { ownReview } from "./legacy";
/**
 * Scoring read-side queries — Phase 5.
 *
 * Two read paths:
 *
 *   1. `getScoreboardForTeacher` — teacher's "Score grid" view of a
 *      CourseOffering. Returns ALL ScoreItems (draft + published) and
 *      the active∪ever-graded enrollment union per Pattern 14 / ADR-0016.
 *
 *   2. `getOwnScoresForStudent` — student's "My scores" view of a
 *      CourseOffering. Returns ONLY published items and ONLY the
 *      requesting student's own ScoreEntries — projected at the Prisma
 *      `select` layer per Pattern 4 / L1 Visibility. Peer rows never
 *      leave the DB.
 */

import { db } from "@/lib/db/client";
import {
  archivedBaseline,
  awaitingPolicy,
  formerScoreTotals,
  gradesEnabled,
  gradeState,
} from "./grade-service";
import { Forbidden, NotFound } from "@/lib/errors";

// ─────────────────────────────────────────────────────────────
// Teacher view — full grid (active ∪ ever-graded)
// ─────────────────────────────────────────────────────────────

export interface TeacherScoreboardItem {
  id: string;
  name: string;
  fullScore: number;
  position: number;
  publishedAt: Date | null;
}

export interface TeacherScoreboardRow {
  waitingPolicy?: boolean;
  preserved?: {
    grade: number;
    earned: number;
    possible: number;
    policy: import("./publication").GradePolicy;
  };
  frozenTotals?: { earned: number; possible: number } | null;
  reviewing?: boolean;
  legacyFrozen?: boolean;
  officialGrade?: number | null;
  enrollmentId: string;
  studentUserId: string;
  firstName: string;
  lastName: string;
  removedAt: Date | null;
  entries: { scoreItemId: string; value: number; note: string | null }[];
}

export interface TeacherScoreboard {
  gradeReport?: {
    archived?: boolean;
    version: number;
    state: string;
    policy: import("./publication").GradePolicy;
    publishedAt: Date | null;
    courseName: string;
    issuedAt: Date;
  };
  items: TeacherScoreboardItem[];
  rows: TeacherScoreboardRow[];
}

/**
 * Active enrollments ∪ enrollments with at least one ScoreEntry on any
 * ScoreItem of this CourseOffering — same posture as Pattern 14 for the
 * attendance grid.
 *
 * Authorization: actor must be the teacher who owns the CourseOffering.
 */
export async function getScoreboardForTeacher(
  courseOfferingId: string,
  actorUserId: string,
  client: import("@prisma/client").Prisma.TransactionClient = db
): Promise<TeacherScoreboard> {
  const course = await client.courseOffering.findUnique({
    where: { id: courseOfferingId },
    select: { teacherId: true, name: true, archivedAt: true },
  });
  if (!course) throw new NotFound("course_not_found");
  if (course.teacherId !== actorUserId) {
    throw new Forbidden("not_course_owner");
  }

  const items = await client.scoreItem.findMany({
    where: {
      courseOfferingId,
      OR: [
        { assignment: null },
        { assignment: { cancelledAt: null, deletedAt: null } },
      ],
    },
    select: {
      id: true,
      name: true,
      fullScore: true,
      position: true,
      publishedAt: true,
    },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });

  // Active ∪ ever-graded for THIS course.
  const enrollments = await client.enrollment.findMany({
    where: {
      courseOfferingId,
      OR: [
        { removedAt: null },
        {
          scoreEntries: {
            some: { scoreItem: { courseOfferingId } },
          },
        },
      ],
    },
    select: {
      id: true,
      removedAt: true,
      student: {
        select: {
          userId: true,
          firstName: true,
          lastName: true,
        },
      },
      scoreEntries: {
        where: { scoreItem: { courseOfferingId } },
        select: { scoreItemId: true, value: true, note: true },
      },
    },
    orderBy: [
      { student: { firstName: "asc" } },
      { student: { lastName: "asc" } },
    ],
  });

  const official = gradesEnabled()
    ? await gradeState(client, courseOfferingId)
    : null;
  const preserved = await archivedBaseline(
    client,
    courseOfferingId,
    official?.history[0],
    course.archivedAt
  );
  return {
    ...(official
      ? {
          gradeReport: {
            archived: !!course.archivedAt,
            version: official.version,
            state: official.history[0]?.state ?? "PENDING",
            policy: official.policy,
            // A published revision requires its own timestamp in storage.
            // JOIN/REVIEW/RECALCULATE are not proof of an original release.
            publishedAt: official.published
              ? (official.history.find((r) => r.event === "PUBLISH")
                  ?.publishedAt ?? null)
              : null,
            courseName: course.name,
            issuedAt: new Date(),
          },
        }
      : {}),
    items,
    rows: enrollments.map((e) => ({
      ...(official
        ? {
            officialGrade: official.published?.get(e.id) ?? null,
            preserved: preserved?.get(e.id),
            frozenTotals: formerScoreTotals(official, e),
            waitingPolicy: awaitingPolicy(official, e),
            reviewing:
              awaitingPolicy(official, e) ||
              (!!official.published && official.pending.includes(e.id)),
            legacyFrozen: official.needsPolicy,
          }
        : {}),
      enrollmentId: e.id,
      studentUserId: e.student.userId,
      firstName: e.student.firstName,
      lastName: e.student.lastName,
      removedAt: e.removedAt,
      entries: e.scoreEntries,
    })),
  };
}

// ─────────────────────────────────────────────────────────────
export function readTeacherReport(id: string, teacherId: string) {
  return db.$transaction((tx) => getScoreboardForTeacher(id, teacherId, tx), {
    isolationLevel: "RepeatableRead",
    timeout: 15000,
  });
}
// Teacher view — single ScoreItem grid (one column of teacher scoreboard)
// ─────────────────────────────────────────────────────────────

export interface ScoreItemGridRow {
  version: string;
  enrollmentId: string;
  studentUserId: string;
  firstName: string;
  lastName: string;
  removedAt: Date | null;
  value: number | null;
  note: string | null;
  editCount: number;
}

export interface ScoreItemGrid {
  item: {
    id: string;
    courseOfferingId: string;
    name: string;
    fullScore: number;
    position: number;
    publishedAt: Date | null;
  };
  rows: ScoreItemGridRow[];
}

/**
 * Per-ScoreItem grid for the teacher entry page. Same active∪ever-graded
 * union as `getScoreboardForTeacher` (Pattern 14) — historical entries
 * from removed enrollments persist as read-only rows.
 *
 * Authorization: actor must be the teacher who owns the parent
 * CourseOffering. Use `assert.canMutateScoreItem` upstream to get the
 * `{ session, item }` pair and avoid a duplicate read for the item shape.
 */
export async function getScoreItemGridForTeacher(
  scoreItemId: string,
  actorUserId: string
): Promise<ScoreItemGrid | null> {
  const item = await db.scoreItem.findUnique({
    where: {
      id: scoreItemId,
      OR: [
        { assignment: null },
        { assignment: { cancelledAt: null, deletedAt: null } },
      ],
    },
    select: {
      id: true,
      courseOfferingId: true,
      name: true,
      fullScore: true,
      position: true,
      publishedAt: true,
      course: { select: { teacherId: true } },
    },
  });
  if (!item) return null;
  if (item.course.teacherId !== actorUserId) {
    throw new Forbidden("not_course_owner");
  }

  const enrollments = await db.enrollment.findMany({
    where: {
      courseOfferingId: item.courseOfferingId,
      OR: [{ removedAt: null }, { scoreEntries: { some: { scoreItemId } } }],
    },
    select: {
      id: true,
      removedAt: true,
      student: {
        select: {
          userId: true,
          firstName: true,
          lastName: true,
        },
      },
      scoreEntries: {
        where: { scoreItemId },
        select: {
          id: true,
          updatedAt: true,
          value: true,
          note: true,
          editCount: true,
        },
        take: 1,
      },
    },
    orderBy: [
      { student: { firstName: "asc" } },
      { student: { lastName: "asc" } },
    ],
  });

  return {
    item: {
      id: item.id,
      courseOfferingId: item.courseOfferingId,
      name: item.name,
      fullScore: item.fullScore,
      position: item.position,
      publishedAt: item.publishedAt,
    },
    rows: enrollments.map((e) => {
      const entry = e.scoreEntries[0] ?? null;
      return {
        version: cellVersion(entry),
        enrollmentId: e.id,
        studentUserId: e.student.userId,
        firstName: e.student.firstName,
        lastName: e.student.lastName,
        removedAt: e.removedAt,
        value: entry?.value ?? null,
        note: entry?.note ?? null,
        editCount: entry?.editCount ?? 0,
      };
    }),
  };
}

// ─────────────────────────────────────────────────────────────
// Student view — course-oriented Learning Results
// ─────────────────────────────────────────────────────────────

export interface StudentLearningResultRow {
  courseOfferingId: string;
  name: string;
  subjectCode: string | null;
  learnerGroupLabel: string | null;
  academicPeriodLabel: string | null;
  creditHours: number | null;
  archivedAt: Date | null;
  enrollmentRemovedAt: Date | null;
  teacherFirstName: string;
  teacherLastName: string;
  gradeRulesJson: unknown;
  gradeWithdrawn?: boolean;
  waitingPolicy?: boolean;
  reviewing?: boolean;
  historicalTotals?: { earned: number; possible: number } | null;
  officialGrade?: number | null;
  items: {
    id: string;
    fullScore: number;
    publishedAt: Date | null;
  }[];
  entries: {
    scoreItemId: string;
    value: number;
  }[];
}

/**
 * Course-oriented learning results for the signed-in student.
 *
 * Active enrollments are always included. A removed enrollment remains in
 * history only when it has a score entry, so leaving a course does not erase
 * an already-earned result. Peer score entries never leave the database.
 */
export async function listStudentLearningResults(
  studentUserId: string
): Promise<StudentLearningResultRow[]> {
  const enrollments = await db.enrollment.findMany({
    where: {
      studentId: studentUserId,
      OR: [{ removedAt: null }, { scoreEntries: { some: {} } }],
    },
    select: {
      id: true,
      removedAt: true,
      course: {
        select: {
          id: true,
          name: true,
          subjectCode: true,
          learnerGroupLabel: true,
          academicPeriodLabel: true,
          creditHours: true,
          archivedAt: true,
          gradeRulesJson: true,
          teacher: { select: { firstName: true, lastName: true } },
          scoreItems: {
            ...(gradesEnabled()
              ? {
                  where: {
                    OR: [
                      { assignment: null },
                      { assignment: { cancelledAt: null, deletedAt: null } },
                    ],
                  },
                }
              : {}),
            select: {
              id: true,
              fullScore: true,
              publishedAt: true,
            },
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          },
        },
      },
    },
  });

  const scoreEntries = await db.scoreEntry.findMany({
    where: {
      enrollmentId: { in: enrollments.map((enrollment) => enrollment.id) },
    },
    select: {
      enrollmentId: true,
      scoreItemId: true,
      value: true,
    },
  });

  const entriesByEnrollment = new Map<
    string,
    { scoreItemId: string; value: number }[]
  >();
  for (const entry of scoreEntries) {
    const ownEntries = entriesByEnrollment.get(entry.enrollmentId) ?? [];
    ownEntries.push({ scoreItemId: entry.scoreItemId, value: entry.value });
    entriesByEnrollment.set(entry.enrollmentId, ownEntries);
  }

  const official = new Map<string, number | null>();
  const withdrawn = new Set<string>();
  const reviewing = new Set<string>();
  const totals = new Map<string, { earned: number; possible: number } | null>();
  const waitingPolicy = new Set<string>();
  if (gradesEnabled()) {
    const revisions = await db.gradeRevision.findMany({
      where: { courseOfferingId: { in: enrollments.map((e) => e.course.id) } },
      distinct: ["courseOfferingId"],
      orderBy: { version: "desc" },
      select: {
        courseOfferingId: true,
        state: true,
        results: {
          where: { enrollment: { studentId: studentUserId } }, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
          select: { grade: true, earned: true, possible: true },
        },
      },
    });
    for (const r of revisions) {
      const member = enrollments.find(
        (e) => e.course.id === r.courseOfferingId
      )!;
      const result = r.results[0];
      if (member.removedAt)
        totals.set(
          member.id,
          result
            ? {
                earned: Number(result.earned),
                possible: Number(result.possible),
              }
            : null
        );
      if (r.state === "PUBLISHED" && !result) {
        const legacy = await ownReview(db, r.courseOfferingId, studentUserId);
        if (legacy?.needsPolicy && !legacy.pending && !member.removedAt) {
          reviewing.add(member.id);
          waitingPolicy.add(member.id);
        }
        if (legacy?.pending) {
          reviewing.add(member.id);
          const original = legacy.original;
          if (original?.needsProof) totals.set(member.id, null);
          else if (original?.removed)
            totals.set(member.id, {
              earned: original.earned,
              possible: original.possible,
            });
        }
      }
      if (r.state === "WITHDRAWN") withdrawn.add(r.courseOfferingId);
      official.set(
        r.courseOfferingId,
        r.state === "PUBLISHED" && r.results[0]
          ? Number(r.results[0].grade)
          : null
      );
    }
  }
  return enrollments
    .map((enrollment) => ({
      ...(gradesEnabled()
        ? {
            officialGrade: official.get(enrollment.course.id) ?? null,
            gradeWithdrawn: withdrawn.has(enrollment.course.id),
            reviewing: reviewing.has(enrollment.id),
            waitingPolicy: waitingPolicy.has(enrollment.id),
            historicalTotals: totals.get(enrollment.id),
          }
        : {}),
      courseOfferingId: enrollment.course.id,
      name: enrollment.course.name,
      subjectCode: enrollment.course.subjectCode,
      learnerGroupLabel: enrollment.course.learnerGroupLabel,
      academicPeriodLabel: enrollment.course.academicPeriodLabel,
      creditHours: enrollment.course.creditHours,
      archivedAt: enrollment.course.archivedAt,
      enrollmentRemovedAt: enrollment.removedAt,
      teacherFirstName: enrollment.course.teacher.firstName,
      teacherLastName: enrollment.course.teacher.lastName,
      gradeRulesJson: enrollment.course.gradeRulesJson,
      items: enrollment.course.scoreItems,
      entries: entriesByEnrollment.get(enrollment.id) ?? [],
    }))
    .sort((a, b) => {
      const aActive = a.archivedAt === null && a.enrollmentRemovedAt === null;
      const bActive = b.archivedAt === null && b.enrollmentRemovedAt === null;
      if (aActive && !bActive) return -1;
      if (!aActive && bActive) return 1;
      return a.name.localeCompare(b.name, "th");
    });
}

// ─────────────────────────────────────────────────────────────
// Student view — own scores only, published items only (L1)
// ─────────────────────────────────────────────────────────────

export interface StudentScoreItem {
  id: string;
  name: string;
  fullScore: number;
  position: number;
  publishedAt: Date;
  /** This student's value on this item, or null if no entry exists yet. */
  myValue: number | null;
  myNote: string | null;
}

export interface StudentScoresResult {
  items: StudentScoreItem[];
  /** Publish progress — for "ยังไม่จบเทอม" UI hint. */
  totalItems: number;
  publishedItems: number;
}

/**
 * L1 projection — the Prisma `select` returns ONLY the requesting
 * student's own ScoreEntry rows (filtered by `enrollment.studentId =
 * actorUserId`). Peer entries are never fetched.
 *
 * Authorization: student must have an active OR previously-graded
 * Enrollment in this course. Removed-then-emptied students get 403; the
 * trace-preservation case (removed-but-has-entries) keeps read access
 * so they can see what their final scores were.
 */
export async function getOwnScoresForStudent(
  courseOfferingId: string,
  studentUserId: string
): Promise<StudentScoresResult> {
  const enrollment = await db.enrollment.findFirst({
    where: { courseOfferingId, studentId: studentUserId },
    select: { id: true, removedAt: true },
  });
  if (!enrollment) throw new NotFound("not_enrolled");

  // For the publish progress hint we need ALL items, but we only RETURN
  // published items in the result list.
  const allItems = await db.scoreItem.findMany({
    where: {
      courseOfferingId,
      OR: [
        { assignment: null },
        { assignment: { cancelledAt: null, deletedAt: null } },
      ],
    },
    select: {
      id: true,
      name: true,
      fullScore: true,
      position: true,
      publishedAt: true,
      entries: {
        where: { enrollmentId: enrollment.id },
        select: { value: true, note: true },
        take: 1,
      },
    },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });

  const totalItems = allItems.length;
  let publishedItems = 0;
  let ownEntryCount = 0;
  const items: StudentScoreItem[] = [];
  for (const it of allItems) {
    if (it.publishedAt === null) continue;
    publishedItems++;
    const own = it.entries[0] ?? null;
    if (own) ownEntryCount++;
    items.push({
      id: it.id,
      name: it.name,
      fullScore: it.fullScore,
      position: it.position,
      publishedAt: it.publishedAt,
      myValue: own?.value ?? null,
      myNote: own?.note ?? null,
    });
  }

  // Removed enrollment with NO own entries anywhere → block (defensive 403
  // over an empty 200). The history-preservation case keeps access for
  // removed-but-previously-graded students.
  if (enrollment.removedAt !== null && ownEntryCount === 0) {
    throw new Forbidden("enrollment_removed_no_history");
  }

  return { items, totalItems, publishedItems };
}
