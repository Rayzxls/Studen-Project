import "server-only";
import { directoryWhere } from "@/lib/admin/user-directory";
import { auditFilters } from "@/lib/audit/filters";
import { db } from "@/lib/db/client";
import { bangkokDayKey, bangkokRange } from "./dates";

export type AdminStats = {
  courseCount: number;
  teacherCount: number;
  studentCount: number;
  criticalAuditsLast7d: number;
  criticalAuditHref: string;
};

/** Use the same directory filters and shareable event window as the linked lists. */
export async function getAdminStats(now = new Date()): Promise<AdminStats> {
  const { from } = bangkokRange({ preset: "7d" }, now);
  const params = new URLSearchParams({
    tier: "CRITICAL",
    from: bangkokDayKey(from) + "T00:00",
    to: bangkokDayKey(now) + "T23:59",
  });
  const audit = auditFilters(params);
  if (!audit) throw new Error("invalid_dashboard_audit_window");
  const [courseCount, teacherCount, studentCount, criticalAuditsLast7d] =
    await Promise.all([
      db.courseOffering.count({ where: { archivedAt: null } }),
      db.teacher.count({
        where: { user: directoryWhere({ search: "", role: "TEACHER" }) },
      }),
      db.student.count({
        where: { user: directoryWhere({ search: "", role: "STUDENT" }) },
      }),
      db.auditLog.count({ where: audit.where }),
    ]);
  return {
    courseCount,
    teacherCount,
    studentCount,
    criticalAuditsLast7d,
    criticalAuditHref: "/admin/audit?" + params,
  };
}
