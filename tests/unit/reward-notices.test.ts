import { it, expect } from "vitest";
import { rewardPushMessage } from "@/lib/reward/notice-message";
it("carries only an opaque bell tag, generic text and the role-specific reward destination", () => {
  for (const role of ["STUDENT", "TEACHER"] as const) {
    expect(rewardPushMessage(role, "course1", "bell1")).toEqual({
      title: "Beagle Classroom",
      body: "มีการอัปเดตคำขอรับรางวัล",
      tag: "reward-bell1",
      url: "/" + role.toLowerCase() + "/courses/course1/rewards",
    });
  }
});
