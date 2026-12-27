import "server-only";
import { auditColumns, auditFilters } from "@/lib/audit/filters";
import { actionLabel } from "@/lib/audit/label";
import { auditRowTier } from "@/lib/audit/tier";
import { ROLE_LABELS } from "@/lib/admin/user-directory";
import { requireRole } from "@/lib/auth/guards";
import { readAuditExport } from "@/lib/audit/report";
import type { ExportSheet } from "./export-model";

type Filters = NonNullable<ReturnType<typeof auditFilters>>;

export const auditDate = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function filterLabels({ start, end, values }: Filters) {
  const { tier, action, actor, actorId, target } = values;
  const formatMinute = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "short",
  }).format;
  return [
    start || end
      ? `เวลาไทย: ${start ? formatMinute(start) : "เริ่มบันทึก"} ถึง ${end ? formatMinute(end) : "ล่าสุด"}`
      : "เวลาไทย: ทุกช่วงเวลา",
    `ระดับ: ${tier || "ทั้งหมด"}`,
    ...(action && /^[A-Z][A-Z0-9_]*$/.test(action)
      ? ["เหตุการณ์: " + action]
      : []),
    // The search box can contain personal names, email addresses or private text.
    ...(actor || actorId ? ["กรองผู้กระทำแล้ว"] : []),
    ...(target ? ["กรองเป้าหมายแล้ว"] : []),
  ];
}

export async function auditExport(
  params: Record<string, string>,
  _now: Date,
  limit: number
): Promise<ExportSheet | null> {
  await requireRole(["ADMIN"]);
  const filters = auditFilters(params);
  if (!filters) return null;
  const { sort, dir } = filters.values;
  const { events, version } = await readAuditExport(filters, limit);
  const rows = events.map((event) => {
    const {
      timestamp,
      actorIdentifier,
      actorRole,
      action,
      targetId,
      targetType,
    } = event;
    return [
      auditDate.format(timestamp),
      auditRowTier(event),
      actionLabel(action as Parameters<typeof actionLabel>[0]),
      action,
      actorRole ? ROLE_LABELS[actorRole] : null,
      actorIdentifier,
      targetType,
      targetId,
    ];
  });
  return {
    title: "บันทึกกิจกรรมระบบ (Audit Log)",
    filters: filterLabels(filters),
    summary: [
      `${rows.length} เหตุการณ์`,
      sort === "timestamp"
        ? dir === "asc"
          ? "เรียงจากเก่าสุด"
          : "เรียงจากล่าสุด"
        : `เรียงตาม${auditColumns[sort]} (${dir === "asc" ? "น้อยไปมาก" : "มากไปน้อย"})`,
      "บัญชีที่ใช้อีเมลแสดงรหัสบัญชีแทน",
    ],
    headers: [
      "เวลาไทย",
      "ระดับ",
      "เหตุการณ์",
      "ประเภทเหตุการณ์",
      "บทบาท",
      "รหัสผู้กระทำ",
      "ประเภทเป้าหมาย",
      "รหัสเป้าหมาย",
    ],
    widths: [15, 9, 14, 16, 9, 13, 11, 13],
    rows,
    version,
  };
}
