import Link from "next/link";
import {
  DIRECTORY_STATUSES,
  ROLE_LABELS,
  type directoryParams,
} from "@/lib/admin/user-directory";
import { STATUS_PRESENTATION } from "./account-status-badge";

export function UserFilters({
  basePath,
  params,
}: {
  basePath: string;
  params: ReturnType<typeof directoryParams>;
}) {
  const all = basePath === "/admin/users";
  return (
    <form
      key={JSON.stringify(params)}
      method="get"
      action={basePath}
      className="card flex flex-wrap items-end gap-3 p-4"
    >
      <label className="min-w-0 basis-full text-sm sm:min-w-56 sm:flex-1">
        ค้นหาผู้ใช้งาน
        <input
          type="search"
          name="search"
          maxLength={254}
          defaultValue={params.search}
          className="input mt-1"
          placeholder="ชื่อ นามสกุล อีเมล หรือชื่อเข้าสู่ระบบ"
        />
      </label>
      {all && (
        <label className="text-sm">
          บทบาท
          <select
            className="input mt-1"
            name="role"
            defaultValue={params.role ?? ""}
          >
            <option value="">ทุกบทบาท</option>
            {Object.entries(ROLE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="text-sm">
        สถานะบัญชี
        <select
          className="input mt-1"
          name="status"
          defaultValue={params.status ?? ""}
        >
          <option value="">ทุกสถานะ</option>
          {DIRECTORY_STATUSES.map((value) => (
            <option key={value} value={value}>
              {STATUS_PRESENTATION[value].label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn-secondary">
        ค้นหา
      </button>
      {(params.search || params.status || (all && params.role)) && (
        <Link className="btn-ghost btn-sm" href={basePath}>
          ล้างตัวกรอง
        </Link>
      )}
      {!all && (
        <Link className="btn-ghost btn-sm" href="/admin/users">
          ผู้ใช้งานทั้งหมด
        </Link>
      )}
    </form>
  );
}
