import "server-only";
import type { AccountStatus, Prisma, Role } from "@prisma/client";
import {
  DIRECTORY_STATUSES,
  ROLE_LABELS,
  directoryWhere,
} from "@/lib/admin/user-directory";
import { auditFilters } from "@/lib/audit/filters";
import type { AuditTier } from "@/lib/audit/tier";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { ExportLimit, MAX_EXPORT_ROWS, snapshot } from "./export-model";
import {
  bangkokDayKey,
  bangkokRange,
  type DashboardPeriod,
  type DateRange,
} from "./dates";

export const SCHOOL_PAGE_SIZE = 25;
export type SchoolDetailFilters = {
  view: "users" | "courses";
  role?: Role;
  status?: (typeof DIRECTORY_STATUSES)[number];
  lifecycle?: "active" | "archive";
  search?: string;
  page?: number;
  sort?: "name" | "createdAt";
  dir?: "asc" | "desc";
  /** Only set on drilldown from a creation cohort, never a current status. */
  created?: DateRange | null;
};

export type SchoolDetailRow = {
  id: string;
  name: string;
  detail: string;
  subjectCode?: string | null;
  learnerGroupLabel?: string | null;
  academicPeriodLabel?: string | null;
  role?: Role;
  status: AccountStatus | "active" | "archive";
  createdAt: Date;
  href: string;
};

function pageOf(requested: number, total: number) {
  return Math.min(requested, Math.max(1, Math.ceil(total / SCHOOL_PAGE_SIZE)));
}

/** Read one bounded set for the table and its all-page revision. For larger
 * sets keep SQL paging on screen; never let the export return a partial set. */
function windowFor(total: number, requested: number, limit?: number) {
  if (limit !== undefined && total > limit) throw new ExportLimit();
  const page = pageOf(requested, total);
  const all = total <= MAX_EXPORT_ROWS;
  const read: { take: number; skip?: number } = all
    ? { take: (limit ?? MAX_EXPORT_ROWS) + 1 }
    : { skip: (page - 1) * SCHOOL_PAGE_SIZE, take: SCHOOL_PAGE_SIZE };
  function result(records: SchoolDetailRow[], complete = all) {
    if (!complete) return { rows: records, page, total, revision: null };
    // An insert between count and read must not bypass the limit.
    if (limit !== undefined && records.length > limit) throw new ExportLimit();
    const current = pageOf(requested, records.length);
    return {
      rows:
        limit === undefined
          ? records.slice(
              (current - 1) * SCHOOL_PAGE_SIZE,
              current * SCHOOL_PAGE_SIZE
            )
          : records,
      page: current,
      total: records.length,
      revision: snapshot(records),
    };
  }
  return { read, result };
}

const profile = { select: { firstName: true, lastName: true } } as const;
const userFields = {
  id: true,
  identifier: true,
  role: true,
  accountStatus: true,
  createdAt: true,
  ...profile.select,
  admin: profile,
  teacher: profile,
  student: profile,
} as const;

