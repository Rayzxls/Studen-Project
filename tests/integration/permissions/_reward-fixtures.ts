import { describe, it } from "vitest";
import { assertIsolatedTestDatabase } from "@/tests/helpers/database-safety";

// Reward and grade evidence is immutable. These suites use random courses and
// dispose of the entire CI service / rehearsal cluster, never a row-level purge.
// The normal isolated-test runner can also target a shared QA branch; that is
// not a disposable database and must not receive these fixtures.
function disposableTarget() {
  assertIsolatedTestDatabase();
  const raw = process.env.DATABASE_URL;
  if (!raw || raw !== process.env.QA_DATABASE_URL) return null;
  const url = new URL(raw);
  if (url.hash || !["", "?sslmode=disable"].includes(url.search)) return null;
  if (
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.username === "beagle" &&
    url.pathname === "/beagle_ci"
  )
    return "ci";
  if (
    process.env.BEAGLE_REWARD_FIXTURES === "1" &&
    url.hostname === "127.0.0.1" &&
    url.username === "reward22" &&
    url.pathname === "/postgres" &&
    Number(url.port) >= 24000 &&
    Number(url.port) < 36000
  )
    return "rehearsal";
  return null;
}

const target = disposableTarget();
if (!target && process.env.CI)
  throw new Error("reward_tests_require_disposable_postgres");
export const hasMigratedFixtures = target === "rehearsal";
export const describeReward = describe.runIf(target !== null);
export const itReward = it.runIf(target !== null);
