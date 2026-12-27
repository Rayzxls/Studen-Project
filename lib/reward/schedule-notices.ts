import { after } from "next/server";
import { db } from "@/lib/db/client";
import { deliverRewardNotices } from "./notice-delivery";
import { courseRewardMilestoneMutationsEnabled } from "./feature-flags";

// Only called after the source transaction has succeeded. A missed callback
// leaves a durable row for the authenticated publish-due sweep.
export function scheduleRewardNotices(courseId: string) {
  if (!courseRewardMilestoneMutationsEnabled()) return;
  try {
    after(async () => {
      try {
        await deliverRewardNotices(
          db,
          async (ids, message) => {
            const { sendPushToUsers } = await import("@/lib/notification/push");
            return sendPushToUsers(ids, message);
          },
          courseId
        );
      } catch {
        console.warn("reward_notice_delivery_deferred");
      }
    });
  } catch {
    // A caller outside a Next.js request has no after() context.
    console.warn("reward_notice_schedule_deferred");
  }
}