function userRow(
  user: Prisma.UserGetPayload<{ select: typeof userFields }>
): SchoolDetailRow {
  const person = user.admin ?? user.teacher ?? user.student ?? user;
  const fullName = [person.firstName, person.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  const code = user.identifier.includes("@") ? "" : user.identifier;
  return {
    id: user.id,
    name: fullName || code || "ไม่ระบุชื่อ",
    detail: fullName ? code : "",
    role: user.role,
    status: user.accountStatus,
    createdAt: user.createdAt,
    href: "/admin/users/" + encodeURIComponent(user.id),
  };
}

export async function getSchoolDetails(
  {
    view,
    role,
    status,
    lifecycle,
    search = "",
    page: requested = 1,
    sort = "createdAt",
    dir = "desc",
    created,
  }: SchoolDetailFilters,
  exportLimit?: number
): Promise<{
  rows: SchoolDetailRow[];
  page: number;
  total: number;
  revision: string | null;
}> {
  await requireRole(["ADMIN"]);
  if (
    exportLimit !== undefined &&
    (!Number.isSafeInteger(exportLimit) ||
      exportLimit < 0 ||
      exportLimit > MAX_EXPORT_ROWS)
  )
    throw new ExportLimit();
  if (
    (view !== "users" && view !== "courses") ||
    (role !== undefined && !Object.hasOwn(ROLE_LABELS, role)) ||
    (status !== undefined && !DIRECTORY_STATUSES.includes(status)) ||
    (lifecycle !== undefined &&
      lifecycle !== "active" &&
      lifecycle !== "archive") ||
    (sort !== "name" && sort !== "createdAt") ||
    (dir !== "asc" && dir !== "desc") ||
    !Number.isSafeInteger(requested) ||
    requested < 1 ||
    (created != null && !(created.from < created.toExclusive))
  )
    throw new Error("invalid_school_filters");

  const text = search.trim().slice(0, 254);
  const dates = created
    ? { createdAt: { gte: created.from, lt: created.toExclusive } }
    : {};
  if (view === "users") {
    const where = {
      ...directoryWhere({ search: text, role, status }),
      ...dates,
    };
    const { read, result } = windowFor(
      await db.user.count({ where }),
      requested,
      exportLimit
    );
    // Older accounts store names only on the role-specific profile. Sorting
    // User.firstName in SQL would put these together as NULL, irrespective of name.
    if (sort === "name") {
      const users = await db.user.findMany({
        where,
        select: userFields,
        ...(exportLimit !== undefined ? { take: exportLimit + 1 } : {}),
      });
      const compare = new Intl.Collator("th").compare;
      const direction = dir === "asc" ? 1 : -1;
      const rows = users
        .map(userRow)
        .sort(
          (a, b) =>
            direction * compare(a.name, b.name) ||
            a.id.localeCompare(b.id, "en")
        );
      return result(rows, true);
    }
    const users = await db.user.findMany({
      where,
      select: userFields,
      orderBy: [{ createdAt: dir }, { id: "asc" }],
      ...read,
    });
    return result(users.map(userRow));
  }

  const term = {
    contains: text.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive" as const,
  };
  const where: Prisma.CourseOfferingWhereInput = {
    ...dates,
    ...(lifecycle
      ? { archivedAt: lifecycle === "active" ? null : { not: null } }
      : {}),
    ...(text
      ? {
          OR: [
            { name: term },
            { subjectCode: term },
            { learnerGroupLabel: term },
            { academicPeriodLabel: term },
          ],
        }
      : {}),
  };
  const { read, result } = windowFor(
    await db.courseOffering.count({ where }),
    requested,
    exportLimit
  );
  const courses = await db.courseOffering.findMany({
    where,
    select: {
      id: true,
      name: true,
      subjectCode: true,
      learnerGroupLabel: true,
      academicPeriodLabel: true,
      archivedAt: true,
      createdAt: true,
    },
    orderBy: [
      sort === "name" ? { name: dir } : { createdAt: dir },
      { id: "asc" },
    ],
    ...read,
  });
  const rows = courses.map(
    (course): SchoolDetailRow => ({
      id: course.id,
      name: course.name,
      subjectCode: course.subjectCode,
      learnerGroupLabel: course.learnerGroupLabel,
      academicPeriodLabel: course.academicPeriodLabel,
      detail: [
        course.subjectCode,
        course.learnerGroupLabel,
        course.academicPeriodLabel,
      ]
        .filter(Boolean)
        .join(" · "),
      status: course.archivedAt ? "archive" : "active",
      createdAt: course.createdAt,
      href: "/admin/courses/" + encodeURIComponent(course.id),
    })
  );
  return result(rows);
}

/** Convert the same Bangkok half-open range to the audit viewer’s inclusive minutes. */
export async function getAuditSummary(
  period: DashboardPeriod,
  now = new Date()
) {
  await requireRole(["ADMIN"]);
  const range = bangkokRange(period, now);
  const params = new URLSearchParams();
  if (range) {
    params.set("from", bangkokDayKey(range.from) + "T00:00");
    params.set(
      "to",
      bangkokDayKey(new Date(range.toExclusive.getTime() - 1)) + "T23:59"
    );
  }
  const href = "/admin/audit" + (range ? "?" + params : "");
  async function bucket(tier: AuditTier) {
    const filters = new URLSearchParams(params);
    filters.set("tier", tier);
    const parsed = auditFilters(filters);
    if (!parsed) throw new Error("invalid_dashboard_audit_window");
    const count = await db.auditLog.count({ where: parsed.where });
    return { count, link: "/admin/audit?" + filters };
  }
  const [critical, important, verbose] = await Promise.all([
    bucket("CRITICAL"),
    bucket("IMPORTANT"),
    bucket("VERBOSE"),
  ]);
  return {
    href,
    counts: {
      CRITICAL: critical.count,
      IMPORTANT: important.count,
      VERBOSE: verbose.count,
    },
    links: {
      CRITICAL: critical.link,
      IMPORTANT: important.link,
      VERBOSE: verbose.link,
    },
  };
}
