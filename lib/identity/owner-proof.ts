import "server-only";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

const issuer = "https://token.actions.githubusercontent.com";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"));
const repository = "Rayzxls/Studen-Project";
const ownerId = "252181099";
const ref = "refs/heads/main";
const environment = "owner-recovery";
const audience = "https://beagleclassroom.com/api/auth/owner-recovery";

// Pin the original repository and personal owner by numeric ID, not display
// names, repository admin permissions, a PR, or an arbitrary workflow.
export async function verifyOwnerRun(
  token: string,
  key: JWTVerifyGetKey = keys
) {
  const { payload: p } = await jwtVerify(token, key, {
    algorithms: ["RS256"],
    issuer,
    audience,
    subject: `repo:${repository}:environment:${environment}`,
    requiredClaims: ["iat", "exp", "nbf", "jti"],
    maxTokenAge: "5m",
  });
  if (
    p.repository !== repository ||
    p.repository_id !== "1256921253" ||
    p.repository_owner_id !== ownerId ||
    p.actor_id !== ownerId ||
    p.event_name !== "workflow_dispatch" ||
    p.environment !== environment ||
    p.ref !== ref ||
    p.workflow_ref !==
      `${repository}/.github/workflows/owner-recovery.yml@${ref}` ||
    p.runner_environment !== "github-hosted" ||
    p.run_attempt !== "1" ||
    typeof p.run_id !== "string" ||
    !/^\d{1,20}$/.test(p.run_id)
  )
    throw new Error("invalid_owner_proof");
  return p.run_id;
}
