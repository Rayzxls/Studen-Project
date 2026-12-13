// @vitest-environment node

import { randomBytes } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/lib/db/client";
import { createPrismaTeacherInviteService } from "@/lib/identity/teacher-invite-prisma";
import { assertIsolatedTestDatabase } from "@/tests/helpers/database-safety";
import {
  previewTeacherInvites,
  confirmTeacherInvites,
} from "@/lib/identity/teacher-invite-batch";

describe("Prisma Teacher Invite service", () => {
  let actorUserId = "";

  beforeEach(async () => {
    assertIsolatedTestDatabase();
    const prefix = `identity_invite_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
    const actor = await db.user.create({
      data: {
        identifier: `${prefix}@test.local`,
        email: `${prefix}@test.local`,
        emailVerifiedAt: new Date(),
        passwordHash: "integration-test-only",
        role: "ADMIN",
        admin: {
          create: { firstName: "Identity", lastName: "Admin" },
        },
      },
      select: { id: true },
    });
    actorUserId = actor.id;
  });

  afterEach(async () => {
    if (!actorUserId) return;

    await db.teacherInvite.deleteMany({
      where: {
        OR: [
          { createdByUserId: actorUserId },
          { revokedByUserId: actorUserId },
        ],
      },
    });
    await db.auditLog.deleteMany({ where: { actorId: actorUserId } });
    await db.user.delete({ where: { id: actorUserId } });
  });

  it("reviews without writes and issues only approved rows once", async () => {
    const secret = randomBytes(32).toString("hex");
    const actor = await db.user.findUniqueOrThrow({
      where: { id: actorUserId },
      select: { email: true },
    });
    const email = actorUserId + "@example.com";
    const preview = await previewTeacherInvites(
      actorUserId,
      ["email", actor.email, email, email.toUpperCase(), "bad"].join("\n"),
      secret
    );
    expect(preview.rows.map((r) => r.status)).toEqual([
      "existing",
      "ready",
      "duplicate",
      "invalid",
    ]);
    const count = () =>
      db.teacherInvite.count({ where: { createdByUserId: actorUserId } });
    expect(await count()).toBe(0);
    await expect(
      confirmTeacherInvites(actorUserId, { ...preview, rows: [null!] }, secret)
    ).rejects.toMatchObject({ code: "invalid_preview" });
    await expect(
      confirmTeacherInvites(
        actorUserId,
        {
          ...preview,
          rows: [{ email: "other@example.com", row: 2, status: "ready" }],
        },
        secret
      )
    ).rejects.toMatchObject({ code: "invalid_preview" });
    await expect(
      confirmTeacherInvites("another", preview, secret)
    ).rejects.toMatchObject({ code: "invalid_preview" });
    await expect(
      confirmTeacherInvites(actorUserId, { ...preview, expires: 1 }, secret)
    ).rejects.toMatchObject({ code: "invalid_preview" });
    expect(await count()).toBe(0);
    const result = await confirmTeacherInvites(actorUserId, preview, secret);
    expect(result.map((r) => r.email)).toEqual([email]);
    await expect(
      confirmTeacherInvites(actorUserId, preview, secret)
    ).rejects.toMatchObject({ code: "stale_preview" });
    expect(
      (await previewTeacherInvites(actorUserId, "email\n" + email, secret))
        .rows[0].status
    ).toBe("pending");
    expect(await count()).toBe(1);
    expect(
      await db.auditLog.count({
        where: { actorId: actorUserId, action: "TEACHER_INVITE_ISSUED" },
      })
    ).toBe(1);
  });

  it("replaces and revokes invitations atomically with audit evidence", async () => {
    const service = createPrismaTeacherInviteService(db, {
      IDENTITY_FOUNDATION_ENABLED: "1",
      IDENTITY_FOUNDATION_MUTATIONS_ENABLED: "1",
    });
    const inviteEmail = `teacher_${randomBytes(4).toString("hex")}@example.com`;
    const firstAt = new Date("2026-07-24T03:00:00.000Z");
    const secondAt = new Date("2026-07-24T03:05:00.000Z");

    const first = await service.issue({
      actorUserId,
      email: inviteEmail,
      occurredAt: firstAt,
    });
    const replacement = await service.issue({
      actorUserId,
      email: inviteEmail.toUpperCase(),
      occurredAt: secondAt,
    });

    expect(first.rawToken).not.toBe(replacement.rawToken);
    expect(replacement.replacedInviteCount).toBe(1);

    const beforeFinalRevoke = await db.teacherInvite.findMany({
      where: { email: inviteEmail },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        tokenHash: true,
        revokedByUserId: true,
      },
    });
    expect(beforeFinalRevoke).toEqual([
      {
        id: first.inviteId,
        status: "REVOKED",
        tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        revokedByUserId: actorUserId,
      },
      {
        id: replacement.inviteId,
        status: "PENDING",
        tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        revokedByUserId: null,
      },
    ]);
    expect(beforeFinalRevoke[0]?.tokenHash).not.toBe(first.rawToken);
    expect(beforeFinalRevoke[1]?.tokenHash).not.toBe(replacement.rawToken);

    await service.revoke({
      actorUserId,
      inviteId: replacement.inviteId,
      reason: "QA verifies explicit invite revocation",
      occurredAt: new Date("2026-07-24T03:10:00.000Z"),
    });

    const finalInvite = await db.teacherInvite.findUniqueOrThrow({
      where: { id: replacement.inviteId },
      select: { status: true, revokeReason: true, revokedByUserId: true },
    });
    expect(finalInvite).toEqual({
      status: "REVOKED",
      revokeReason: "QA verifies explicit invite revocation",
      revokedByUserId: actorUserId,
    });

    const audit = await db.auditLog.findMany({
      where: {
        actorId: actorUserId,
        targetType: "TeacherInvite",
      },
      orderBy: { timestamp: "asc" },
      select: { action: true, targetId: true },
    });
    expect(audit).toEqual([
      { action: "TEACHER_INVITE_ISSUED", targetId: first.inviteId },
      {
        action: "TEACHER_INVITE_REPLACED",
        targetId: replacement.inviteId,
      },
      {
        action: "TEACHER_INVITE_REVOKED",
        targetId: replacement.inviteId,
      },
    ]);
  });
});
