import "server-only";
import { NextResponse } from "next/server";
import { internalApiSecret } from "@/lib/env";
import { verifyInternalRequest } from "./internal-auth";

/**
 * Wraps an /api/internal/* handler with HMAC verification. Rejects with 401
 * (no detail, to avoid leaking which check failed). Returns 500 if the
 * server itself has no secret configured.
 */
export function withInternalAuth(
  handler: (request: Request, rawBody: string) => Promise<Response>,
) {
  return async (request: Request): Promise<Response> => {
    let secret: string;
    try {
      secret = internalApiSecret();
    } catch {
      console.error("INTERNAL_API_SECRET is missing or too short");
      return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
    }
    const verified = await verifyInternalRequest(request, secret);
    if (!verified.ok) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return handler(request, verified.body);
  };
}
