import "server-only";
import type { Role } from "@prisma/client";
import {
  DIRECTORY_STATUSES,
  directoryWhere,
  ROLE_LABELS,
} from "@/lib/admin/user-directory";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { bangkokDayKey, bangkokRange, type DashboardPeriod } from "./dates";

type SchoolFilters = {
  role?: Role;
  status?: (typeof DIRECTORY_STATUSES)[number];
  lifecycle?: "active" | "archive";
  period?: DashboardPeriod;
};

/** On-demand school report. Counts reflect current directory membership,
 * while date filters affect only creation events in the selected cohort. */
export async function getSchoolMetrics(
  { role, status, lifecycle, period = { preset: "30d" } }: SchoolFilters = {},
  now = new Date()
) {
  await requireRole(["ADMIN"]);
  if (
    (role !== undefined && !Object.hasOwn(ROLE_LABELS, role)) ||
    (status !== undefined && !DIRECTORY_STATUSES.includes(status)) ||
    (lifecycle !== undefined &&
      lifecycle !== "active" &&
      lifecycle !== "archive")
  ) {
    throw new Error("invalid_school_filters");
  }
  const range = bangkokRange(period, now);
  const dates = range
    ? { createdAt: { gte: range.from, lt: range.toExclusive } }
    : {};
  const users = directoryWhere({ search: "", role, status });
  const active = { archivedAt: null };
  const archive = { archivedAt: { not: null } };
  const courses =
    lifecycle === "active" ? active : lifecycle === "archive" ? archive : {};
  const [
    groups,
    anonymizedTotal,
    activeCount,
    archiveCount,
    accountsCreated,
    coursesCreated,
  ] = await Promise.all([
    db.user.groupBy({
      by: ["role", "accountStatus"],
      where: users,
      orderBy: [{ role: "asc" }, { accountStatus: "asc" }],
      _count: { _all: true },
    }),
    db.user.count({
      where: {
        OR: [
          { accountStatus: "ANONYMIZED" },
          { anonymizedAt: { not: null } },
          { student: { is: { anonymized: true } } },
        ],
      },
    }),
    lifecycle === "archive" ? 0 : db.courseOffering.count({ where: active }),
    lifecycle === "active" ? 0 : db.courseOffering.count({ where: archive }),
    db.user.findMany({
      where: { ...users, ...dates },
      select: { createdAt: true },
    }),
    db.courseOffering.findMany({
      where: { ...courses, ...dates },
      select: { createdAt: true },
    }),
  ]);
  const trend = new Map<
    string,
    { day: string; accounts: number; courses: number }
  >();
  function increment(key: "accounts" | "courses", rows: { createdAt: Date }[]) {
    for (const { createdAt } of rows) {
      const day = bangkokDayKey(createdAt);
      const bucket = trend.get(day) ?? { day, accounts: 0, courses: 0 };
      bucket[key]++;
      trend.set(day, bucket);
    }
  }
  increment("accounts", accountsCreated);
  increment("courses", coursesCreated);
  return {
    accounts: groups.map(({ role, accountStatus, _count }) => ({
      role,
      status: accountStatus,
      count: _count._all,
    })),
    anonymizedTotal,
    courses: { active: activeCount, archive: archiveCount },
    created: [...trend.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}
