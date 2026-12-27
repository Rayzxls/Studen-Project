import { bangkokDateTimeToUtc } from "@/lib/attendance/format";

const DAY = 86_400_000;
const thaiDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bangkok",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export type DateRange = { from: Date; toExclusive: Date };

export function bangkokDayKey(date: Date) {
  return thaiDay.format(date);
}

export function bangkokWeekday(date: Date) {
  return new Date(bangkokDayKey(date)).getUTCDay();
}

type Bounded =
  | { preset: "today" | "7d" | "30d" }
  | { preset: "custom"; from: string; to: string };
export type DashboardPeriod = Bounded | { preset: "all" };

function midnight(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("invalid_dashboard_date");
  const date = bangkokDateTimeToUtc(day, "00:00");
  // Date.UTC normalizes e.g. 30 February into March.
  if (bangkokDayKey(date) !== day) throw Error("invalid_dashboard_date");
  return date;
}

/** Closed dates in Bangkok become a half-open UTC range; null means no time filter. */
export function bangkokRange(period?: Bounded, now?: Date): DateRange;
export function bangkokRange(
  period: DashboardPeriod,
  now?: Date
): DateRange | null;
export function bangkokRange(
  period: DashboardPeriod = { preset: "30d" },
  now = new Date()
): DateRange | null {
  if (period.preset === "all") return null;
  if (period.preset === "custom") {
    const from = midnight(period.from);
    const end = midnight(period.to);
    if (from > end) throw Error("reversed_dashboard_range");
    return { from, toExclusive: new Date(end.getTime() + DAY) };
  }
  const days = { today: 1, "7d": 7, "30d": 30 }[period.preset];
  if (!Number.isInteger(days)) throw Error("invalid_dashboard_period");
  const tomorrow = midnight(bangkokDayKey(now)).getTime() + DAY;
  return {
    from: new Date(tomorrow - days * DAY),
    toExclusive: new Date(tomorrow),
  };
}

export function inRange(at: Date, range: DateRange) {
  return at >= range.from && at < range.toExclusive;
}

/** Timetable slots are local HH:mm intervals within the same day. */
export function slotMinutes(start: string, end: string) {
  const valid = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!valid.test(start) || !valid.test(end)) return 0;
  const minutes = (time: string) =>
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return Math.max(0, minutes(end) - minutes(start));
}
