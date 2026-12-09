import { http, HttpResponse, delay } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PAGESPEED_ENDPOINT,
  RETRY_DELAYS_MS,
  buildPageSpeedUrl,
  runPageSpeed,
} from "@/lib/pagespeed/client";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const PAGE = "https://example.com/";
const ok = { lighthouseResult: { lighthouseVersion: "12.8.2" } };

/** Responds with each status in turn (200 → ok body), counting calls. */
function sequence(...statuses: number[]) {
  const seen: URL[] = [];
  server.use(
    http.get(PAGESPEED_ENDPOINT, ({ request }) => {
      seen.push(new URL(request.url));
      const status = statuses[Math.min(seen.length - 1, statuses.length - 1)]!;
      return status === 200
        ? HttpResponse.json(ok)
        : HttpResponse.json({ error: { code: status, message: `boom ${status}` } }, { status });
    }),
  );
  return seen;
}

describe("buildPageSpeedUrl", () => {
  it("sets url, strategy, category and key", () => {
    const u = new URL(buildPageSpeedUrl(PAGE, "desktop", "k123"));
    expect(u.origin + u.pathname).toBe(PAGESPEED_ENDPOINT);
    expect(Object.fromEntries(u.searchParams)).toEqual({
      url: PAGE,
      strategy: "desktop",
      category: "performance",
      key: "k123",
    });
    expect(new URL(buildPageSpeedUrl(PAGE, "mobile")).searchParams.has("key")).toBe(false);
  });
});

describe("runPageSpeed", () => {
  it("returns the JSON on success", async () => {
    const seen = sequence(200);
    const res = await runPageSpeed(PAGE, "mobile", { apiKey: "k", sleep: vi.fn() });
    expect(res).toEqual({ ok: true, json: ok, attempts: 1 });
    expect(seen[0]?.searchParams.get("strategy")).toBe("mobile");
  });

  it("retries 429 and 5xx with 2/4/8 s backoff, then succeeds", async () => {
    const sleep = vi.fn(async () => {});
    const seen = sequence(429, 500, 503, 200);
    const res = await runPageSpeed(PAGE, "mobile", { sleep });
    expect(res).toMatchObject({ ok: true, attempts: 4 });
    expect(seen).toHaveLength(4);
    expect(sleep.mock.calls.map((c) => (c as unknown[])[0])).toEqual([...RETRY_DELAYS_MS]);
  });

  it("gives up after 3 retries", async () => {
    const sleep = vi.fn(async () => {});
    const seen = sequence(500);
    const res = await runPageSpeed(PAGE, "mobile", { sleep });
    expect(res).toEqual({ ok: false, error: "boom 500", status: 500, attempts: 4 });
    expect(seen).toHaveLength(4);
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it.each([400, 403, 404])("does not retry %i", async (status) => {
    const sleep = vi.fn(async () => {});
    const seen = sequence(status);
    const res = await runPageSpeed(PAGE, "mobile", { sleep });
    expect(res).toMatchObject({ ok: false, status, attempts: 1 });
    expect(seen).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("retries timeouts", async () => {
    let calls = 0;
    server.use(
      http.get(PAGESPEED_ENDPOINT, async () => {
        calls++;
        if (calls === 1) await delay(500);
        return HttpResponse.json(ok);
      }),
    );
    const sleep = vi.fn(async () => {});
    const res = await runPageSpeed(PAGE, "mobile", { sleep, timeoutMs: 50 });
    expect(res).toMatchObject({ ok: true, attempts: 2 });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("retries network errors and reports them on final failure", async () => {
    server.use(http.get(PAGESPEED_ENDPOINT, () => HttpResponse.error()));
    const res = await runPageSpeed(PAGE, "mobile", { sleep: async () => {} });
    expect(res).toEqual({ ok: false, error: "Network error calling PageSpeed", attempts: 4 });
  });

  it("falls back to the status code when the error body isn't JSON", async () => {
    server.use(http.get(PAGESPEED_ENDPOINT, () => new HttpResponse("nope", { status: 400 })));
    const res = await runPageSpeed(PAGE, "mobile", { sleep: async () => {} });
    expect(res).toMatchObject({ ok: false, error: "HTTP 400", status: 400 });
  });
});
