import { auditFilters } from "@/lib/audit/filters";
import { auditRowTier } from "@/lib/audit/tier";
import { buildCsv } from "@/lib/report/csv";
import { readAuditExport } from "@/lib/audit/report";
import { ExportLimit } from "@/lib/dashboard/export-model";
import { audit } from "@/lib/audit/log";
import { requireRole } from "@/lib/auth/guards";
import { Unauthorized, Forbidden, HttpError } from "@/lib/errors";
import { getRequestMeta } from "@/lib/utils/request";

// Fetch one extra row to distinguish exactly-full from incomplete exports.
const MAX_ROWS = 50_000;

export async function GET(req: Request) {
  let session;
  try {
    session = await requireRole(["ADMIN"]);
  } catch (err) {
    if (err instanceof Unauthorized) {
      return new Response("unauthorized", { status: 401 });
    }
    if (err instanceof Forbidden) {
      return new Response("forbidden", { status: 403 });
    }
    throw err;
  }
  const meta = await getRequestMeta();

  const filters = auditFilters(new URL(req.url).searchParams);
  if (!filters) return new Response("invalid_audit_filters", { status: 400 });
  const { values, start, end } = filters;
  const { action, actorId, actor, target, tier } = values;

  let rows;
  try {
    rows = (await readAuditExport(filters, MAX_ROWS)).events;
    const current = await requireRole(["ADMIN"]);
    if (session.user.id !== current.user.id)
      return new Response("forbidden", { status: 403 });
  } catch (err) {
    if (err instanceof ExportLimit) {
      return new Response(
        "มีข้อมูลเกิน 50,000 รายการ โปรดกรองข้อมูลเพิ่มเติม",
        { status: 413 }
      );
    }
    if (err instanceof HttpError) {
      return new Response(err.message, { status: err.status });
    }
    throw err;
  }

  // Read the complete result before logging, so the export cannot include itself.
  const filterSnapshot = {
    action: /^[A-Z][A-Z0-9_]*$/.test(action) ? action : null,
    actorFiltered: Boolean(actorId || actor),
    targetFiltered: Boolean(target),
    tier: tier || null,
    from: start?.toISOString() ?? null,
    to: end?.toISOString() ?? null,
    rowCount: rows.length,
    truncated: false,
  };
  await audit({
    actorId: session.user.id,
    actorRole: "ADMIN",
    action: "ADMIN_AUDIT_EXPORTED",
    targetType: "AuditLog",
    after: filterSnapshot,
    ipAddress: meta.ipAddress ?? undefined,
    userAgent: meta.userAgent ?? undefined,
  });

  const body = buildCsv(
    [
      "id",
      "timestamp",
      "action",
      "tier",
      "actorRole",
      "actorIdentifier",
      "targetType",
      "targetId",
    ],
    rows.map((row) => [
      row.id,
      row.timestamp.toISOString(),
      row.action,
      auditRowTier(row),
      row.actorRole,
      row.actorIdentifier,
      row.targetType,
      row.targetId,
    ])
  );

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="audit-${stamp}.csv"`,
      "X-Audit-Row-Count": String(rows.length),
      "X-Audit-Truncated": "false",
      "Cache-Control": "private, no-store",
    },
  });
}
