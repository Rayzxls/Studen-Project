import { generateKeyPair, SignJWT } from "jose";
import { randomUUID } from "node:crypto";

export async function ownerRunFixture() {
  const pair = await generateKeyPair("RS256");
  const repo = "Rayzxls/Studen-Project";
  return {
    key: async () => pair.publicKey,
    proof: (overrides: Record<string, unknown> = {}) =>
      new SignJWT({
        repository: repo,
        repository_id: "1256921253",
        actor_id: "252181099",
        repository_owner_id: "252181099",
        environment: "owner-recovery",
        ref: "refs/heads/main",
        workflow_ref:
          repo + "/.github/workflows/owner-recovery.yml@refs/heads/main",
        event_name: "workflow_dispatch",
        runner_environment: "github-hosted",
        run_id: "1234",
        run_attempt: "1",
        iss: "https://token.actions.githubusercontent.com",
        aud: "https://beagleclassroom.com/api/auth/owner-recovery",
        sub: "repo:" + repo + ":environment:owner-recovery",
        exp: Math.floor(Date.now() / 1000) + 120,
        ...overrides,
      })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuedAt()
        .setNotBefore("0s")
        .setJti(randomUUID())
        .sign(pair.privateKey),
  };
}
