import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import { ROLE_LABELS } from "@/lib/admin/user-directory";
import { STATUS_PRESENTATION } from "@/components/admin/account-status-badge";
import {
  SCHOOL_PAGE_SIZE,
  type getSchoolDetails,
} from "@/lib/dashboard/admin-details";
import { insightsHref, type Insights } from "@/lib/dashboard/admin-insights";

const date = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});
export function Records({
  data,
  q,
  dates,
}: {
  data: Awaited<ReturnType<typeof getSchoolDetails>>;
  q: Insights;
  dates: string;
}) {
  const users = q.view === "users";
  const link = (patch: Partial<Insights>) => insightsHref(q, patch, "#records");
  const context = new URLSearchParams(insightsHref(q).split("?")[1]);
  context.delete("search");
  const pages = Math.ceil(data.total / SCHOOL_PAGE_SIZE);
  const first = (data.page - 1) * SCHOOL_PAGE_SIZE + 1;
  const filters = users
    ? [
        q.role && ROLE_LABELS[q.role],
        q.status && STATUS_PRESENTATION[q.status].label,
      ]
    : [
        q.lifecycle &&
          (q.lifecycle === "active" ? "กำลังใช้งาน" : "สิ้นสุดแล้ว"),
      ];
  function sortHead(key: Insights["sort"], label: string) {
    const active = q.sort === key;
    const Icon = !active ? ArrowUpDown : q.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th
        scope="col"
        aria-sort={
          active ? (q.dir === "asc" ? "ascending" : "descending") : undefined
        }
      >
        <Link
          className="inline-flex min-h-11 items-center gap-2 hover:text-blue-700"
          href={link({
            sort: key,
            dir: active && q.dir === "asc" ? "desc" : "asc",
          })}
        >
          {label}
          <Icon size={15} aria-hidden />
        </Link>
      </th>
    );
  }
  return (
    <section id="records" className="ad-panel p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          รายละเอียด{users ? "ผู้ใช้งาน" : "รายวิชา"}{" "}
          <span className="text-sm font-medium text-ink-soft">
            ({data.total.toLocaleString("th-TH")})
          </span>
        </h2>
        <nav aria-label="เลือกรายละเอียด" className="flex rounded-xl bg-bg p-1">
          {(["users", "courses"] as const).map((view) => (
            <Link
              key={view}
              aria-current={q.view === view ? "page" : undefined}
              href={link({ view, search: "" })}
              className={
                "grid min-h-11 place-items-center rounded-lg px-4 text-sm font-semibold " +
                (q.view === view
                  ? "bg-surface text-blue-700 shadow-sm"
                  : "text-ink-soft hover:text-blue-700")
              }
            >
              {view === "users" ? "ผู้ใช้งาน" : "รายวิชา"}
            </Link>
          ))}
        </nav>
      </div>
      <div className="my-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          <span>
            {[
              q.scope === "created" ? "สร้างใหม่ · " + dates : "สถานะปัจจุบัน",
              ...filters,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {(filters.some(Boolean) || q.scope === "created" || q.search) && (
            <Link
              className="ad-link"
              href={link({
                scope: "current",
                search: "",
                ...(users
                  ? { role: undefined, status: undefined }
                  : { lifecycle: undefined }),
              })}
            >
              <X size={15} aria-hidden /> ล้างเงื่อนไข
            </Link>
          )}
        </div>
        <form
          action="/admin/dashboard#records"
          className="flex w-full gap-2 sm:max-w-96"
          key={insightsHref(q)}
        >
          {Array.from(context, ([name, value]) => (
            <input type="hidden" key={name} name={name} value={value} />
          ))}
          <label className="min-w-0 flex-1">
            <span className="sr-only">
              ค้นหา{users ? "ผู้ใช้งาน" : "รายวิชา"}
            </span>
            <input
              className="min-h-11 w-full rounded-xl border border-hairline-strong bg-surface px-3 placeholder:text-ink-soft sm:text-sm"
              type="search"
              name="search"
              maxLength={254}
              placeholder={users ? "ชื่อหรือรหัสผู้ใช้" : "ชื่อหรือรหัสวิชา"}
              defaultValue={q.search}
            />
          </label>
          <button type="submit" className="ad-primary">
            <Search size={16} aria-hidden /> ค้นหา
          </button>
        </form>
      </div>
      <table className="block w-full text-left text-sm sm:table sm:table-fixed">
        <caption className="sr-only">
          {users ? "บัญชีผู้ใช้งาน" : "รายวิชา"}ที่ตรงกับตัวกรอง
        </caption>
        <thead className="block bg-bg text-ink-soft sm:table-header-group">
          <tr className="flex justify-between px-3 sm:table-row sm:[&>th]:px-3 [&>th]:font-semibold">
            {sortHead("name", users ? "ชื่อผู้ใช้" : "รายวิชา")}
            {users && <th className="hidden sm:table-cell sm:w-1/6">ประเภท</th>}
            <th className="hidden sm:table-cell sm:w-1/5">สถานะ</th>
            {sortHead("createdAt", "วันที่สร้าง")}
          </tr>
        </thead>
        <tbody className="block divide-y divide-hairline sm:table-row-group">
          {data.rows.map((r) => (
            <tr
              key={r.id}
              className="grid grid-cols-[1fr_auto] items-center gap-x-2 px-1 py-3 [overflow-wrap:anywhere] hover:bg-blue-50 sm:table-row sm:[&>td]:p-3"
            >
              <td className="col-span-2 min-w-0">
                <Link
                  className="inline-flex min-h-11 flex-col justify-center font-semibold text-blue-700 hover:underline"
                  href={r.href}
                >
                  {r.name}
                  {r.detail && (
                    <span className="text-xs font-normal text-ink-soft">
                      {r.detail}
                    </span>
                  )}
                </Link>
              </td>
              {users && <td>{r.role && ROLE_LABELS[r.role]}</td>}
              <td>
                <span
                  className={
                    "inline-block rounded-lg px-2 py-1 text-sm font-medium " +
                    (r.status === "ACTIVE" || r.status === "active"
                      ? "bg-green-50 text-green-700"
                      : r.status === "archive"
                        ? "bg-bg text-ink-soft"
                        : "bg-orange-50 text-orange-700")
                  }
                >
                  {r.status === "active"
                    ? "กำลังใช้งาน"
                    : r.status === "archive"
                      ? "สิ้นสุดแล้ว"
                      : STATUS_PRESENTATION[r.status].label}
                </span>
              </td>
              <td className="text-ink-soft">{date.format(r.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!data.total ? (
        <p className="py-8 text-center text-sm text-ink-soft">
          ไม่พบรายการ ลองเปลี่ยนตัวกรองหรือคำค้นหา
        </p>
      ) : (
        <nav
          aria-label="หน้ารายการ"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 text-sm"
        >
          <span>
            {first}–{first + data.rows.length - 1} จาก{" "}
            {data.total.toLocaleString("th-TH")} รายการ
          </span>
          <div className="flex items-center gap-3">
            {data.page > 1 && (
              <Link className="ad-link" href={link({ page: data.page - 1 })}>
                <ChevronLeft size={16} aria-hidden />
                ก่อนหน้า
              </Link>
            )}
            <span>
              หน้า {data.page}/{pages}
            </span>
            {data.page < pages && (
              <Link className="ad-link" href={link({ page: data.page + 1 })}>
                ถัดไป
                <ChevronRight size={16} aria-hidden />
              </Link>
            )}
          </div>
        </nav>
      )}
    </section>
  );
}
