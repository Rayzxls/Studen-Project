import Image from "next/image";
import Link from "next/link";
import {
  CalendarDays,
  CalendarCheck2,
  ChevronRight,
  FilePenLine,
  ClipboardList,
  GraduationCap,
  ArrowUpRight,
} from "lucide-react";
import {
  getStudentOverview,
  type StudentOverview,
} from "@/lib/dashboard/student-overview";

const when = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const day = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const date = (d: Date) => (
  <time dateTime={d.toISOString()}>{when.format(d)} น.</time>
);

function Tasks({
  items,
  returned = false,
}: {
  items: StudentOverview["due"] | StudentOverview["returned"];
  returned?: boolean;
}) {
  const Icon = returned ? FilePenLine : ClipboardList;
  return (
    <section id={returned ? "corrections" : "upcoming"} className="tw-panel">
      <div className="tw-heading">
        <h2>
          <Icon size={20} aria-hidden />
          {returned ? "ครูส่งคืนให้แก้" : "งานที่ต้องส่ง"}
        </h2>
        <span className="tw-badge" data-tone={returned ? "violet" : "orange"}>
          {items.length} ชิ้น
        </span>
      </div>
      {items.length === 0 && (
        <p className="sd-empty">
          {returned ? "ไม่มีงานรอแก้ไข" : "ไม่มีงานค้างที่เปิดรับอยู่"}
        </p>
      )}
      <ul>
        {items.map((item) => {
          const correction = "returnedAt" in item;
          return (
            <li key={item.assignmentId}>
              <Link
                className="sd-task tw-row"
                prefetch={false}
                href={
                  "/student/courses/" +
                  item.courseId +
                  "/assignments/" +
                  item.assignmentId
                }
              >
                <div className="sd-copy">
                  <strong>{item.title}</strong>
                  <span>{item.courseName}</span>
                  <span>
                    {item.dueAt ? (
                      <>กำหนดส่ง {date(item.dueAt)}</>
                    ) : (
                      "ไม่มีกำหนดส่ง"
                    )}
                  </span>
                  {correction && (
                    <span>ส่งคืนเมื่อ {date(item.returnedAt)}</span>
                  )}
                </div>
                <div className="sd-tags">
                  {correction ? (
                    <span className="tw-badge" data-tone="violet">
                      รอแก้ไข
                    </span>
                  ) : (
                    <>
                      {item.hasDraft && (
                        <span className="tw-badge" data-tone="slate">
                          มีฉบับร่าง
                        </span>
                      )}
                      <span
                        className="tw-badge"
                        data-tone={item.isOverdue ? "orange" : "blue"}
                      >
                        {item.isOverdue ? "เลยกำหนด · ยังส่งได้" : "ยังไม่ส่ง"}
                      </span>
                    </>
                  )}
                </div>
                <ChevronRight className="sd-arrow" size={18} aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export async function StudentOverviewPanel({ id }: { id: string }) {
  const now = new Date();
  const { due, returned, today, recentScores } = await getStudentOverview(
    id,
    now
  );
  const next = due.find((item) => item.dueAt && !item.isOverdue);
  return (
    <div className="sd-overview">
      <section className="sd-banner">
        <div>
          <p>{day.format(now)}</p>
          <h2>
            {returned.length + due.length
              ? "งานที่ต้องทำ " + (returned.length + due.length) + " ชิ้น"
              : "ไม่มีงานค้างที่เปิดรับอยู่"}
          </h2>
          <div className="sd-links">
            <a href="#upcoming">รอส่ง {due.length} ชิ้น</a>
            <a href="#corrections">รอแก้ {returned.length} ชิ้น</a>
            <a href="#classes">วันนี้ {today.length} คาบ</a>
          </div>
        </div>
        {next?.dueAt && (
          <Link
            prefetch={false}
            className="sd-next"
            href={
              "/student/courses/" +
              next.courseId +
              "/assignments/" +
              next.assignmentId
            }
          >
            <span>
              <CalendarCheck2 size={18} aria-hidden />
              ใกล้ถึงกำหนด
            </span>
            <strong>{next.title}</strong>
            <span>
              {date(next.dueAt)}
              <ArrowUpRight size={17} aria-hidden />
            </span>
          </Link>
        )}
        <Image
          src="/brand/student-mascot-transparent.webp"
          alt=""
          width={145}
          height={145}
          className="sd-mascot"
          priority
        />
      </section>
      <div className="sd-columns">
        <div>
          {returned.length > 0 && <Tasks items={returned} returned />}
          <Tasks items={due} />
          {!returned.length && <Tasks items={returned} returned />}
        </div>
        <div>
          <section id="classes" className="tw-panel">
            <div className="tw-heading">
              <h2>
                <CalendarDays size={20} aria-hidden />
                ตารางวันนี้
              </h2>
              <Link className="tw-link" href="/student/timetable">
                ทั้งสัปดาห์ <ArrowUpRight size={16} aria-hidden />
              </Link>
            </div>
            {!today.length && <p className="sd-empty">วันนี้ไม่มีคาบเรียน</p>}
            <ul>
              {today.map((c) => (
                <li key={c.slotId}>
                  <Link
                    href={"/student/courses/" + c.courseId}
                    prefetch={false}
                    className="tw-row sd-class"
                  >
                    <span className="sd-time">
                      <strong>{c.startTime}</strong>
                      <span>{c.endTime}</span>
                    </span>
                    <div className="sd-copy">
                      <strong>{c.courseName}</strong>
                      <span>
                        {[c.className, c.location].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                    <ChevronRight size={17} aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <section className="tw-panel">
            <div className="tw-heading">
              <h2>
                <GraduationCap size={20} aria-hidden />
                คะแนนล่าสุด
              </h2>
              <Link
                href="/dashboard/insights?tab=reports&report=scores"
                className="tw-link"
                prefetch={false}
              >
                แยกตามวิชา
                <ArrowUpRight size={16} aria-hidden />
              </Link>
            </div>
            {!recentScores.length && (
              <p className="sd-empty">ยังไม่มีรายการคะแนนที่ครูเผยแพร่</p>
            )}
            <ul>
              {recentScores.map((item) => (
                <li key={item.scoreItemId}>
                  <Link
                    className="tw-row sd-mark"
                    href={"/student/courses/" + item.courseId + "/scores"}
                    prefetch={false}
                  >
                    <div className="sd-copy">
                      <strong>{item.itemName}</strong>
                      <span>{item.courseName}</span>
                      <span>{date(item.publishedAt)}</span>
                    </div>
                    <span
                      className="tw-badge"
                      data-tone={item.value === null ? "slate" : "teal"}
                    >
                      {item.value === null
                        ? "ยังไม่กรอก"
                        : item.value + " / " + item.fullScore}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
