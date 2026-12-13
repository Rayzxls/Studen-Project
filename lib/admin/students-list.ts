import { db } from "@/lib/db/client";
import type { AccountStatus } from "@/lib/account/status";
import { directoryWhere } from "./user-directory";

export interface StudentListParams {
  search?: string;
  status?: AccountStatus;
  page?: number;
  pageSize?: number;
}

export interface StudentListItem {
  userId: string;
  firstName: string;
  lastName: string;
  accountStatus: AccountStatus;
  createdAt: Date;
  hasAvatar: boolean;
  enrolledCount: number;
  identifier: string;
}

export interface StudentListResult {
  items: StudentListItem[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

const DEFAULT_PAGE_SIZE = 20;

export async function listStudents(
  params: StudentListParams = {}
): Promise<StudentListResult> {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(
    100,
    Math.max(5, params.pageSize ?? DEFAULT_PAGE_SIZE)
  );
  const skip = (page - 1) * pageSize;
  const search = params.search?.trim() ?? "";

  const where = {
    user: directoryWhere({ search, status: params.status, role: "STUDENT" }),
  };

  const [total, students] = await Promise.all([
    db.student.count({ where }),
    db.student.findMany({
      where,
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { userId: "asc" }],
      skip,
      take: pageSize,
      select: {
        userId: true,
        firstName: true,
        lastName: true,
        anonymized: true,
        user: {
          select: {
            accountStatus: true,
            email: true,
            identifier: true,
            createdAt: true,
            profileImageId: true,
          },
        },
        _count: { select: { enrollments: true } },
      },
    }),
  ]);

  return {
    items: students.map((s) => ({
      userId: s.userId,
      firstName: s.firstName,
      lastName: s.lastName,
      accountStatus: s.user.accountStatus,
      createdAt: s.user.createdAt,
      hasAvatar: s.user.profileImageId !== null,
      identifier: s.user.email ?? s.user.identifier,
      enrolledCount: s._count.enrollments,
    })),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}
