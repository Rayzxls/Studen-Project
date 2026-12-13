import type { Prisma, Role, AccountStatus } from "@prisma/client";
import { db } from "@/lib/db/client";

export const ROLE_LABELS = {
  ADMIN: "ผู้ดูแลระบบ",
  TEACHER: "ครู",
  STUDENT: "นักเรียน",
} as const;
export const DIRECTORY_STATUSES = [
  "ACTIVE",
  "SUSPENDED",
  "DELETION_PENDING",
] as const;
export type DirectoryParams = Record<string, string | string[] | undefined>;
export function directoryParams(params: DirectoryParams, fixedRole?: Role) {
  const { search, page, status, role } = params;
  return {
    search: typeof search === "string" ? search.trim().slice(0, 254) : "",
    role:
      fixedRole ??
      (typeof role === "string" && Object.hasOwn(ROLE_LABELS, role)
        ? (role as Role)
        : undefined),
    status: DIRECTORY_STATUSES.find((s) => s === status),
    page:
      typeof page === "string" && /^[1-9]\d{0,6}$/.test(page)
        ? Number(page)
        : 1,
  };
}

export function directoryWhere({
  search,
  role,
  status,
}: {
  search: string;
  role?: Role;
  status?: AccountStatus;
}): Prisma.UserWhereInput {
  // Retain the directory's existing exclusion of deleted and anonymized identities.
  return {
    role,
    deletedAt: null,
    anonymizedAt: null,
    NOT: { student: { is: { anonymized: true } } },
    accountStatus: status ?? { in: [...DIRECTORY_STATUSES] },
    AND: search
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => {
        const term = {
          contains: word.replace(/[\\%_]/g, "\\$&"),
          mode: "insensitive" as const,
        };
        const name = { OR: [{ firstName: term }, { lastName: term }] };
        return {
          OR: [
            { identifier: term },
            { email: term },
            { firstName: term },
            { lastName: term },
            { admin: name },
            { teacher: name },
            { teacher: { email: term } },
            { student: name },
          ],
        };
      }),
  };
}

export async function listDirectory(
  params: ReturnType<typeof directoryParams>
) {
  const where = directoryWhere(params);
  const pageSize = 20;
  const total = await db.user.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(params.page, pageCount);
  const names = { firstName: true, lastName: true } as const;
  const items = await db.user.findMany({
    where,
    skip: (page - 1) * pageSize,
    take: pageSize,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      role: true,
      identifier: true,
      email: true,
      ...names,
      accountStatus: true,
      admin: { select: names },
      teacher: { select: { ...names, email: true } },
      student: { select: names },
    },
  });
  return { items, total, page, pageCount };
}
