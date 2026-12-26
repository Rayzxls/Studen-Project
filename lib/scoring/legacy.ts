import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  gradeForCourseOffering,
  publishedTotals,
  DEFAULT_GRADE_THRESHOLDS,
} from "./calc";
import {
  standardPolicy,
  resolveThresholds,
  type GradePolicy,
} from "./publication";
import { z } from "zod";

export type Tx = Prisma.TransactionClient;
// Restrict student reads in SQL: no classmates' snapshots, proof or reasons.
export async function ownReview(tx: Tx, id: string, student: string) {
  const [row] = await tx.$queryRaw<
    { pending: boolean; needsPolicy: boolean; original: Origin | null }[]
  >`
 SELECT ((i.snapshot->'conflicts') ? e.id AND NOT EXISTS (
   SELECT FROM "GradeReview" g JOIN "GradeRevision" r ON r.id=g."revisionId"
   WHERE r."courseOfferingId"=i."courseOfferingId" AND e.id=ANY(g.resolved))) AS pending,
 ((i.snapshot->>'incomplete')::boolean AND NOT EXISTS (
   SELECT FROM "GradeReview" g JOIN "GradeRevision" r ON r.id=g."revisionId"
   WHERE r."courseOfferingId"=i."courseOfferingId")) AS "needsPolicy",
 (SELECT x FROM jsonb_array_elements(i.snapshot->'rows') x WHERE x->>'id'=e.id) AS original
 FROM "GradeLegacyImport" i JOIN "Enrollment" e ON e."courseOfferingId"=i."courseOfferingId"
 WHERE i."courseOfferingId"=${id} AND e."studentId"=${student}`; // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
  return row;
}
export const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export type Origin = {
  id: string;
  course: number | null;
  history: number | null;
  earned: number;
  possible: number;
  removed: string | null;
  needsProof: boolean;
  marks: Record<string, number | null>;
};
export type Snapshot = {
  incomplete: boolean;
  conflicts: string[];
  rows: Origin[];
  rules: unknown;
};
const rulesSchema = z
  .array(
    z.object({
      minPercent: z.number().min(0).max(100),
      grade: z
        .number()
        .refine((v) => DEFAULT_GRADE_THRESHOLDS.some((t) => t.grade === v)),
    })
  )
  .min(1);

