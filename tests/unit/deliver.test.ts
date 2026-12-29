import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RESEND_ENDPOINT, sendEmail, sendSlack } from "@/lib/alerts/deliver";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterAll(() => server.close());

const HOOK = "https://hooks.slack.com/services/T000/B000/abc123";
const KEY = "re_test_key";
const email = { subject: "S", html: "<p>H</p>", text: "T" };
const slack = { text: "hello", blocks: [] };
const sleep = async () => {};
let logged: string[];

beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void logged.push(a.join(" ")));
  vi.stubEnv("RESEND_API_KEY", KEY);
  vi.stubEnv("ALERT_EMAIL_FROM", "");
});
afterEach(() => {
  // PRD §14 rule 5: no secrets in logs.
  expect(logged.join("\n")).not.toMatch(/re_test_key|abc123|you@example\.com/);
  server.resetHandlers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function respond(url: string, ...statuses: number[]) {
  const seen: { headers: Headers; body: unknown }[] = [];
  server.use(
    http.post(url, async ({ request }) => {
      seen.push({ headers: request.headers, body: await request.json() });
      const status = statuses[Math.min(seen.length, statuses.length) - 1]!;
      return HttpResponse.json({}, { status });
    }),
  );
  return seen;
}

describe("sendEmail", () => {
  it("sends through Resend with the default test sender", async () => {
    const seen = respond(RESEND_ENDPOINT, 200);
    expect(await sendEmail("you@example.com", email, { sleep })).toBe(true);
    expect(seen[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(seen[0]!.body).toEqual({
      from: "PerfWatch <onboarding@resend.dev>",
      to: ["you@example.com"],
      ...email,
    });
  });

  it("uses ALERT_EMAIL_FROM when set", async () => {
    vi.stubEnv("ALERT_EMAIL_FROM", "PerfWatch <alerts@mine.dev>");
    const seen = respond(RESEND_ENDPOINT, 200);
    await sendEmail("you@example.com", email, { sleep });
    expect(seen[0]!.body).toMatchObject({ from: "PerfWatch <alerts@mine.dev>" });
  });

  it("retries once on 5xx with the same idempotency key", async () => {
    const seen = respond(RESEND_ENDPOINT, 500, 200);
    expect(await sendEmail("you@example.com", email, { sleep })).toBe(true);
    const keys = seen.map((s) => s.headers.get("idempotency-key"));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
  });

  it("gives up after the retry", async () => {
    const seen = respond(RESEND_ENDPOINT, 503);
    expect(await sendEmail("you@example.com", email, { sleep })).toBe(false);
    expect(seen).toHaveLength(2);
  });

  it("doesn't retry a rejected request", async () => {
    const seen = respond(RESEND_ENDPOINT, 403);
    expect(await sendEmail("you@example.com", email, { sleep })).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it("reports failure without an API key, and calls nothing", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const seen = respond(RESEND_ENDPOINT, 200);
    expect(await sendEmail("you@example.com", email, { sleep })).toBe(false);
    expect(seen).toHaveLength(0);
  });
});

describe("sendSlack", () => {
  it("posts the payload to the webhook", async () => {
    const seen = respond(HOOK, 200);
    expect(await sendSlack(HOOK, slack, { sleep })).toBe(true);
    expect(seen[0]!.body).toEqual(slack);
  });

  it.each([
    "http://169.254.169.254/latest/meta-data",
    "https://hooks.slack.com.evil.example/services/T/B/x",
    "https://example.com/?u=https://hooks.slack.com/services/T/B/x",
    "",
  ])("never sends a request to %s", async (url) => {
    const fetchImpl = vi.fn();
    expect(await sendSlack(url, slack, { sleep, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("treats a network error as undelivered", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    expect(await sendSlack(HOOK, slack, { sleep, fetchImpl })).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
