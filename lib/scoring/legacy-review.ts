import type { PrismaClient, Prisma } from "@prisma/client";
import { z } from "zod";
import { digest, legacyStatus, type Tx } from "./legacy";
import { gradesEnabled, gradeState } from "./grade-service";
import { calculate, resolveThresholds } from "./publication";
import { publishedTotals } from "./calc";
import { createHash } from "node:crypto";

const proofSchema = z
  .object({
    id: z.string().min(1),
    earned: z.number().int().nonnegative(),
    possible: z.number().int().positive().max(1_000_000_000),
    file: z.instanceof(Uint8Array),
  })
  .strict();
const request = z
  .object({
    policy: z
      .object({
        mode: z.enum(["CUSTOM", "STANDARD"]),
        rounding: z.enum(["HALF_UP", "NONE"]),
        bounds: z.array(z.number().int()).length(8),
      })
      .strict(),
    proof: proofSchema.optional(),
  })
  .strict();
type Request = z.infer<typeof request>;
export async function reviewOwner(tx: Tx, id: string, actor: string) {
  if (!gradesEnabled()) throw Error("disabled");
  const course = await tx.courseOffering.findFirst({
    where: {
      id,
      teacherId: actor,
      teacher: {
        user: { role: "TEACHER", isActive: true, accountStatus: "ACTIVE" },
      },
    },
    select: { name: true, archivedAt: true },
  });
  if (!course) throw Error("denied");
  return course;
}
async function build(tx: Tx, id: string, actor: string, input?: Request) {
  const course = await reviewOwner(tx, id, actor);
  const legacy = await legacyStatus(tx, id);
  if (!legacy) throw Error("not_imported");
  const old = await gradeState(tx, id);
  const { policy, proof } = request.parse(input ?? { policy: old.policy });
  const thresholds = resolveThresholds(policy);
  if (
    legacy.history.length &&
    legacy.pending.length &&
    (policy.rounding !== old.policy.rounding ||
      policy.bounds.some((v, i) => v !== old.policy.bounds[i]))
  )
    throw Error("policy");
  const state = old.history[0].state;
  const published = state === "PUBLISHED";
  const items = await tx.scoreItem.findMany({
    where: {
      courseOfferingId: id,
      OR: [
        { assignment: null },
        { assignment: { deletedAt: null, cancelledAt: null } },
      ],
    },
    select: { id: true, name: true, fullScore: true, publishedAt: true },
    orderBy: { id: "asc" },
  });
  const members = await tx.enrollment.findMany({
    where: { courseOfferingId: id },
    orderBy: { id: "asc" },
    select: {
      id: true,
      studentId: true, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
      removedAt: true,
      student: { select: { firstName: true, lastName: true } },
      scoreEntries: {
        select: { scoreItemId: true, value: true },
        orderBy: { scoreItemId: "asc" },
      },
    },
  });
  const previous = await tx.gradeResult.findMany({
    where: { courseOfferingId: id, revision: { version: old.version } },
  });
  const prior = new Map(previous.map((r) => [r.enrollmentId, r]));
  const sources = items.filter((i) => i.publishedAt);
  const origins = new Map(legacy.snapshot.rows.map((o) => [o.id, o]));
  const allowed =
    (legacy.needsPolicy && !course.archivedAt) ||
    (legacy.pending.length > 0 && published);
  let used = false;
  const rows = members.map((m) => {
    const origin = origins.get(m.id);
    const pending = legacy.pending.includes(m.id);
    const existing = prior.get(m.id);
    const frozen = !!course.archivedAt || !!m.removedAt;
    const eligible = allowed && published && (!frozen || pending);
    const before = existing ? Number(existing.grade) : null;
    let { earned, possible } = publishedTotals(items, m.scoreEntries);
    let marks = Object.fromEntries(
      sources.map((i) => [
        i.id,
        m.scoreEntries.find((e) => e.scoreItemId === i.id)?.value ?? null,
      ])
    );
    const historical = pending && !!origin?.removed;
    const needsProof =
      pending && (!!origin?.needsProof || (!!m.removedAt && !historical));
    if (historical || m.removedAt || course.archivedAt) {
      earned = existing ? Number(existing.earned) : (origin?.earned ?? 0);
      possible = existing ? Number(existing.possible) : (origin?.possible ?? 0);
      marks = (existing?.marks ?? origin?.marks ?? {}) as typeof marks;
    }
    if (needsProof) {
      earned = possible = 0;
      if (proof?.id === m.id && eligible) {
        if (
          proof.earned > proof.possible ||
          proof.file.length > 524288 ||
          Buffer.from(proof.file.subarray(0, 5)).toString() !== "%PDF-"
        )
          throw Error("proof");
        earned = proof.earned;
        possible = proof.possible;
        marks = {};
        used = true;
      }
    }
    const computed =
      eligible && possible
        ? calculate(
            [
              {
                id: "total",
                name: "Total",
                fullScore: possible,
                publishedAt: new Date(0),
              },
            ],
            [{ scoreItemId: "total", value: earned }],
            thresholds,
            policy.rounding
          )
        : null;
    if (eligible && !needsProof && !computed) throw Error("no_scores");
    const after = eligible ? (computed?.grade ?? null) : before;
    const change = eligible && after !== null && (pending || before !== after);
    return {
      id: m.id,
      name: m.student.firstName + " " + m.student.lastName,
      recipient: m.studentId, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
      removed: !!m.removedAt,
      at: origin?.removed ?? m.removedAt?.toISOString() ?? null,
      course: origin?.course ?? null,
      history: origin?.history ?? null,
      before,
      after,
      pending,
      eligible,
      needsProof,
      earned,
      possible,
      change,
      marks,
    };
  });
  if (proof && !used) throw Error("proof");
  const token = digest([
    id,
    actor,
    course,
    old.version,
    items,
    members,
    policy,
    proof && [
      proof.id,
      proof.earned,
      proof.possible,
      createHash("sha256").update(proof.file).digest("hex"),
    ],
  ]);
  const resolved = rows
    .filter((r) => r.pending && r.after !== null)
    .map((r) => r.id);
  const canSave =
    allowed &&
    ((legacy.needsPolicy && !course.archivedAt) || resolved.length > 0);
  return {
    old,
    items,
    sources,
    proof,
    resolved,
    rows,
    view: {
      token,
      canSave,
      policy,
      course: course.name,
      archived: !!course.archivedAt,
      state,
      version: old.version,
      drafts: items.length - sources.length,
      needsPolicy: legacy.needsPolicy,
      history: legacy.history,
      rows: rows
        .filter((r) => !r.removed || r.pending || r.before !== null)
        .map(({ marks: _marks, recipient: _recipient, ...r }) => r),
    },
  };
}
export async function previewReview(
  db: PrismaClient,
  id: string,
  actor: string,
  input?: Request
) {
  return db.$transaction(
    async (tx) => (await build(tx, id, actor, input)).view,
    { isolationLevel: "RepeatableRead", timeout: 20000 }
  );
}
export type ReviewView = Awaited<ReturnType<typeof previewReview>>;