// No web entry point. A dry run and an unchanged digest are mandatory.
// Run with writes paused; a changed source or existing unrelated history stops import.
export async function importLegacy(
  db: PrismaClient,
  id: string,
  expectedDigest?: string
) {
  return db.$transaction(
    async (tx) => {
      if (expectedDigest)
        await tx.$queryRaw`SELECT id FROM "CourseOffering" WHERE id=${id} FOR UPDATE`;
      const course = await tx.courseOffering.findUniqueOrThrow({
        where: { id },
        select: { gradeRulesJson: true, archivedAt: true },
      });
      const items = await tx.scoreItem.findMany({
        where: { courseOfferingId: id },
        orderBy: { id: "asc" },
        select: {
          id: true,
          name: true,
          publishedAt: true,
          fullScore: true,
          updatedAt: true,
          assignment: { select: { deletedAt: true, cancelledAt: true } },
        },
      });
      if (
        items.some(
          (i) =>
            i.fullScore <= 0 ||
            i.assignment?.cancelledAt ||
            i.assignment?.deletedAt
        )
      )
        throw Error("review_source_items");
      const members = await tx.enrollment.findMany({
        where: { courseOfferingId: id },
        orderBy: { id: "asc" },
        select: {
          id: true,
          studentId: true, // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
          removedAt: true,
          scoreEntries: {
            orderBy: { scoreItemId: "asc" },
            select: { scoreItemId: true, value: true, updatedAt: true },
          },
        },
      });
      const signature = digest([course, items, members]);
      if (expectedDigest && expectedDigest !== signature) throw Error("stale");
      const previous = await tx.gradeLegacyImport.findUnique({
        where: { courseOfferingId: id },
      });
      if (previous && previous.digest !== signature)
        throw Error("source_changed");
      const rules =
        course.gradeRulesJson === null
          ? [...DEFAULT_GRADE_THRESHOLDS]
          : rulesSchema
              .parse(course.gradeRulesJson)
              .sort((a, b) => b.minPercent - a.minPercent);
      let policy: GradePolicy = standardPolicy,
        incomplete = false;
      if (course.gradeRulesJson !== null) {
        const custom = {
          ...standardPolicy,
          mode: "CUSTOM" as const,
          bounds: rules.map((r) => r.minPercent).reverse(),
        };
        try {
          if (
            !resolveThresholds(custom).every(
              (t, i) => t.grade === rules[i].grade
            )
          )
            throw Error("levels");
          policy = custom;
        } catch {
          incomplete = true;
        }
      }
      const published = items.length > 0 && items.every((i) => i.publishedAt);
      const sources = items.filter((i) => i.publishedAt);
      const rows: Origin[] = [],
        conflicts: string[] = [];
      for (const m of members) {
        const marks = new Map(
          m.scoreEntries.map((e) => [e.scoreItemId, e.value])
        );
        if (
          m.scoreEntries.some(
            (e) =>
              e.value < 0 ||
              !items.some(
                (i) => i.id === e.scoreItemId && i.fullScore >= e.value
              )
          )
        )
          throw Error("invalid_mark");
        if (m.removedAt && !m.scoreEntries.length) continue;
        const courseGrade = gradeForCourseOffering(items, m.scoreEntries).grade;
        const history = gradeForCourseOffering(
          items,
          m.scoreEntries,
          rules
        ).grade;
        const needsProof =
          !!m.removedAt &&
          (sources.some(
            (i) => i.updatedAt > m.removedAt! || i.publishedAt! > m.removedAt!
          ) ||
            m.scoreEntries.some((e) => e.updatedAt > m.removedAt!));
        if (published && (courseGrade !== history || needsProof))
          conflicts.push(m.id);
        rows.push({
          id: m.id,
          course: courseGrade,
          history,
          removed: m.removedAt?.toISOString() ?? null,
          needsProof,
          ...publishedTotals(items, m.scoreEntries),
          marks: Object.fromEntries(
            sources.map((i) => [i.id, marks.get(i.id) ?? null])
          ),
        });
      }
      const snapshot: Snapshot = {
        incomplete,
        conflicts,
        rows,
        rules: course.gradeRulesJson,
      };
      const plan = {
        digest: signature,
        incomplete,
        conflicts: conflicts.length,
        published,
        people: rows.length,
      };
      if (!expectedDigest) return plan;
      if (previous) {
        if (
          !(await tx.gradeRevision.findFirst({
            where: { courseOfferingId: id, version: 1, event: "LEGACY" },
          }))
        )
          throw Error("missing_legacy");
        return plan;
      }
      if (await tx.gradeRevision.count({ where: { courseOfferingId: id } }))
        throw Error("already_versioned");
      await tx.gradeLegacyImport.create({
        data: {
          courseOfferingId: id,
          digest: signature,
          snapshot: snapshot as Prisma.InputJsonValue,
        },
      });
      const revision = await tx.gradeRevision.create({
        data: {
          courseOfferingId: id,
          version: 1,
          event: "LEGACY",
          state: published ? "PUBLISHED" : "PENDING",
          requestId: "legacy:" + id,
          ...policy,
          bounds: [...policy.bounds],
          sourceItems: sources.map((i) => ({
            id: i.id,
            name: i.name,
            fullScore: i.fullScore,
            publishedAt: i.publishedAt!.toISOString(),
          })),
        },
      });
      const results = rows.filter(
        (r) => r.history !== null && !conflicts.includes(r.id)
      );
      if (results.length)
        await tx.gradeResult.createMany({
          data: results.map((r) => ({
            courseOfferingId: id,
            revisionId: revision.id,
            enrollmentId: r.id,
            grade: r.history!,
            earned: BigInt(r.earned),
            possible: BigInt(r.possible),
            marks: r.marks,
          })),
        });
      return plan;
    },
    { isolationLevel: "Serializable", timeout: 30000 }
  );
}

export async function legacyStatus(tx: Tx, id: string) {
  const source = await tx.gradeLegacyImport.findUnique({
    where: { courseOfferingId: id },
  });
  if (!source) return null;
  const snapshot = source.snapshot as unknown as Snapshot;
  const reviews = await tx.gradeReview.findMany({
    where: { revision: { courseOfferingId: id } },
    select: {
      resolved: true,
      evidenceFor: true,
      revision: {
        select: { id: true, version: true, reason: true, createdAt: true },
      },
    },
    orderBy: { revision: { version: "desc" } },
  });
  const done = new Set(reviews.flatMap((r) => r.resolved));
  const pending = snapshot.conflicts.filter((e) => !done.has(e));
  return {
    snapshot,
    pending,
    history: reviews,
    needsPolicy: snapshot.incomplete && !reviews.length,
  };
}
