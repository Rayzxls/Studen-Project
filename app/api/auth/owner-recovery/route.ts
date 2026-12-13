import { db } from "@/lib/db/client";
import { ownerRecovery } from "@/lib/identity/owner-recovery";

export async function POST(request: Request) {
  const proof = request.headers
    .get("authorization")
    ?.match(/^Bearer ([\w.-]{1,8192})$/)?.[1];
  if (!proof) return new Response(null, { status: 403 });
  try {
    await ownerRecovery(db, process.env).request(proof);
    return new Response(null, { status: 202 });
  } catch {
    return new Response(null, { status: 403 });
  }
}
