import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db/client";
import {
  ExportLimit,
  MAX_EXPORT_ROWS,
  snapshot,
} from "@/lib/dashboard/export-model";
import { type AuditFilters, auditSegments } from "./filters";

const links = {
  id: true,
  actorId: true,
  targetType: true,
  targetId: true,
} as const;
type LinkedEvent = Prisma.AuditLogGetPayload<{ select: typeof links }>;

function accountTarget(type: string | null) {
  return (
    type === "User" || type === "ConsentAcceptance" || type === "PROFILE_IMAGE"
  );
}

// Never use the raw target of a failed login as a public identifier.
async function linkedAccounts(
  tx: Prisma.TransactionClient,
  events: LinkedEvent[]
) {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.actorId) ids.add(event.actorId);
    if (accountTarget(event.targetType) && event.targetId)
      ids.add(event.targetId);
  }
  const list = [...ids];
  const codes = new Map<string, string>();
  // The legacy CSV allows 50,000 events. Bound the IN clause for PostgreSQL.
  for (let i = 0; i < list.length; i += 5000) {
    const accounts = await tx.user.findMany({
      where: {
        id: { in: list.slice(i, i + 5000) },
        deletedAt: null,
        anonymizedAt: null,
        accountStatus: { notIn: ["ANONYMIZED", "TERMINATED"] },
        OR: [{ student: null }, { student: { anonymized: false } }],
      },
      select: { id: true, identifier: true },
    });
    for (const { id, identifier } of accounts) codes.set(id, identifier);
  }
  return codes;
}

// The log is append-only, but account identifiers, visibility and actor FKs
// can change. Detect changes anywhere in the selected set, not just page one.
function version(
  values: AuditFilters["values"],
  events: LinkedEvent[],
  codes: Map<string, string>
) {
  return snapshot({
    values,
    links: events
      .map(
        ({ id, actorId, targetType, targetId }) =>
          [id, actorId, targetType, targetId] as const
      )
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    identities: [...codes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  });
}

// Lightweight projection only: no reason, JSON snapshots or report rendering
// when the viewer opens. Larger exports are refused by the route (413).
export async function auditSnapshot(
  tx: Prisma.TransactionClient,
  { where, values }: AuditFilters,
  total: number
) {
  if (total > MAX_EXPORT_ROWS)
    return snapshot({ values, total, overLimit: true });
  const events = await tx.auditLog.findMany({
    where,
    select: links,
    take: MAX_EXPORT_ROWS,
  });
  return version(values, events, await linkedAccounts(tx, events));
}

export async function readAuditExport(filters: AuditFilters, limit: number) {
  const { events, codes } = await db.$transaction(
    async (tx) => {
      const parts = await auditSegments(tx, filters, 0, limit + 1);
      const events = (
        await Promise.all(
          parts.map((part) =>
            tx.auditLog.findMany({
              ...part,
              select: {
                ...links,
                timestamp: true,
                actorRole: true,
                action: true,
                before: true, // only auditRowTier uses before.scope
              },
            })
          )
        )
      ).flat();
      if (events.length > limit) throw new ExportLimit();
      return { events, codes: await linkedAccounts(tx, events) };
    },
    { isolationLevel: "RepeatableRead" }
  );

  function account(id: string | null) {
    if (!id) return null;
    const identifier = codes.get(id);
    if (!identifier) return "ไม่ระบุตัวตน";
    return identifier.includes("@") ? id : identifier;
  }

  return {
    version: version(filters.values, events, codes),
    events: events.map((event) => ({
      ...event,
      actorIdentifier: account(event.actorId),
      targetId: accountTarget(event.targetType)
        ? account(event.targetId)
        : event.targetId?.includes("@")
          ? null
          : event.targetId,
    })),
  };
}
