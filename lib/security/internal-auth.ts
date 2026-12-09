import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * HMAC auth for /api/internal/* and the n8n run-now webhook (PRD §7.5).
 *
 *   x-perfwatch-timestamp: Unix time in SECONDS
 *   x-perfwatch-signature: hex HMAC-SHA256 of `${timestamp}.${rawBody}`
 *
 * For GET requests the body is the empty string. Requests more than 5 minutes
 * old (or from the future) are rejected to limit replay.
 */

export const SIGNATURE_HEADER = "x-perfwatch-signature";
export const TIMESTAMP_HEADER = "x-perfwatch-timestamp";
export const MAX_SKEW_SECONDS = 5 * 60;

export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function signedHeaders(
  secret: string,
  body: string,
  now: Date = new Date(),
): Record<string, string> {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: signPayload(secret, timestamp, body),
  };
}

export type VerifyResult =
  { ok: true } | { ok: false; reason: "missing" | "malformed" | "stale" | "mismatch" };

export function verifySignature(input: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  body: string;
  now?: Date;
}): VerifyResult {
  const { secret, timestamp, signature, body } = input;
  if (!timestamp || !signature) return { ok: false, reason: "missing" };
  if (!/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) {
    return { ok: false, reason: "malformed" };
  }
  const nowSec = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSec - Number(timestamp)) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: "stale" };
  }
  const expected = Buffer.from(signPayload(secret, timestamp, body), "hex");
  const given = Buffer.from(signature.toLowerCase(), "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, reason: "mismatch" };
  }
  return { ok: true };
}

/**
 * Reads the raw body once and verifies the request. Returns the body text so
 * the route can JSON.parse it (the signature covers the exact bytes).
 */
export async function verifyInternalRequest(
  request: Request,
  secret: string,
  now?: Date,
): Promise<{ ok: true; body: string } | { ok: false; reason: string }> {
  const body = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
  const res = verifySignature({
    secret,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
    body,
    now,
  });
  return res.ok ? { ok: true, body } : { ok: false, reason: res.reason };
}
