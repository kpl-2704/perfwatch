import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  signPayload,
  signedHeaders,
  verifyInternalRequest,
  verifySignature,
} from "@/lib/security/internal-auth";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const NOW = new Date("2026-12-01T12:00:00Z");
const TS = String(Math.floor(NOW.getTime() / 1000));
const BODY = JSON.stringify({ page_id: "p1", device: "mobile", trigger: "schedule" });

describe("signPayload", () => {
  it("is HMAC-SHA256 hex of `${timestamp}.${body}`", () => {
    const expected = createHmac("sha256", SECRET).update(`${TS}.${BODY}`).digest("hex");
    expect(signPayload(SECRET, TS, BODY)).toBe(expected);
  });
});

describe("verifySignature", () => {
  const sig = signPayload(SECRET, TS, BODY);

  it("accepts a valid signature", () => {
    expect(
      verifySignature({ secret: SECRET, timestamp: TS, signature: sig, body: BODY, now: NOW }),
    ).toEqual({
      ok: true,
    });
  });

  it("accepts upper-case hex", () => {
    expect(
      verifySignature({
        secret: SECRET,
        timestamp: TS,
        signature: sig.toUpperCase(),
        body: BODY,
        now: NOW,
      }).ok,
    ).toBe(true);
  });

  it("rejects a wrong signature", () => {
    const wrong = signPayload("another-secret-another-secret-123", TS, BODY);
    expect(
      verifySignature({ secret: SECRET, timestamp: TS, signature: wrong, body: BODY, now: NOW }),
    ).toEqual({
      ok: false,
      reason: "mismatch",
    });
  });

  it("rejects a tampered body", () => {
    expect(
      verifySignature({ secret: SECRET, timestamp: TS, signature: sig, body: BODY + " ", now: NOW })
        .ok,
    ).toBe(false);
  });

  it("rejects stale and future timestamps beyond 5 minutes", () => {
    for (const offset of [-301, 301]) {
      const ts = String(Number(TS) + offset);
      const s = signPayload(SECRET, ts, BODY);
      expect(
        verifySignature({ secret: SECRET, timestamp: ts, signature: s, body: BODY, now: NOW }),
      ).toEqual({
        ok: false,
        reason: "stale",
      });
    }
    const edge = String(Number(TS) - 300);
    expect(
      verifySignature({
        secret: SECRET,
        timestamp: edge,
        signature: signPayload(SECRET, edge, BODY),
        body: BODY,
        now: NOW,
      }).ok,
    ).toBe(true);
  });

  it.each([
    [null, "abc", "missing"],
    [TS, null, "missing"],
    ["12.5", "a".repeat(64), "malformed"],
    [TS, "not-hex", "malformed"],
    [TS, "a".repeat(63), "malformed"],
  ] as const)("rejects timestamp=%s signature=%s (%s)", (timestamp, signature, reason) => {
    expect(verifySignature({ secret: SECRET, timestamp, signature, body: BODY, now: NOW })).toEqual(
      {
        ok: false,
        reason,
      },
    );
  });
});

describe("verifyInternalRequest", () => {
  it("round-trips with signedHeaders for POST and returns the raw body", async () => {
    const req = new Request("http://localhost/api/internal/check-page", {
      method: "POST",
      headers: { "content-type": "application/json", ...signedHeaders(SECRET, BODY, NOW) },
      body: BODY,
    });
    expect(await verifyInternalRequest(req, SECRET, NOW)).toEqual({ ok: true, body: BODY });
  });

  it("signs GET requests over the empty body", async () => {
    const req = new Request("http://localhost/api/internal/due-projects?window=15", {
      headers: signedHeaders(SECRET, "", NOW),
    });
    expect((await verifyInternalRequest(req, SECRET, NOW)).ok).toBe(true);
  });

  it("rejects unsigned requests", async () => {
    const req = new Request("http://localhost/api/internal/due-projects");
    expect(await verifyInternalRequest(req, SECRET, NOW)).toEqual({ ok: false, reason: "missing" });
  });

  it("uses the documented header names", () => {
    expect(Object.keys(signedHeaders(SECRET, "", NOW)).sort()).toEqual(
      [SIGNATURE_HEADER, TIMESTAMP_HEADER].sort(),
    );
    expect(SIGNATURE_HEADER).toBe("x-perfwatch-signature");
    expect(TIMESTAMP_HEADER).toBe("x-perfwatch-timestamp");
  });
});