export async function confirmReview(
  db: PrismaClient,
  id: string,
  actor: string,
  input: Request,
  token: string,
  reason: string
) {
  reason = z.string().trim().min(5).max(500).parse(reason);
  z.string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(token);
  const requestId = "review:" + token;
  const signature = digest([
    id,
    actor,
    reason,
    input.policy.mode,
    input.policy.bounds,
    input.policy.rounding,
    input.proof && [
      input.proof.id,
      input.proof.earned,
      input.proof.possible,
      createHash("sha256").update(input.proof.file).digest("hex"),
    ],
  ]);
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CourseOffering" WHERE id=${id} FOR NO KEY UPDATE`;
      await reviewOwner(tx, id, actor);
      const prior = await tx.gradeRevision.findUnique({
        where: { requestId },
        select: { version: true, review: { select: { digest: true } } },
      });
      if (prior) {
        if (prior.review?.digest !== signature) throw Error("duplicate");
        return prior.version;
      }
      const { old, rows, view, sources, proof, resolved } = await build(
        tx,
        id,
        actor,
        input
      );
      if (view.token !== token) throw Error("stale");
      if (!view.canSave) throw Error("no_review");
      const version = old.version + 1;
      const rev = await tx.gradeRevision.create({
        data: {
          courseOfferingId: id,
          actorId: actor,
          version,
          requestId,
          event: "REVIEW",
          state: view.state,
          reason,
          ...view.policy,
          publishedAt: view.state === "PUBLISHED" ? new Date() : null,
          acknowledgedDrafts: view.drafts > 0,
          sourceItems: sources.map((i) => ({
            ...i,
            publishedAt: i.publishedAt!.toISOString(),
          })),
        },
      });
      await tx.gradeReview.create({
        data: {
          revisionId: rev.id,
          resolved,
          digest: signature,
          evidenceFor: proof?.id,
          evidence: proof ? Buffer.from(proof.file) : undefined,
        },
      });
      const results = rows.filter((r) => r.after !== null);
      if (results.length)
        await tx.gradeResult.createMany({
          data: results.map((r) => ({
            revisionId: rev.id,
            courseOfferingId: id,
            enrollmentId: r.id,
            grade: r.after!,
            marks: r.marks as Prisma.InputJsonValue,
            earned: BigInt(r.earned),
            possible: BigInt(r.possible),
          })),
        });
      const notices = rows.filter((r) => r.change);
      if (notices.length)
        await tx.gradeNoticeOutbox.createMany({
          data: notices.map((r) => ({
            revisionId: rev.id,
            recipientId: r.recipient,
            kind: "GRADE_CHANGED",
          })),
        });
      await tx.auditLog.create({
        data: {
          actorId: actor,
          actorRole: "TEACHER",
          action: "GRADE_REVIEW",
          targetType: "CourseOffering",
          targetId: id,
          reason,
          before: { version: old.version },
          after: { version, resolved, affected: notices.length },
        },
      });
      return version;
    },
    { timeout: 25000, isolationLevel: "Serializable" }
  );
}
