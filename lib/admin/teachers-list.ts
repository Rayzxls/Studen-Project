import { db } from "@/lib/db/client";
import type { AccountStatus } from "@/lib/account/status";
import { directoryWhere } from "./user-directory";

export interface TeacherListParams {
  search?: string;
  status?: AccountStatus;
  page?: number;
  pageSize?: number;
}

export interface TeacherListItem {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  accountStatus: AccountStatus;
  createdAt: Date;
  hasAvatar: boolean;
  courseCount: number;
}

export interface TeacherListResult {
  items: TeacherListItem[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

const DEFAULT_PAGE_SIZE = 20;

export async function listTeachers(
  params: TeacherListParams = {}
): Promise<TeacherListResult> {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(
    100,
    Math.max(5, params.pageSize ?? DEFAULT_PAGE_SIZE)
  );
  const skip = (page - 1) * pageSize;
  const search = params.search?.trim() ?? "";

  const where = {
    user: directoryWhere({ search, status: params.status, role: "TEACHER" }),
  };

  const [total, teachers] = await Promise.all([
    db.teacher.count({ where }),
    db.teacher.findMany({
      where,
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { userId: "asc" }],
      skip,
      take: pageSize,
      select: {
        userId: true,
        firstName: true,
        lastName: true,
        email: true,
        user: {
          select: {
            accountStatus: true,
            email: true,
            identifier: true,
            createdAt: true,
            profileImageId: true,
          },
        },
        _count: { select: { courses: true } },
      },
    }),
  ]);

  return {
    items: teachers.map((t) => ({
      userId: t.userId,
      firstName: t.firstName,
      lastName: t.lastName,
      email: t.user.email ?? t.email,
      accountStatus: t.user.accountStatus,
      createdAt: t.user.createdAt,
      hasAvatar: t.user.profileImageId !== null,
      courseCount: t._count.courses,
    })),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}
