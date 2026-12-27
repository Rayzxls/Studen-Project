import type { Prisma, PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ValidationError } from "@/lib/errors";
import {
  previewPublication,
  standardPolicy,
  resolveThresholds,
  type GradePolicy,
} from "./publication";
import { REASON_MIN, REASON_MAX } from "./constants";
import { legacyStatus, ownReview } from "./legacy";
import { courseRewardMilestoneMutationsEnabled } from "@/lib/reward/feature-flags";
import { syncRewardEligibility } from "@/lib/reward/notice-eligibility";

type Tx = Prisma.TransactionClient;
export const gradesEnabled = () =>
  process.env.GRADE_PUBLICATION_ENABLED === "true";
const command = z.strictObject({
  event: z.enum(["CONFIGURE", "RESTORE", "PUBLISH", "WITHDRAW", "RECALCULATE"]),
  requestId: z.uuid(),
  token: z.string().length(64),
  policy: z.strictObject({
    mode: z.enum(["STANDARD", "CUSTOM"]),
    rounding: z.enum(["NONE", "HALF_UP"]),
    bounds: z.array(z.number().int()).length(8),
  }),
  reason: z.string().trim().max(REASON_MAX),
  acknowledgedDrafts: z.boolean(),
  restoredVersion: z.number().int().positive().nullable(),
});
export type GradeCommand = z.infer<typeof command>;
const fields = {
  version: true,
  event: true,
  state: true,
  mode: true,
  bounds: true,
  rounding: true,
  reason: true,
  createdAt: true,
  restoredVersion: true,
  publishedAt: true,
} as const;
function policyOf(
  r: { mode: string; rounding: string; bounds: number[] } | undefined
): GradePolicy {
  if (!r) return standardPolicy;
  const p = {
    mode: r.mode,
    bounds: r.bounds,
    rounding: r.rounding,
  } as GradePolicy;
  resolveThresholds(p);
  return p;
}
async function lock(tx: Tx, id: string) {
  const [course] = await tx.$queryRaw<
    { teacherId: string; archivedAt: Date | null }[]
  >`SELECT "teacherId","archivedAt" FROM "CourseOffering" WHERE id=${id} FOR NO KEY UPDATE`;
  if (!course || course.archivedAt) throw Error("closed");
  return course;
}
export async function gradeState(tx: Tx, courseOfferingId: string) {
  const revisions = await tx.gradeRevision.findMany({
    where: { courseOfferingId },
    select: fields,
    orderBy: { version: "desc" },
  });
  const latest = revisions[0];
  const legacy = await legacyStatus(tx, courseOfferingId);
  const results =
    latest?.state === "PUBLISHED"
      ? await tx.gradeResult.findMany({
          where: { courseOfferingId, revision: { version: latest.version } },
          select: {
            enrollmentId: true,
            grade: true,
            earned: true,
            possible: true,
          },
        })
      : null;
  const published = results
    ? new Map(results.map((r) => [r.enrollmentId, Number(r.grade)]))
    : null;
  const publishedTotals = new Map(
    (results ?? []).map((r) => [
      r.enrollmentId,
      { earned: Number(r.earned), possible: Number(r.possible) },
    ])
  );
  if (published && legacy) {
    const pending = new Set(legacy.pending);
    for (const r of legacy.snapshot.rows) {
      if (pending.has(r.id) && r.removed && !r.needsProof && r.possible > 0)
        publishedTotals.set(r.id, { earned: r.earned, possible: r.possible });
    }
  }
  return {
    publishedTotals,
    pending: legacy?.pending ?? [],
    needsPolicy: legacy?.needsPolicy ?? false,
    imported: !!legacy,
    version: latest?.version ?? 0,
    policy: policyOf(latest),
    published,
    history: revisions.map((r) => ({ ...r, policy: policyOf(r) })),
  };
}
export type GradeState = Awaited<ReturnType<typeof gradeState>>;

// A learner joining after import is absent from the legacy conflict list.
// Never infer a grade from the default thresholds while the teacher reviews them.
export function awaitingPolicy(
  state: GradeState | null,
  member: { id: string; removedAt: Date | null }
) {
  return (
    !!state?.needsPolicy &&
    !!state.published &&
    !member.removedAt &&
    !state.published.has(member.id) &&
    !state.pending.includes(member.id)
  );
}

