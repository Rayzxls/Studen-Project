import type { PushMessage } from "@/lib/notification/push";

// No user-provided content or command identifiers on the lock screen.
export function rewardPushMessage(
  role: "TEACHER" | "STUDENT",
  courseId: string,
  notificationId: string
): PushMessage {
  return {
    title: "Beagle Classroom",
    body: "มีการอัปเดตคำขอรับรางวัล",
    url:
      "/" +
      role.toLowerCase() +
      "/courses/" +
      encodeURIComponent(courseId) +
      "/rewards",
    tag: "reward-" + notificationId,
  };
}
