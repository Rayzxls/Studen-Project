import Link from "next/link";

import { listStudents } from "@/lib/admin/students-list";
import { PaginationLinks } from "@/components/pagination";
import { UserAvatar } from "@/components/profile/user-avatar";
import { AccountStatusBadge } from "@/components/admin/account-status-badge";

import { UserFilters } from "@/components/admin/user-filters";
import {
  directoryParams,
  type DirectoryParams,
} from "@/lib/admin/user-directory";
import { requireRole } from "@/lib/auth/guards";
interface PageProps {
  searchParams: Promise<DirectoryParams>;
}

export default async function AdminStudentsPage({ searchParams }: PageProps) {
  await requireRole(["ADMIN"]);
  const params = directoryParams(await searchParams, "STUDENT");
  const { search, status } = params;
  const result = await listStudents(params);
  const dateFmt = new Intl.DateTimeFormat("th-TH", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <div className="animate-fade-in p-6 md:p-10 space-y-5">
      <div>
        <h1 className="text-3xl font-medium tracking-tight">นักเรียน</h1>
        <p className="mt-1 text-sm text-ink-soft">
          ทั้งหมด {result.total.toLocaleString("th-TH")} คน
        </p>
      </div>

      <UserFilters basePath="/admin/students" params={params} />

      {/* Table */}
      {result.items.length === 0 ? (
        <div className="card-flat p-10 text-center">
          <p className="text-sm text-ink-soft">
            {search || status
              ? "ไม่พบนักเรียนที่ตรงกับตัวกรอง"
              : "ยังไม่มีนักเรียนในระบบ"}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>ชื่อ-นามสกุล</th>
                <th>อีเมล / ชื่อเข้าสู่ระบบ</th>
                <th>วิชาที่ลงทะเบียน</th>
                <th>สมัครเมื่อ</th>
                <th>สถานะ</th>
                <th>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((s) => (
                <tr key={s.userId}>
                  <td>
                    <Link
                      href={`/admin/users/${s.userId}`}
                      className="inline-flex items-center gap-2 font-medium text-black hover:underline"
                    >
                      <UserAvatar
                        userId={s.userId}
                        hasImage={s.hasAvatar}
                        size={26}
                      />
                      {s.firstName} {s.lastName}
                    </Link>
                  </td>
                  <td className="text-sm">{s.identifier}</td>
                  <td className="text-sm">{s.enrolledCount}</td>
                  <td className="text-xs text-ink-soft whitespace-nowrap">
                    {dateFmt.format(s.createdAt)}
                  </td>
                  <td>
                    <AccountStatusBadge status={s.accountStatus} />
                  </td>
                  <td>
                    <Link
                      href={`/admin/users/${s.userId}`}
                      className="btn-ghost btn-sm"
                    >
                      ดูข้อมูล
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <PaginationLinks
        basePath="/admin/students"
        page={result.page}
        pageCount={result.pageCount}
        searchParams={{ search, status }}
      />
    </div>
  );
}