// undefined means live marks; null means there is no verified historical total.
export function formerScoreTotals(
  state: GradeState | null,
  member: { id: string; removedAt: Date | null }
) {
  if (!state || !member.removedAt) return undefined;
  return state.publishedTotals.get(member.id) ?? null;
}

// Archived reviews may fill missing results but cannot replace an existing
// result. Use the last publication before that series of reviews, not the
// latest thresholds or an arbitrary older publication.
export async function archivedBaseline(
  tx: Tx,
  courseOfferingId: string,
  latest: { event: string; state: string; version: number } | undefined,
  archivedAt: Date | null
) {
  if (!archivedAt || latest?.state !== "PUBLISHED" || latest.event !== "REVIEW")
    return null;
  // The archive action records the exact grade revision. Older courses
  // archived before import have no such version: their baseline is LEGACY.
  const closure = await tx.auditLog.findFirst({
    where: {
      targetType: "CourseOffering",
      targetId: courseOfferingId,
      action: "COURSE_OFFERING_ARCHIVED",
    },
    orderBy: { timestamp: "desc" },
    select: { after: true },
  });
  const version = (closure?.after as { gradeVersion?: number } | null)
    ?.gradeVersion;
  if (version && version >= latest.version) return null;
  const prior = await tx.gradeRevision.findFirst({
    where: {
      courseOfferingId,
      ...(version ? { version } : { event: "LEGACY" }),
    },
    orderBy: { version: "desc" },
    select: {
      state: true,
      mode: true,
      bounds: true,
      rounding: true,
      results: {
        select: {
          enrollmentId: true,
          grade: true,
          earned: true,
          possible: true,
        },
      },
    },
  });
  if (prior?.state !== "PUBLISHED") return null;
  const policy = policyOf(prior);
  return new Map(
    prior.results.map((r) => [
      r.enrollmentId,
      {
        grade: Number(r.grade),
        earned: Number(r.earned),
        possible: Number(r.possible),
        policy,
      },
    ])
  );
}
type Board = Parameters<typeof previewPublication>[0]["board"];
export function fingerprint(course: string, version: number, board: Board) {
  const sort = (a: { id: string }, b: { id: string }) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const items = board.items
    .map(({ id, name, fullScore, publishedAt }) => ({
      id,
      name,
      fullScore,
      publishedAt,
    }))
    .sort(sort);
  const rows = board.rows
    .map((r) => ({
      id: r.enrollmentId,
      marks: r.entries
        .map((e) => ({ id: e.scoreItemId, value: e.value }))
        .sort(sort),
    }))
    .sort(sort);
  return createHash("sha256")
    .update(JSON.stringify([course, version, items, rows]))
    .digest("hex");
}
async function readBoard(tx: Tx, courseOfferingId: string) {
  const items = await tx.scoreItem.findMany({
    where: {
      courseOfferingId,
      OR: [
        { assignment: null },
        { assignment: { cancelledAt: null, deletedAt: null } },
      ],
    },
    select: { id: true, name: true, publishedAt: true, fullScore: true },
  });
  const members = await tx.enrollment.findMany({
    where: { courseOfferingId, removedAt: null },
    select: {
      id: true,
      studentId: true, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
      scoreEntries: {
        where: {
          scoreItemId: {
            in: items.filter((i) => i.publishedAt).map((i) => i.id),
          },
        },
        select: { scoreItemId: true, value: true },
      },
    },
  });
  return {
    items,
    rows: members.map((m) => ({
      enrollmentId: m.id,
      recipient: m.studentId, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
      entries: m.scoreEntries,
      removedAt: null,
    })),
  };
}
type Data = Awaited<ReturnType<typeof readBoard>>;
async function write(
  tx: Tx,
  courseOfferingId: string,
  actorId: string,
  old: GradeState,
  board: Data,
  c: Omit<GradeCommand, "event" | "policy" | "token"> & {
    event: GradeCommand["event"] | "JOIN";
    policy: GradePolicy;
  }
) {
  const { event, requestId, reason, policy, restoredVersion } = c;
  const visible = old.published !== null;
  const previous = old.history[0];
  const state =
    event === "WITHDRAW"
      ? "WITHDRAWN"
      : event === "PUBLISH"
        ? "PUBLISHED"
        : (previous?.state ?? "PENDING");
  const sim = previewPublication({
    board,
    policy,
    published: old.published,
    previousPolicy: old.policy,
    archivedAt: null,
    revising: visible,
  });
  if (state === "PUBLISHED" && sim.blocked) throw Error("no_scores");
  if (
    event !== "WITHDRAW" &&
    event !== "JOIN" &&
    event !== "RECALCULATE" &&
    sim.drafts.length &&
    !c.acknowledgedDrafts
  )
    throw Error("confirm_drafts");
  if (
    (event === "WITHDRAW" ||
      event === "RESTORE" ||
      event === "RECALCULATE" ||
      (event === "CONFIGURE" && board.items.some((i) => i.publishedAt))) &&
    reason.length < REASON_MIN
  )
    throw Error("reason");
  const version = old.version + 1;
  const revision = await tx.gradeRevision.create({
    data: {
      courseOfferingId,
      actorId,
      event,
      state,
      requestId,
      version,
      restoredVersion,
      reason: reason || null,
      mode: policy.mode,
      bounds: [...policy.bounds],
      rounding: policy.rounding,
      publishedAt:
        state === "PUBLISHED"
          ? visible
            ? (previous?.publishedAt ?? new Date())
            : new Date()
          : null,
      acknowledgedDrafts: !!sim.drafts.length && c.acknowledgedDrafts,
      sourceItems: board.items
        .filter((i) => i.publishedAt)
        .map((i) => ({ ...i, publishedAt: i.publishedAt!.toISOString() })),
    },
  });
  const held = new Set(old.pending);
  const previousRows =
    visible && state === "PUBLISHED"
      ? await tx.gradeResult.findMany({
          where: { courseOfferingId, revision: { version: old.version } },
        })
      : [];
  const activeIds = new Set(sim.rows.map((r) => r.enrollmentId));
  const preserved = previousRows.filter(
    (r) => !activeIds.has(r.enrollmentId) || old.needsPolicy
  );
  for (const r of preserved) held.add(r.enrollmentId);
  if (old.needsPolicy) for (const r of sim.rows) held.add(r.enrollmentId);
  if (preserved.length)
    await tx.gradeResult.createMany({
      data: preserved.map((r) => ({
        ...r,
        marks: r.marks as Prisma.InputJsonValue,
        revisionId: revision.id,
      })),
    });
  const fresh = sim.rows.filter((r) => !held.has(r.enrollmentId));
  if (state === "PUBLISHED" && fresh.length) {
    await tx.gradeResult.createMany({
      data: fresh.map(({ enrollmentId, result, marks }) => ({
        revisionId: revision.id,
        courseOfferingId,
        enrollmentId,
        marks,
        earned: BigInt(result!.earned),
        possible: BigInt(result!.possible),
        grade: result!.grade,
      })),
    });
  }
  const changed = new Set(sim.changedEnrollmentIds);
  const notices = board.rows.flatMap((r) => {
    if (event !== "WITHDRAW" && held.has(r.enrollmentId)) return [];
    const known = old.published?.has(r.enrollmentId);
    const kind =
      event === "WITHDRAW" && known
        ? "GRADE_WITHDRAWN"
        : state !== "PUBLISHED"
          ? null
          : !known
            ? "GRADE_PUBLISHED"
            : changed.has(r.enrollmentId)
              ? "GRADE_CHANGED"
              : null;
    return kind
      ? [{ recipientId: r.recipient, revisionId: revision.id, kind }]
      : [];
  });
  if (notices.length) await tx.gradeNoticeOutbox.createMany({ data: notices });
  await tx.auditLog.create({
    data: {
      actorId,
      actorRole: event === "JOIN" ? "STUDENT" : "TEACHER",
      action: "GRADE_" + event,
      targetType: "CourseOffering",
      targetId: courseOfferingId,
      reason: reason || null,
      before: { version: old.version },
      after: { version, state, affected: notices.length },
    },
  });
  return version;
}

