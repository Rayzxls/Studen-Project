import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { hashPassword, validatePassword } from "@/lib/auth/password";
import { resolveEmailSender, type EmailSender } from "@/lib/email";
import { identityFoundationMutationsEnabled } from "./feature-flags";
import { DISABLED_COMPATIBILITY_PASSWORD_HASH } from "./foundation";
import { verifyOwnerRun } from "./owner-proof";
import { PASSWORD_RESET_TTL_MS } from "./password-reset-token";

const origin = "https://beagleclassroom.com";
const purpose = "PASSWORD_RECOVERY" as const;
const txOptions = { isolationLevel: "Serializable" as const, timeout: 15000 };
type Env = Readonly<Record<string, string | undefined>>;

// No defaults, no caller-supplied recipient, and no change of role or email.
export function ownerPolicy(env: Env) {
  const email = z
    .string()
    .email()
    .max(254)
    .safeParse(env.OWNER_RECOVERY_EMAIL?.trim().toLowerCase());
  const id = env.OWNER_RECOVERY_USER_ID?.trim();
  const secret = env.AUTH_SECRET?.trim();
  if (
    !identityFoundationMutationsEnabled(env) ||
    env.OWNER_RECOVERY_ENABLED !== "1" ||
    env.VERCEL_ENV !== "production" ||
    env.AUTH_URL?.replace(/\/$/, "") !== origin ||
    !id ||
    !email.success ||
    !secret ||
    secret.length < 32 ||
    !env.RESEND_API_KEY?.trim() ||
    !env.RESEND_FROM?.trim()
  )
    return null;
  return { email: email.data, id, secret };
}

export function ownerRecovery(
  client: PrismaClient,
  env: Env,
  ports: { key?: JWTVerifyGetKey; mail?: EmailSender } = {}
) {
  const policy = ownerPolicy(env);
  if (!policy) throw new Error("recovery_disabled");
  const { id, email, secret } = policy;
  const eligible = {
    id,
    role: "ADMIN",
    isActive: true,
    accountStatus: "ACTIVE",
    deletedAt: null,
    deletionScheduledFor: null,
    email: null,
    emailVerifiedAt: null,
    passwordHash: { not: DISABLED_COMPATIBILITY_PASSWORD_HASH },
    admin: { isNot: null },
    authIdentities: { none: {} },
  } as const;
  const select = { identifier: true, sessionVersion: true, passwordHash: true };
  const digest = (
    code: string,
    user: { sessionVersion: number; passwordHash: string }
  ) =>
    createHmac("sha256", secret)
      .update(
        JSON.stringify([
          "owner-recovery-v1",
          id,
          email,
          user.sessionVersion,
          user.passwordHash,
          code,
        ])
      )
      .digest("hex");
  const audit = {
    targetType: "User",
    targetId: id,
    reason: "owner_recovery",
  };
  return {
    async request(proof: string) {
      const run = await verifyOwnerRun(proof, ports.key);
      const code = randomBytes(32).toString("hex");
      const now = new Date();
      const recordId = "owner:" + run;
      await client.$transaction(async (tx) => {
        const user = await tx.user.findFirst({ where: eligible, select });
        if (
          !user ||
          (await tx.identityToken.findUnique({
            where: { id: recordId },
            select: { id: true },
          })) ||
          (await tx.user.findFirst({
            where: { email: { equals: email, mode: "insensitive" } },
            select: { id: true },
          }))
        )
          throw new Error("recovery_unavailable");
        await tx.identityToken.updateMany({
          where: {
            userId: id,
            purpose,
            id: { startsWith: "owner:" },
            consumedAt: null,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        // The primary key makes a second delivery from the same run impossible.
        await tx.identityToken.create({
          data: {
            id: recordId,
            userId: id,
            purpose,
            tokenHash: digest(code, user),
            email,
            expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
          },
        });
        await tx.auditLog.create({
          data: {
            ...audit,
            action: "PASSWORD_RESET_REQUESTED",
            after: { githubRun: run },
          },
        });
      }, txOptions);
      try {
        await (ports.mail ?? resolveEmailSender(env)).send({
          to: email,
          template: {
            kind: "password_recovery",
            recoveryUrl: origin + "/reset-password/confirm?owner=1#" + code,
            expiresInMinutes: PASSWORD_RESET_TTL_MS / 60000,
          },
        });
      } catch {
        await client.identityToken.updateMany({
          where: { id: recordId, userId: id, consumedAt: null },
          data: { revokedAt: new Date() },
        });
        throw new Error("recovery_delivery_failed");
      }
    },

    async complete(code: string, password: string) {
      if (
        !/^[a-f0-9]{64}$/.test(code) ||
        !validatePassword(password, "ADMIN").ok ||
        Buffer.byteLength(password) > 72 ||
        password.trim() !== password
      )
        return false;
      const user = await client.user.findFirst({ where: eligible, select });
      if (
        !user ||
        password.toLowerCase().includes(user.identifier.toLowerCase())
      )
        return false;
      const tokenHash = digest(code, user);
      const usable = {
        userId: id,
        purpose,
        id: { startsWith: "owner:" },
        tokenHash,
        email,
        consumedAt: null,
        revokedAt: null,
      };
      if (
        !(await client.identityToken.findFirst({
          where: { ...usable, expiresAt: { gt: new Date() } },
          select: { id: true },
        }))
      )
        return false;
      const passwordHash = await hashPassword(password);
      return client.$transaction(async (tx) => {
        const now = new Date();
        const used = await tx.identityToken.updateMany({
          where: { ...usable, expiresAt: { gt: now } },
          data: { consumedAt: now },
        });
        if (used.count !== 1) return false;
        const changed = await tx.user.updateMany({
          where: { ...eligible, ...user },
          data: { passwordHash, sessionVersion: { increment: 1 } },
        });
        if (changed.count !== 1) throw new Error("recovery_state_changed");
        await tx.auditLog.create({
          data: {
            ...audit,
            action: "PASSWORD_RESET_COMPLETED",
            actorId: id,
            actorRole: "ADMIN",
          },
        });
        return true;
      }, txOptions);
    },
  };
}
