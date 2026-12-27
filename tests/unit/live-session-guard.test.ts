import { beforeEach, expect, it, vi } from "vitest";
import { getValidSession, requireRole } from "@/lib/auth/guards";

const { auth, account } = vi.hoisted(() => ({
  auth: vi.fn(),
  account: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/db/client", () => ({ db: { user: { findUnique: account } } }));

const active = {
  role: "ADMIN",
  sessionVersion: 3,
  accountStatus: "ACTIVE",
  isActive: true,
  deletedAt: null,
  anonymizedAt: null,
};
const user = { id: "viewer", role: "ADMIN", sessionVersion: 3 };

beforeEach(() => {
  auth.mockResolvedValue({ user });
  account.mockResolvedValue(active);
});

it.each([
  { accountStatus: "SUSPENDED" },
  { accountStatus: "DELETION_PENDING" },
  { accountStatus: "TERMINATED" },
  { accountStatus: "ANONYMIZED" },
  { role: "TEACHER" },
  { isActive: false },
  { deletedAt: new Date() },
  { anonymizedAt: new Date() },
  { sessionVersion: 4 },
])(
  "rechecks authority when an existing admin session changes: %j",
  async (change) => {
    await expect(requireRole(["ADMIN"])).resolves.toEqual({ user });
    account.mockResolvedValue({ ...active, ...change });
    await expect(requireRole(["ADMIN"])).rejects.toMatchObject({ status: 401 });
    await expect(getValidSession()).resolves.toBeNull();
  }
);

it("does not upgrade an old token when the account is promoted", async () => {
  auth.mockResolvedValue({ user: { ...user, role: "STUDENT" } });
  await expect(requireRole(["ADMIN", "STUDENT"])).rejects.toMatchObject({
    status: 401,
  });
});

it("requires a fresh login after suspension and reactivation", async () => {
  account.mockResolvedValueOnce({
    ...active,
    sessionVersion: 4,
    accountStatus: "SUSPENDED",
    isActive: false,
  });
  await expect(getValidSession()).resolves.toBeNull();
  account.mockResolvedValue({ ...active, sessionVersion: 5 });
  await expect(getValidSession()).resolves.toBeNull();
  auth.mockResolvedValue({ user: { ...user, sessionVersion: 5 } });
  await expect(requireRole(["ADMIN"])).resolves.toMatchObject({
    user: { id: "viewer", sessionVersion: 5 },
  });
  await expect(requireRole(["STUDENT"])).rejects.toMatchObject({ status: 403 });
});