export async function commitGrade(
  db: PrismaClient,
  id: string,
  actorId: string,
  input: unknown
) {
  if (!gradesEnabled()) throw Error("disabled");
  const c = command.parse(input);
  return db.$transaction(
    async (tx) => {
      const course = await lock(tx, id);
      if (
        course.teacherId !== actorId ||
        !(await tx.user.findFirst({
          where: {
            id: actorId,
            role: "TEACHER",
            accountStatus: "ACTIVE",
            isActive: true,
          },
          select: { id: true },
        }))
      )
        throw Error("denied");
      const prior = await tx.gradeRevision.findUnique({
        where: { requestId: c.requestId },
      });
      if (prior) {
        if (
          prior.courseOfferingId !== id ||
          prior.actorId !== actorId ||
          prior.event !== c.event
        )
          throw Error("duplicate");
        return prior.version;
      }
      const old = await gradeState(tx, id);
      if (
        (old.needsPolicy || (old.pending.length && c.event !== "PUBLISH")) &&
        c.event !== "WITHDRAW"
      )
        throw Error("review_required");
      const board = await readBoard(tx, id);
      if (c.token !== fingerprint(id, old.version, board)) throw Error("stale");
      const { event } = c;
      if (
        (event === "PUBLISH" && (old.published || !board.rows.length)) ||
        ((event === "WITHDRAW" || event === "RECALCULATE") && !old.published)
      )
        throw Error("transition");
      const restored = old.history.find((r) => r.version === c.restoredVersion);
      if (
        event === "RESTORE"
          ? !restored || restored.version === old.version
          : c.restoredVersion !== null
      )
        throw Error("restore");
      const policy =
        event === "RESTORE"
          ? restored!.policy
          : event === "CONFIGURE"
            ? c.policy
            : old.policy;
      resolveThresholds(c.policy);
      if (
        c.policy.mode !== policy.mode ||
        c.policy.rounding !== policy.rounding ||
        String(c.policy.bounds) !== String(policy.bounds)
      )
        throw Error("policy");
      return write(tx, id, actorId, old, board, { ...c, policy });
    },
    { timeout: 15000 }
  );
}

