// @vitest-environment node
import { expect, it } from "vitest";
import { chatVisibilityChanges } from "@/lib/chat/moderation";
import { db } from "@/lib/db/client";
import { setupTestCourse } from "./_fixtures";

it("syncs visibility within one conversation without restoring removed text", async () => {
  const ctx = await setupTestCourse();
  try {
    const conversation = await db.chatConversation.create({
      data: {
        kind: "COURSE_CHANNEL",
        courseOfferingId: ctx.courseOfferingId,
        createdById: ctx.teacherUserId,
      },
    });
    const message = await db.chatMessage.create({
      data: {
        conversationId: conversation.id,
        authorId: ctx.teacherUserId,
        body: "ข้อความตัวอย่าง",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const { id } = message;
    const sync = (state: string) => chatVisibilityChanges(conversation.id, state);
    const report = await db.moderationCase.create({
      data: {
        ownerUserId: ctx.teacherUserId,
        courseOfferingId: ctx.courseOfferingId,
        targetType: "CHAT_MESSAGE",
        targetId: id,
        targetLabel: "ทดสอบ",
        targetSnapshot: {},
        restrictionKind: "HIDDEN",
        status: "IN_REVIEW",
      },
    });

    expect(await sync(id)).toEqual([{ id, body: null, deleted: true }]);
    expect(await sync("-" + id)).toEqual([]);
    expect(await chatVisibilityChanges("unrelated", id)).toEqual([]);

    await db.moderationCase.update({
      where: { id: report.id },
      data: { restrictionKind: null },
    });
    expect(await chatVisibilityChanges("unrelated", "-" + id)).toEqual([]);
    expect(await sync("-" + id)).toEqual([
      { id, body: message.body, deleted: false },
    ]);
    expect(await sync(id)).toEqual([]);

    await db.chatMessage.update({
      where: { id },
      data: {
        body: null,
        authorId: null,
        deletionReason: "RETENTION",
        deletedAt: new Date(),
      },
    });
    expect((await sync("-" + id)).some((change) => !change.deleted)).toBe(false);
  } finally {
    await ctx.cleanup();
  }
});
