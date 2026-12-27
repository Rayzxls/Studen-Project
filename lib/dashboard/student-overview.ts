import "server-only";
import { bangkokDateTimeToUtc } from "@/lib/attendance/format";
import { db } from "@/lib/db/client";
import {
  getStudentActionCenter,
  type StudentActionCenter,
} from "./action-center";
import { bangkokDayKey, bangkokRange } from "./dates";
import { getStudentTodaySchedule, type TodayClass } from "./queries";

export interface StudentOverview extends StudentActionCenter {
  today: (TodayClass & { slotId: string })[];
}

async function currentTimetable(studentUserId: string, now: Date) {
  const slots = await getStudentTodaySchedule(studentUserId, now);
  if (!slots.length) return [];

  // Unopened classes exist only in the timetable. A cancellation affects a
  // single occurrence, not the other class of the same course on this day.
  const { from, toExclusive } = bangkokRange({ preset: "today" }, now);
  const cancelled = await db.session.findMany({
    where: {
      courseOfferingId: { in: [...new Set(slots.map((s) => s.courseId))] },
      scheduledStart: { gte: from, lt: toExclusive },
      cancelledAt: { not: null },
    },
    select: { courseOfferingId: true, scheduledStart: true },
  });
  const excluded = new Set(
    cancelled.map((s) => s.courseOfferingId + ":" + s.scheduledStart.getTime())
  );
  const day = bangkokDayKey(now);
  return slots
    .map((slot) => ({
      ...slot,
      // Natural occurrence key shared with the teacher's attendance view.
      slotId:
        slot.courseId +
        ":" +
        bangkokDateTimeToUtc(day, slot.startTime).getTime(),
    }))
    .filter((slot) => !excluded.has(slot.slotId))
    .sort(
      (a, b) =>
        a.startTime.localeCompare(b.startTime) ||
        a.courseId.localeCompare(b.courseId)
    );
}

/** Use only the User.id from the authenticated dashboard session. These
 * lists describe the current day / open work, independent of report filters. */
export async function getStudentOverview(
  studentUserId: string,
  now = new Date()
): Promise<StudentOverview> {
  const [work, today] = await Promise.all([
    getStudentActionCenter(studentUserId, now),
    currentTimetable(studentUserId, now),
  ]);
  return { ...work, today };
}
