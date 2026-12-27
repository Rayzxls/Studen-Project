import { expect, it } from "vitest";
import {
  bangkokDayKey,
  bangkokRange,
  bangkokWeekday,
  inRange,
} from "@/lib/dashboard/dates";

it("counts seven Thai calendar days including today, across UTC midnight and New Year", () => {
  const now = new Date("2026-12-31T17:00:00Z");
  expect(bangkokDayKey(now)).toBe("2027-01-01");
  expect(bangkokWeekday(now)).toBe(5);
  const range = bangkokRange({ preset: "7d" }, now);
  expect(range.from.toISOString()).toBe("2026-12-25T17:00:00.000Z");
  expect(inRange(range.from, range)).toBe(true);
  expect(inRange(new Date("2027-01-01T16:59:59.999Z"), range)).toBe(true);
  expect(inRange(new Date("2027-01-01T17:00:00Z"), range)).toBe(false);
});

it("supports all days, the last 30 by default and valid custom Bangkok dates only", () => {
  const now = new Date("2024-03-01T10:00:00Z");
  expect(bangkokRange({ preset: "all" }, now)).toBeNull();
  expect(bangkokDayKey(bangkokRange(undefined, now).from)).toBe("2024-02-01");
  expect(
    bangkokRange(
      { preset: "custom", from: "2024-03-01", to: "2024-03-01" },
      now
    )
  ).toEqual(bangkokRange({ preset: "today" }, now));
  for (const from of ["2024-02-30", "2024-03-02", "2024-2-1", "not-a-date"]) {
    expect(() =>
      bangkokRange({ preset: "custom", from, to: "2024-03-01" })
    ).toThrow();
  }
});
