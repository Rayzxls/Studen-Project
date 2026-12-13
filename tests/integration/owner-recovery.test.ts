// @vitest-environment node
import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { db } from "@/lib/db/client";
import { createCapturedEmailSender } from "@/lib/email";
import { verifyPassword } from "@/lib/auth/password";
import { ownerPolicy, ownerRecovery } from "@/lib/identity/owner-recovery";
import { assertIsolatedTestDatabase } from "../helpers/database-safety";
import { ownerRunFixture } from "../helpers/owner-run";

it("recovers only the approved unlinked owner via a single-use mailbox proof", async () => {
  assertIsolatedTestDatabase();
  const identifier = "qaowner" + randomBytes(10).toString("hex");
  const password = randomBytes(24).toString("hex");
  const mail = createCapturedEmailSender();
  const { key, proof } = await ownerRunFixture();
  const run = () => proof({ run_id: Date.now().toString() });
  const { id } = await db.user.create({
    data: {
      identifier,
      passwordHash: "qa-only-placeholder",
      role: "ADMIN",
      admin: { create: { firstName: "QA", lastName: "Owner" } },
    },
    select: { id: true },
  });
  try {
    // Only the service's configuration is synthetic. The database is the
    // isolated QA client, and the mailer never touches a network.
    const config = {
      IDENTITY_FOUNDATION_ENABLED: "1",
      IDENTITY_FOUNDATION_MUTATIONS_ENABLED: "1",
      AUTH_SECRET: randomBytes(32).toString("hex"),
      AUTH_URL: "https://beagleclassroom.com",
      VERCEL_ENV: "production",
      OWNER_RECOVERY_ENABLED: "1",
      OWNER_RECOVERY_USER_ID: id,
      OWNER_RECOVERY_EMAIL: identifier + "@example.com",
      RESEND_API_KEY: "fake",
      RESEND_FROM: "qa@example.com",
    };
    for (const field of Object.keys(config))
      expect(ownerPolicy({ ...config, [field]: "" })).toBeNull();
    const service = ownerRecovery(db, config, { key, mail });
    const link = () => {
      const message = mail.outbox[mail.outbox.length - 1];
      expect(message.to).toBe(config.OWNER_RECOVERY_EMAIL);
      if (message.template.kind !== "password_recovery")
        throw Error("unexpected email");
      return new URL(message.template.recoveryUrl).hash.slice(1);
    };
    await expect(
      service.request(await proof({ actor_id: "other" }))
    ).rejects.toThrow();
    expect(mail.outbox).toHaveLength(0);
    const initial = await run();
    await service.request(initial);
    await expect(service.request(initial)).rejects.toThrow();
    expect(mail.outbox).toHaveLength(1);
    const first = link();
    await service.request(await run());
    expect(await service.complete(first, password)).toBe(false);
    const expired = link();
    await db.identityToken.updateMany({
      where: { userId: id },
      data: { expiresAt: new Date(0) },
    });
    expect(await service.complete(expired, password)).toBe(false);
    await service.request(await run());
    const code = link();
    expect(await service.complete(code, "short")).toBe(false);
    await db.user.update({ where: { id }, data: { isActive: false } });
    expect(await service.complete(code, password)).toBe(false);
    await expect(service.request(await run())).rejects.toThrow();
    await db.user.update({ where: { id }, data: { isActive: true } });
    expect(await service.complete(code, password)).toBe(true);
    expect(await service.complete(code, password)).toBe(false);
    const restored = await db.user.findUniqueOrThrow({ where: { id } });
    expect(restored).toMatchObject({
      email: null,
      identifier,
      role: "ADMIN",
      sessionVersion: 1,
    });
    expect(await verifyPassword(password, restored.passwordHash)).toBe(true);
    const logs = await db.auditLog.findMany({ where: { targetId: id } });
    expect(
      logs.filter((l) => l.action === "PASSWORD_RESET_COMPLETED")
    ).toHaveLength(1);
    for (const value of [
      password,
      code,
      config.OWNER_RECOVERY_EMAIL,
      initial,
    ]) {
      expect(JSON.stringify(logs)).not.toContain(value);
    }
  } finally {
    await db.$transaction([
      db.auditLog.deleteMany({ where: { targetId: id, targetType: "User" } }),
      db.identityToken.deleteMany({ where: { userId: id } }),
      db.admin.delete({ where: { userId: id } }),
      db.user.delete({ where: { id } }),
    ]);
  }
}, 120000);
