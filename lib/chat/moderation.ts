import { db } from "@/lib/db/client";

export async function restrictedChatMessageIds(
  messageIds: readonly string[]
): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await db.moderationCase.findMany({
    where: {
      targetType: "CHAT_MESSAGE",
      targetId: { in: [...messageIds] },
      restrictionKind: "HIDDEN",
    },
    select: { targetId: true },
  });
  return new Set(rows.map((row) => row.targetId));
}

// The caller has checked membership. Never use a client-supplied message ID
// to restore text without also constraining the lookup to that conversation.
export async function chatVisibilityChanges(
  conversationId: string | null,
  state: string | null
) {
  if (!conversationId || !state) return [];
  const known = new Map<string, boolean>();
  for (const entry of state.split(",", 100)) {
    if (!/^-?[a-zA-Z0-9_]{1,40}$/.test(entry)) continue;
    const deleted = entry.startsWith("-");
    known.set(deleted ? entry.slice(1) : entry, deleted);
  }
  if (!known.size) return [];
  const ids = [...known.keys()];
  const hidden = await restrictedChatMessageIds(ids);
  const changed = ids.filter((id) => hidden.has(id) !== known.get(id));
  if (!changed.length) return [];

  const rows = await db.chatMessage.findMany({
    where: { conversationId, id: { in: changed } },
    select: { id: true, body: true, deletedAt: true },
  });
  return rows.map(({ id, body, deletedAt }) => {
    const deleted = deletedAt !== null || hidden.has(id);
    return { id, deleted, body: deleted ? null : body };
  });
}
