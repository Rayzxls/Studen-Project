import Link from "next/link";
import { requireRole } from "@/lib/auth/guards";
import {
  listDirectory,
  directoryParams,
  ROLE_LABELS,
  type DirectoryParams,
} from "@/lib/admin/user-directory";
import { UserFilters } from "@/components/admin/user-filters";
import { AccountStatusBadge } from "@/components/admin/account-status-badge";
import { PaginationLinks } from "@/components/pagination";

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<DirectoryParams>;
}) {
  await requireRole(["ADMIN"]);
  const params = directoryParams(await searchParams);
  const { search, role, status } = params;
  const { items, total, page, pageCount } = await listDirectory(params);
  return (
    <div className="animate-fade-in space-y-5 p-6 md:p-10">
      <header>
        <h1 className="text-3xl font-medium tracking-tight">
          ผู้ใช้งานทั้งหมด
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          พบ {total.toLocaleString("th-TH")} บัญชี ·
          ไม่รวมบัญชีที่ลบหรือทำเป็นนิรนามแล้ว
        </p>
      </header>
      <UserFilters basePath="/admin/users" params={params} />
      {!items.length ? (
        <p className="card-flat p-10 text-center">
          ไม่พบผู้ใช้งานที่ตรงกับตัวกรอง
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>ชื่อ-นามสกุล</th>
                <th>อีเมล / ชื่อเข้าสู่ระบบ</th>
                <th>บทบาท</th>
                <th>สถานะ</th>
                <th>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((user) => {
                const profile =
                  user.admin ?? user.teacher ?? user.student ?? user;
                const name =
                  [profile.firstName, profile.lastName]
                    .filter(Boolean)
                    .join(" ") || user.identifier;
                const email = user.email ?? user.teacher?.email;
                return (
                  <tr key={user.id}>
                    <td>
                      <Link
                        className="font-medium hover:underline"
                        href={`/admin/users/${user.id}`}
                      >
                        {name}
                      </Link>
                    </td>
                    <td>
                      {email || user.identifier}
                      {email && email !== user.identifier && (
                        <div className="text-xs text-ink-soft">
                          {user.identifier}
                        </div>
                      )}
                    </td>
                    <td>{ROLE_LABELS[user.role]}</td>
                    <td>
                      <AccountStatusBadge status={user.accountStatus} />
                    </td>
                    <td>
                      <Link
                        href={`/admin/users/${user.id}`}
                        className="btn-ghost btn-sm"
                      >
                        ดูข้อมูล
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <PaginationLinks
        basePath="/admin/users"
        page={page}
        pageCount={pageCount}
        searchParams={{ search, role, status }}
      />
    </div>
  );
}
