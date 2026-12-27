// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { archiveCourseOffering } from "@/lib/course/archive";
import { ValidationError } from "@/lib/errors";

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  courseOffering: {
    findUnique: async () => ({
      id: "course",
      teacherId: "owner",
      archivedAt: null,
    }),
    update: vi.fn(),
  },
  gradeRevision: { findFirst: async () => null },
  courseRewardClaim: { findMany: vi.fn() },
  auditLog: { create: vi.fn() },
}));
vi.mock("@/lib/db/client", () => ({
  db: { $transaction: (work: (db: typeof tx) => unknown) => work(tx) },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const archive = (acknowledgedRewardVersion?: string) =>
  archiveCourseOffering({
    courseOfferingId: "course",
    actorUserId: "owner",
    reason: "จบภาคเรียน",
    acknowledgedRewardVersion,
    acknowledgedVersion: "0",
  });
async function warning(previous?: string) {
  try {
    await archive(previous);
  } catch (error) {
    if (error instanceof ValidationError) return error.errors;
    throw error;
  }
  throw Error("archived without acknowledging open reward requests");
}

it("warns on both open states and requires fresh confirmation even if total is unchanged", async () => {
  vi.stubEnv("GRADE_PUBLICATION_ENABLED", "false");
  vi.stubEnv("COURSE_REWARD_MILESTONES_ENABLED", "1");
  const claims = [
    { id: "a", status: "PENDING", rowVersion: 1 },
    { id: "b", status: "APPROVED", rowVersion: 2 },
  ];
  tx.courseRewardClaim.findMany.mockResolvedValue(claims);
  const first = await warning();
  expect(first).toMatchObject({ rewardPending: "1", rewardApproved: "1" });
  claims[0].rowVersion++;
  const current = await warning(first.rewardVersion);
  expect(current.rewardVersion).not.toBe(first.rewardVersion);
  expect(tx.courseOffering.update).not.toHaveBeenCalled();
  await archive(current.rewardVersion);
  expect(tx.courseOffering.update).toHaveBeenCalledOnce();
});

it("does not require a reward confirmation when every request is closed", async () => {
  vi.stubEnv("COURSE_REWARD_MILESTONES_ENABLED", "1");
  tx.courseRewardClaim.findMany.mockResolvedValue([]);
  await expect(archive()).resolves.toBeUndefined();
});

it("does not read gated rewards or bypass the grade warning", async () => {
  vi.stubEnv("COURSE_REWARD_MILESTONES_ENABLED", "0");
  vi.stubEnv("GRADE_PUBLICATION_ENABLED", "true");
  await expect(
    archiveCourseOffering({
      courseOfferingId: "course",
      actorUserId: "owner",
      reason: "จบภาคเรียน",
    })
  ).rejects.toMatchObject({ errors: { gradeVersion: "0" } });
  expect(tx.courseRewardClaim.findMany).not.toHaveBeenCalled();
  expect(tx.courseOffering.update).not.toHaveBeenCalled();
});
