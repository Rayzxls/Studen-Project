import Link from "next/link";
import { ArrowLeft, ArrowDownUp } from "lucide-react";
import { getTeacherRoster } from "@/lib/dashboard/teacher-roster";
import {
  readTeacherQuery,
  teacherRows,
  type TeacherParams,
} from "@/lib/dashboard/teacher-insights";

export async function TeacherRoster({ params }: { params: TeacherParams }) {
  const q = readTeacherQuery({
    search: params.search,
    dir: params.dir,
    page: params.page,
  });
  if (!q)
    return (
      <Link className="tw-link" href="/dashboard/insights?list=students">
        ล้างตัวกรองรายชื่อ
      </Link>
    );
  const students = await getTeacherRoster();
  const { page, pages, total, rows } = teacherRows(
    students.map((s) => ({
      ...s,
      status: "active",
      values: { name: s.name },
      search: [s.name, ...s.courses.map((c) => c.name)].join(" "),
    })),
    q
  );
  const link = (p: number, dir = q.dir) =>
    "/dashboard/insights?" +
    new URLSearchParams({
      list: "students",
      page: String(p),
      dir,
      search: q.search,
    }) +
    "#roster";
  return (
    <section id="roster" className="tw-panel">
      <div className="tw-heading">
        <h2>นักเรียนไม่ซ้ำ {students.length} คน</h2>
        <Link className="tw-link" href="/dashboard/insights">
          <ArrowLeft size={16} aria-hidden />
          กลับภาพรวม
        </Link>
      </div>
      <form
        className="mb-3 flex flex-wrap items-center gap-2"
        action="/dashboard/insights#roster"
      >
        <input name="list" type="hidden" value="students" />
        <input name="dir" type="hidden" value={q.dir} />
        <input
          type="search"
          className="tw-input min-w-0"
          name="search"
          maxLength={160}
          placeholder="ชื่อนักเรียนหรือวิชา"
          aria-label="ชื่อนักเรียนหรือวิชา"
          defaultValue={q.search}
        />
        <button className="tw-button" type="submit">
          ค้นหา
        </button>
        {q.search && (
          <Link className="tw-link" href="/dashboard/insights?list=students">
            ล้าง
          </Link>
        )}
      </form>
      <div className="tw-scroll">
        <table>
          <thead>
            <tr>
              <th aria-sort={q.dir === "asc" ? "ascending" : "descending"}>
                <Link href={link(1, q.dir === "asc" ? "desc" : "asc")}>
                  ชื่อ <ArrowDownUp size={15} aria-hidden />
                </Link>
              </th>
              <th>วิชาที่ลงทะเบียน</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td>
                  {s.courses.map((c) => (
                    <div key={c.id}>
                      <Link
                        prefetch={false}
                        className="tw-link"
                        href={"/teacher/courses/" + c.id}
                      >
                        {[c.name, c.group].filter(Boolean).join(" · ")}
                      </Link>
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        พบ {total} คน · หน้า {page}/{pages}
        {page > 1 && (
          <Link className="tw-link" href={link(page - 1)}>
            ก่อนหน้า
          </Link>
        )}
        {page < pages && (
          <Link className="tw-link" href={link(page + 1)}>
            ถัดไป
          </Link>
        )}
      </div>
    </section>
  );
}
