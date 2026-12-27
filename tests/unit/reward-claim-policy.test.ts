import { it, expect } from "vitest";
import { decideRewardTransition as decide } from "@/lib/reward/claim-policy";

it("requires approval before delivery and checks current eligibility at both steps", () => {
  expect(() => decide("PENDING", "FULFILLED", true)).toThrow(
    "course_reward_claim_changed"
  );
  expect(() => decide("PENDING", "APPROVED", false)).toThrow(
    "course_reward_score_changed"
  );
  expect(decide("PENDING", "APPROVED", true)).toMatchObject({
    status: "APPROVED",
  });
  expect(() =>
    decide("APPROVED", "FULFILLED", false, "a valid reason")
  ).toThrow("course_reward_score_changed");
  expect(decide("APPROVED", "FULFILLED", true)).toMatchObject({
    status: "FULFILLED",
  });
});
it("requires explicit reasons for exceptions, withdrawals and rejection", () => {
  for (const act of ["EXCEPTION", "WITHDRAW", "REJECTED"] as const) {
    const status = act === "REJECTED" ? "PENDING" : "APPROVED";
    for (const reason of [null, "  abc  ", "x".repeat(501)])
      expect(() => decide(status, act, false, reason)).toThrow(
        /resolution_reason/
      );
    expect(decide(status, act, false, "  explained  ").reason).toBe(
      "explained"
    );
  }
  expect(decide("APPROVED", "WITHDRAW", false, "wrong record").status).toBe(
    "PENDING"
  );
  expect(decide("APPROVED", "EXCEPTION", false, "already sent").status).toBe(
    "FULFILLED"
  );
  expect(() => decide("APPROVED", "EXCEPTION", true, "already sent")).toThrow();
});
it("permits cancel or replacement only on pending requests and freezes final states", () => {
  for (const act of ["CANCELLED", "REPLACED"] as const) {
    expect(decide("PENDING", act, false).status).toBe(act);
    expect(() => decide("APPROVED", act, true)).toThrow();
  }
  for (const state of [
    "FULFILLED",
    "REJECTED",
    "CANCELLED",
    "REPLACED",
    "SUPERSEDED",
  ])
    for (const act of [
      "APPROVED",
      "WITHDRAW",
      "REJECTED",
      "FULFILLED",
      "EXCEPTION",
      "CANCELLED",
      "REPLACED",
    ] as const)
      expect(() => decide(state, act, true, "reason")).toThrow();
});
