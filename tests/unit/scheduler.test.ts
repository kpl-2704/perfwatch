import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as runCheck } from "@/app/api/internal/run-check/route";
import { POST as tick } from "@/app/api/internal/scheduler-tick/route";
import type { CheckPageInput } from "@/lib/checks/check-page";
import { STAGGER_MS, dispatchChecks } from "@/lib/schedule/dispatch";
import { signPayload, verifySignature } from "@/lib/security/internal-auth";

const SECRET = "s".repeat(40);
const check = (n: number): CheckPageInput => ({
  page_id: `00000000-0000-4000-8000-00000000000${n}`,
  device: "mobile",
  trigger: "schedule",
});

beforeEach(() => {
  vi.stubEnv("INTERNAL_API_SECRET", SECRET);
  vi.stubEnv("APP_URL", "https://app.example/");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("dispatchChecks", () => {
  it("starts each check with its own signed request, spaced out", async () => {
    const fetchImpl = vi.fn(
      async (_url: string, _init: RequestInit) => new Response(null, { status: 202 }),
    );
    const sleep = vi.fn(async () => {});
    const checks = [check(1), check(2), check(3)];
    const result = await dispatchChecks(checks, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
    });
    expect(result).toEqual({ started: 3, failed: 0 });
    expect(sleep.mock.calls).toEqual([[STAGGER_MS], [STAGGER_MS]]);
    fetchImpl.mock.calls.forEach(([url, init], i) => {
      expect(url).toBe("https://app.example/api/internal/run-check");
      const headers = new Headers(init.headers);
      expect(JSON.parse(init.body as string)).toEqual(checks[i]);
      expect(
        verifySignature({
          secret: SECRET,
          timestamp: headers.get("x-perfwatch-timestamp"),
          signature: headers.get("x-perfwatch-signature"),
          body: init.body as string,
        }),
      ).toEqual({ ok: true });
    });
  });

  it("carries on after a check that can't be started", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 202 }));
    expect(
      await dispatchChecks([check(1), check(2), check(3)], { fetchImpl, sleep: async () => {} }),
    ).toEqual({ started: 1, failed: 2 });
  });
});

describe("scheduler routes", () => {
  const request = (body: string, secret = SECRET) => {
    const ts = String(Math.floor(Date.now() / 1000));
    return new Request("https://app.example/x", {
      method: "POST",
      body,
      headers: {
        "x-perfwatch-timestamp": ts,
        "x-perfwatch-signature": signPayload(secret, ts, body),
      },
    });
  };

  it("reject unsigned and wrongly signed requests", async () => {
    for (const route of [tick, runCheck]) {
      const unsigned = new Request("https://app.example/x", { method: "POST", body: "{}" });
      expect((await route(unsigned)).status).toBe(401);
      expect((await route(request("{}", "x".repeat(40)))).status).toBe(401);
    }
  });

  it("run-check rejects an invalid body", async () => {
    expect((await runCheck(request("not json"))).status).toBe(400);
    expect((await runCheck(request('{"page_id":"1"}'))).status).toBe(400);
  });
});

describe("supabase/optional/scheduler.sql", () => {
  const sql = readFileSync("supabase/optional/scheduler.sql", "utf8");

  it("has placeholders instead of real values", () => {
    expect(sql).toContain("'__APP_URL__'");
    expect(sql).toContain("'__INTERNAL_API_SECRET__'");
  });

  it("signs the exact body it sends, the way the app verifies it", () => {
    expect(sql).toContain("extensions.hmac(ts || '.' || body::text, secret, 'sha256')");
    // jsonb '{}' is sent as "{}".
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", SECRET).update(`${ts}.{}`).digest("hex");
    expect(verifySignature({ secret: SECRET, timestamp: ts, signature, body: "{}" }).ok).toBe(true);
  });
});
