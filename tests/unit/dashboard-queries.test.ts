import { describe, it, expect } from "vitest";
import { slotMinutes } from "@/lib/dashboard/dates";

describe("slotMinutes (TimetableSlot duration helper)", () => {
  it("computes 90 minutes for a 13:30..15:00 slot", () => {
    expect(slotMinutes("13:30", "15:00")).toBe(90);
  });

  it("computes 60 minutes for a 09:00..10:00 slot", () => {
    expect(slotMinutes("09:00", "10:00")).toBe(60);
  });

  it("computes 45 minutes for a 08:15..09:00 slot", () => {
    expect(slotMinutes("08:15", "09:00")).toBe(45);
  });

  it("returns 0 for end-before-start (defensive)", () => {
    expect(slotMinutes("15:00", "13:30")).toBe(0);
  });

  it("returns 0 for end-equal-to-start", () => {
    expect(slotMinutes("13:00", "13:00")).toBe(0);
  });

  it("returns 0 on malformed input (not 3 colons)", () => {
    expect(slotMinutes("13", "14")).toBe(0);
    expect(slotMinutes("13:00:00", "14:00")).toBe(0);
  });

  it("returns 0 on out-of-range hours/minutes", () => {
    expect(slotMinutes("25:00", "26:00")).toBe(0);
    expect(slotMinutes("12:60", "13:00")).toBe(0);
  });

  it("returns 0 on non-numeric input", () => {
    expect(slotMinutes("aa:bb", "13:00")).toBe(0);
  });
});
