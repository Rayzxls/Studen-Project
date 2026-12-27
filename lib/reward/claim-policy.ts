import { Conflict } from "@/lib/errors";
import { normalizeCourseRewardResolutionReason } from "./milestone-policy";

const rules = {
  APPROVED: { from: "PENDING", status: "APPROVED" },
  FULFILLED: { from: "APPROVED", status: "FULFILLED" },
  EXCEPTION: { from: "APPROVED", status: "FULFILLED" },
  WITHDRAW: { from: "APPROVED", status: "PENDING" },
  REJECTED: { from: "PENDING", status: "REJECTED" },
  CANCELLED: { from: "PENDING", status: "CANCELLED" },
  REPLACED: { from: "PENDING", status: "REPLACED" },
} as const;
export type RewardDecision = keyof typeof rules;

export function decideRewardTransition(
  status: string,
  action: RewardDecision,
  qualified: boolean,
  rawReason?: string | null
) {
  const rule = rules[action];
  if (!rule || status !== rule.from)
    throw new Conflict("course_reward_claim_changed");
  if (
    (!qualified && (action === "APPROVED" || action === "FULFILLED")) ||
    (qualified && action === "EXCEPTION")
  )
    throw new Conflict("course_reward_score_changed");
  const required = ["EXCEPTION", "WITHDRAW", "REJECTED"].includes(action);
  const reason = required
    ? normalizeCourseRewardResolutionReason(rawReason, { required })
    : null;
  return { ...rule, reason };
}