// Called inside the originating score or enrollment transaction.
export async function syncGrades(
  tx: Tx,
  id: string,
  actorId: string,
  reason: string,
  event: "JOIN" | "RECALCULATE" = "RECALCULATE"
) {
  const rewards = courseRewardMilestoneMutationsEnabled();
  if (!gradesEnabled() && !rewards) return;
  await lock(tx, id);
  if (rewards) await syncRewardEligibility(tx, id);
  if (!gradesEnabled()) return;
  const old = await gradeState(tx, id);
  if (!old.published) return;
  // Recalculating without verified thresholds would attach a frozen grade
  // to different marks. Reject inside the originating transaction.
  if (old.needsPolicy && event === "RECALCULATE")
    throw new ValidationError({
      reason:
        "กรุณายืนยันเกณฑ์เดิมในหน้าตรวจสอบผลเดิมก่อนแก้คะแนนที่ประกาศแล้ว",
    });
  const board = await readBoard(tx, id);
  // Never silently withdraw on deletion of the final published score.
  if (!board.items.some((i) => i.publishedAt))
    throw new ValidationError({
      reason: "กรุณาถอนประกาศเกรดก่อนลบรายการคะแนนที่เผยแพร่รายการสุดท้าย",
    });
  await write(tx, id, actorId, old, board, {
    event,
    policy: old.policy,
    requestId: randomUUID(),
    reason,
    acknowledgedDrafts: false,
    restoredVersion: null,
  });
}

export async function studentGrade(
  tx: Tx,
  courseOfferingId: string,
  studentUserId: string
) {
  const current = await tx.gradeRevision.findFirst({
    where: { courseOfferingId },
    orderBy: { version: "desc" },
    select: {
      mode: true,
      rounding: true,
      bounds: true,
      state: true,
      results: {
        where: { enrollment: { courseOfferingId, studentId: studentUserId } }, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
        select: { grade: true },
      },
    },
  });
  const status = await ownReview(tx, courseOfferingId, studentUserId);
  const waitingPolicy =
    current?.state === "PUBLISHED" &&
    !current.results.length &&
    !!status?.needsPolicy &&
    !status.pending;
  return {
    waitingPolicy,
    reviewing:
      current?.state === "PUBLISHED" && (!!status?.pending || waitingPolicy),
    needsPolicy: status?.needsPolicy ?? false,
    policy: policyOf(current ?? undefined),
    state: current?.state ?? "PENDING",
    grade:
      current?.state === "PUBLISHED" && current.results[0]
        ? Number(current.results[0].grade)
        : null,
  };
}
