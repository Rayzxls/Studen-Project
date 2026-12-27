import { Prisma } from "@prisma/client";
import { z } from "zod";
import { actionsForTier, PRIVATE_MODERATION, type AuditTier } from "./tier";

export const auditOrder: Prisma.AuditLogOrderByWithRelationInput[] = [
  { timestamp: "desc" },
  { id: "asc" },
];

export const auditColumns = {
  timestamp: "เวลา",
  tier: "ระดับ",
  action: "รหัสเหตุการณ์",
  actor: "รหัสผู้กระทำ",
  target: "ประเภทเป้าหมาย",
  ip: "IP",
} as const;

/** SQL equivalent of tierForRow, applied before count/pagination. */
function tierWhere(tier: AuditTier): Prisma.AuditLogWhereInput {
  const { action, actorRole, scope } = PRIVATE_MODERATION;
  const critical = actionsForTier("CRITICAL");
  const important = actionsForTier("IMPORTANT");
  if (tier === "VERBOSE")
    return { action: { notIn: [...critical, ...important] } };
  const escalated = {
    action,
    actorRole,
    before: { path: ["scope"], equals: scope },
  };
  if (tier === "CRITICAL")
    return { OR: [{ action: { in: [...critical] } }, escalated] };
  // NOT alone misses legacy rows with a NULL actor, missing JSON or absent scope.
  return {
    action: { in: [...important] },
    OR: [
      { NOT: escalated },
      { actorRole: null },
      { before: { path: ["scope"], equals: Prisma.AnyNull } },
    ],
  };
}

const localMinute = z.iso.datetime({ local: true, precision: -1 }).length(16);
const text = z.string().trim().default("");
const schema = z.object({
  sort: z
    .enum(["timestamp", "tier", "action", "actor", "target", "ip"])
    .default("timestamp"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  action: text,
  actorId: text,
  actor: text,
  target: text,
  tier: z
    .string()
    .toUpperCase()
    .pipe(z.enum(["CRITICAL", "IMPORTANT", "VERBOSE", ""]))
    .default(""),
  from: localMinute.or(z.literal("")).default(""),
  to: localMinute.or(z.literal("")).default(""),
});

/** DateTimeField supplies inclusive Bangkok minutes. Never drop a bad filter. */
export function auditFilters(
  params: Record<string, unknown> | URLSearchParams
) {
  if (params instanceof URLSearchParams) {
    for (const key of Object.keys(schema.shape)) {
      if (params.getAll(key).length > 1) return null;
    }
    params = Object.fromEntries(params);
  }
  const parsed = schema.safeParse(params);
  if (!parsed.success) return null;
  const { from, to, action, actor, actorId, target, tier } = parsed.data;
  if (from && to && from > to) return null;
  const start = from ? new Date(from + "+07:00") : null;
  const end = to ? new Date(to + "+07:00") : null;
  const where: Prisma.AuditLogWhereInput = {};
  const contains = (value: string) => ({
    contains: value.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive" as const,
  });
  if (action) where.action = action;
  if (actorId) where.actorId = actorId;
  if (actor) where.actor = { identifier: contains(actor) };
  if (target)
    where.OR = [
      { targetType: contains(target) },
      { targetId: contains(target) },
      { targetLabel: contains(target) },
    ];
  if (tier) where.AND = tierWhere(tier);
  if (start || end) {
    where.timestamp = {
      ...(start && { gte: start }),
      ...(end && { lt: new Date(end.getTime() + 60_000) }),
    };
  }
  const { sort, dir } = parsed.data;
  const orderBy: Prisma.AuditLogOrderByWithRelationInput[] =
    sort === "timestamp" && dir === "desc"
      ? auditOrder
      : [
          ...(sort === "actor" ? [{ actor: { identifier: dir } }] : []),
          ...(sort === "target" ? [{ targetType: dir }] : []),
          ...(sort === "action" ? [{ action: dir }] : []),
          ...(sort === "ip" ? [{ ipAddress: dir }] : []),
          { timestamp: sort === "timestamp" ? dir : "desc" },
          { id: "asc" },
        ];
  return { where, values: parsed.data, start, end, orderBy };
}

export type AuditFilters = NonNullable<ReturnType<typeof auditFilters>>;

// Tier is computed, not a persisted column. Page over ordered, disjoint
// buckets so contextual escalation and ties are correct across pages too.
export async function auditSegments(
  tx: Prisma.TransactionClient,
  { values, where, orderBy }: AuditFilters,
  skip: number,
  take: number
) {
  const query = { where, orderBy, take, ...(skip && { skip }) };
  if (values.sort !== "tier" || values.tier) return [query];
  const tiers: AuditTier[] = ["CRITICAL", "IMPORTANT", "VERBOSE"];
  if (values.dir === "asc") tiers.reverse();
  const segments: (typeof query)[] = [];
  for (const tier of tiers) {
    const filter = { ...where, AND: tierWhere(tier) };
    const count = await tx.auditLog.count({ where: filter });
    const size = Math.min(take, count - skip);
    if (size > 0) {
      segments.push({ where: filter, orderBy, skip, take: size });
      take -= size;
      if (!take) break;
    }
    skip = Math.max(0, skip - count);
  }
  return segments;
}
