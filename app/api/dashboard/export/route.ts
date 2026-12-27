import { requireRole } from "@/lib/auth/guards";
import type { Session } from "@/lib/auth/permissions";
import { Forbidden, HttpError } from "@/lib/errors";
import { db } from "@/lib/db/client";
import { audit } from "@/lib/audit/log";
import { getRequestMeta } from "@/lib/utils/request";
import { auditExport } from "@/lib/dashboard/export-audit";
import { schoolExport } from "@/lib/dashboard/export-school";
import { teacherExport } from "@/lib/dashboard/export-teacher";
import { readTeacherQuery } from "@/lib/dashboard/teacher-insights";
import { ExportLimit, MAX_EXPORT_ROWS } from "@/lib/dashboard/export-model";
import {
  dashboardCsv,
  MAX_EXPORT_BYTES,
  validateSize,
} from "@/lib/dashboard/export-file";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
function fail(status: number) {
  return new Response(null, { status, headers });
}

async function checkAccess({ user }: Session, course?: string) {
  const account = await db.user.findUnique({
    where: {
      id: user.id,
      role: user.role,
      sessionVersion: user.sessionVersion ?? 0,
      isActive: true,
      accountStatus: "ACTIVE",
      deletedAt: null,
      ...(course ? { teacher: { courses: { some: { id: course } } } } : {}),
    },
    select: { id: true },
  });
  if (!account) throw new Forbidden();
}

// An explicit, same-origin user action only. Never export during link prefetch.
export async function POST(req: Request) {
  try {
    const source = req.headers.get("sec-fetch-site");
    if (source && source !== "same-origin") return fail(403);
    const version = req.headers.get("x-report-version");
    if (!version || !/^[0-9a-f]{64}$/.test(version)) return fail(400);
    const options = new URL(req.url).searchParams;
    const kind = options.get("kind");
    const format = options.get("format");
    if (
      (kind !== "teacher" && kind !== "school" && kind !== "audit") ||
      (format !== "csv" && format !== "pdf") ||
      options.size !== 2
    )
      return fail(400);
    const session = await requireRole([
      kind === "teacher" ? "TEACHER" : "ADMIN",
    ]);
    const raw = await req.text();
    if (raw.length > 8192) return fail(400);
    const filters = new URLSearchParams(raw);
    const params = Object.fromEntries(filters);
    if (Object.keys(params).length !== filters.size) return fail(400);
    const q = kind === "teacher" ? readTeacherQuery(params) : null;
    if (kind === "teacher" && !q?.course) return fail(400);
    await checkAccess(session, q?.course);
    const now = new Date();
    const reader = {
      teacher: teacherExport,
      school: schoolExport,
      audit: auditExport,
    }[kind];
    const sheet = await reader(params, now, MAX_EXPORT_ROWS);
    if (!sheet) return fail(400);
    if (sheet.rows.length > MAX_EXPORT_ROWS) throw new ExportLimit();
    if (sheet.version !== version) return fail(409);
    validateSize(sheet);
    const file =
      format === "csv"
        ? Buffer.from(dashboardCsv(sheet, now))
        : await (
            await import("@/lib/dashboard/export-pdf")
          ).dashboardPdf(sheet, now);
    if (file.length > MAX_EXPORT_BYTES) throw new ExportLimit();

    // Rendering can take time. Recheck live account and ownership before
    // releasing any bytes. Log the event only after assembling the entire file.
    const meta = await getRequestMeta();
    await checkAccess(session, q?.course);
    const report = q?.report ?? kind;
    await audit({
      actorId: session.user.id,
      actorRole: session.user.role,
      action:
        kind === "audit" ? "ADMIN_AUDIT_EXPORTED" : "CLASS_ANALYTICS_EXPORTED",
      targetType:
        kind === "teacher"
          ? "CourseOffering"
          : kind === "audit"
            ? "AuditLog"
            : "School",
      targetId: q?.course,
      after: {
        reportType: "dashboard_" + report + "_" + format,
        rowCount: sheet.rows.length,
        truncated: false,
      },
      ipAddress: meta.ipAddress ?? undefined,
      userAgent: meta.userAgent ?? undefined,
    });
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    return new Response(new Uint8Array(file), {
      headers: {
        ...headers,
        "Content-Type":
          format === "pdf" ? "application/pdf" : "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="beagle-' +
          report +
          "-" +
          stamp +
          "." +
          format +
          '"',
        "X-Report-Row-Count": String(sheet.rows.length),
      },
    });
  } catch (e) {
    if (e instanceof ExportLimit) return fail(413);
    if (e instanceof HttpError) return fail(e.status);
    return fail(500);
  }
}
