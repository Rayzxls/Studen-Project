// @vitest-environment node
import { expect, it } from "vitest";
import { verifyOwnerRun } from "@/lib/identity/owner-proof";
import { ownerRunFixture } from "../helpers/owner-run";

it("accepts only a signed manual first run by the pinned personal repository owner", async () => {
  const { proof, key } = await ownerRunFixture();
  expect(await verifyOwnerRun(await proof(), key)).toBe("1234");
  const foreign = await ownerRunFixture();
  await expect(verifyOwnerRun(await foreign.proof(), key)).rejects.toThrow();
  for (const field of [
    "iss",
    "aud",
    "sub",
    "actor_id",
    "repository_id",
    "repository_owner_id",
    "environment",
    "ref",
    "workflow_ref",
    "event_name",
    "runner_environment",
    "run_attempt",
    "run_id",
  ]) {
    await expect(
      verifyOwnerRun(await proof({ [field]: "other" }), key)
    ).rejects.toThrow();
  }
  await expect(verifyOwnerRun(await proof({ exp: 1 }), key)).rejects.toThrow();
}, 30000);
