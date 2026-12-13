import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db/client";
import { Conflict, Forbidden } from "@/lib/errors";
import { hashIdentityToken, teacherInviteExpiresAt } from "./foundation";
import {
  MAX_INVITES,
  reviewTeacherInviteCsv,
  type CsvReviewRow,
} from "./teacher-invite-csv";

export type InvitePreview = {
  rows: CsvReviewRow[];
  expires: number;
  signature: string;
};

function sign(
  actor: string,
  emails: string[],
  expires: number,
  secret: string
) {
  if (!secret) throw new Forbidden("missing_invite_signing_key");
  return createHmac("sha256", secret)
    .update(
      JSON.stringify(["teacher-invite-preview-v1", actor, emails, expires])
    )
    .digest("hex");
}

export function readyEmails(rows: CsvReviewRow[]) {
  return rows.filter((r) => r.status === "ready").map((r) => r.email);
}

async function checkAvailability(
  client: Prisma.TransactionClient,
  emails: string[],
  now: Date
) {
  const match = { in: emails, mode: "insensitive" as const };
  const [users, pending] = await Promise.all([
    client.user.findMany({
      where: {
        OR: [
          { email: match },
          { identifier: match },
          { teacher: { email: match } },
        ],
      },
      select: {
        email: true,
        identifier: true,
        teacher: { select: { email: true } },
      },
    }),
    client.teacherInvite.findMany({
      where: { email: match, status: "PENDING", expiresAt: { gt: now } },
      select: { email: true },
    }),
  ]);
  return {
    existing: new Set(
      users.flatMap((u) =>
        [u.email, u.identifier, u.teacher?.email].map((v) => v?.toLowerCase())
      )
    ),
    pending: new Set(pending.map((i) => i.email.toLowerCase())),
  };
}

export async function previewTeacherInvites(
  actor: string,
  csv: string,
  secret: string
): Promise<InvitePreview> {
  const rows = reviewTeacherInviteCsv(csv);
  const now = new Date();
  const busy = await checkAvailability(db, readyEmails(rows), now);
  for (const row of rows) {
    if (row.status !== "ready") continue;
    if (busy.existing.has(row.email)) row.status = "existing";
    else if (busy.pending.has(row.email)) row.status = "pending";
  }
  const expires = now.getTime() + 15 * 60_000;
  return {
    rows,
    expires,
    signature: sign(actor, readyEmails(rows), expires, secret),
  };
}

export async function confirmTeacherInvites(
  actor: string,
  preview: InvitePreview,
  secret: string
) {
  const now = new Date();
  if (
    !Array.isArray(preview?.rows) ||
    preview.rows.length > MAX_INVITES ||
    preview.rows.some((row) => typeof row?.email !== "string") ||
    !Number.isSafeInteger(preview.expires) ||
    now.getTime() >= preview.expires ||
    typeof preview.signature !== "string" ||
    !/^[0-9a-f]{64}$/.test(preview.signature)
  ) {
    throw new Conflict("invalid_preview");
  }
  const emails = readyEmails(preview.rows);
  const expected = sign(actor, emails, preview.expires, secret);
  if (
    !emails.length ||
    !timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(preview.signature, "hex")
    )
  ) {
    throw new Conflict("invalid_preview");
  }
  // Recheck in the same transaction as the insert. A stale or repeated
  // confirmation must not replace a pending invitation or issue half a file.
  return db.$transaction(
    async (tx) => {
      const admin = await tx.user.findFirst({
        where: {
          id: actor,
          role: "ADMIN",
          accountStatus: "ACTIVE",
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!admin) throw new Forbidden();
      const busy = await checkAvailability(tx, emails, now);
      if (busy.existing.size || busy.pending.size)
        throw new Conflict("stale_preview");
      const expiresAt = teacherInviteExpiresAt(now);
      const issued = emails.map((email) => ({
        email,
        rawToken: randomBytes(32).toString("base64url"),
        expiresAt: expiresAt.toISOString(),
        replaced: 0,
      }));
      const invites = await tx.teacherInvite.createManyAndReturn({
        data: issued.map(({ email, rawToken }) => ({
          email,
          tokenHash: hashIdentityToken(rawToken),
          createdAt: now,
          createdByUserId: actor,
          expiresAt,
        })),
        select: { id: true, email: true },
      });
      await tx.auditLog.createMany({
        data: invites.map(({ id, email }) => ({
          actorId: actor,
          actorRole: "ADMIN" as const,
          action: "TEACHER_INVITE_ISSUED",
          targetType: "TeacherInvite",
          targetId: id,
          targetLabel: email,
          timestamp: now,
          after: {
            email,
            expiresAt: expiresAt.toISOString(),
            replacedInviteCount: 0,
          },
        })),
      });
      return issued;
    },
    { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 }
  );
}
