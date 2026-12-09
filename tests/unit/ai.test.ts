import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AI_DIFF_CAP } from "@/lib/resources/diff";
import { MAX_INPUT_CHARS, buildAIInput, renderAIInput, type AIInput } from "@/lib/ai/build-input";
import { MAX_ATTEMPTS, SYSTEM_PROMPT, explainRegression } from "@/lib/ai/explain";

const KB = 1024;
const GEMINI = "https://generativelanguage.googleapis.com/*";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const changes = [
  { metric: "perf_score" as const, before: 91, after: 64, delta: -27 },
  { metric: "lcp_ms" as const, before: 1800, after: 4200, delta: 2400 },
];
const before = [
  { url: "https://example.com/images/banner.webp", type: "image", bytes: 140 * KB },
  { url: "https://example.com/app.js", type: "script", bytes: 300 * KB },
];
const after = [
  { url: "https://example.com/images/banner-diwali.png", type: "image", bytes: 2400 * KB },
  { url: "https://example.com/app.js", type: "script", bytes: 300 * KB },
];

function input(over: Partial<Parameters<typeof buildAIInput>[0]> = {}): AIInput {
  return buildAIInput({
    page: { url: "https://example.com/", label: "Homepage" },
    device: "mobile",
    changes,
    beforeResources: before,
    afterResources: after,
    failingAudits: [
      { id: "a1", title: "Improve image delivery", savings_ms: 2100 },
      { id: "a2", title: "b", savings_ms: 5 },
      { id: "a3", title: "c", savings_ms: 4 },
      { id: "a4", title: "d", savings_ms: 3 },
      { id: "a5", title: "e", savings_ms: 2 },
      { id: "a6", title: "f", savings_ms: 1 },
    ],
    commits: [
      {
        sha: "a3f9c2e81b77",
        message: "Add Diwali banner\n\nlong body",
        author: "dev",
        files: ["public/images/banner-diwali.png"],
      },
    ],
    ...over,
  });
}

const VALID = {
  summary: "Homepage got slower because a new banner image is very large.",
  likely_cause: "banner-diwali.png is 2.4 MB and is the main image.",
  evidence: ["LCP went from 1.8 s to 4.2 s", "New resource banner-diwali.png (2400 KB)"],
  fix: "Convert the banner to WebP and add fetchpriority=high.",
  code_hint: '<img src="banner.webp" fetchpriority="high">',
  suspect_commit: "a3f9c2e",
  confidence: "high",
};

const geminiReply = (text: string) =>
  HttpResponse.json({
    candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }],
  });

describe("buildAIInput", () => {
  it("includes only crossed metrics, formatted, and the page context", () => {
    const i = input();
    expect(i.page).toEqual({ url: "https://example.com/", label: "Homepage", device: "mobile" });
    expect(i.metrics).toEqual([
      { metric: "perf_score", label: "Performance score", before: "91", after: "64" },
      { metric: "lcp_ms", label: "Largest Contentful Paint", before: "1.8 s", after: "4.2 s" },
    ]);
  });

  it("diffs resources correctly (added / removed, unchanged dropped)", () => {
    expect(input().resource_changes).toEqual([
      {
        change: "added",
        url: "https://example.com/images/banner-diwali.png",
        type: "image",
        before_kb: null,
        after_kb: 2400,
      },
      {
        change: "removed",
        url: "https://example.com/images/banner.webp",
        type: "image",
        before_kb: 140,
        after_kb: null,
      },
    ]);
  });

  it("caps the resource diff at 15 entries", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      url: `https://example.com/chunk-${i}.js`,
      type: "script",
      bytes: (60 + i) * KB,
    }));
    expect(input({ beforeResources: [], afterResources: many }).resource_changes).toHaveLength(
      AI_DIFF_CAP,
    );
  });

  it("keeps the top 5 audits and trims commits to first line + file names", () => {
    const i = input();
    expect(i.failing_audits).toHaveLength(5);
    expect(i.failing_audits[0]).toEqual({ title: "Improve image delivery", savings_ms: 2100 });
    expect(i.commits).toEqual([
      {
        sha: "a3f9c2e81b77",
        message: "Add Diwali banner",
        author: "dev",
        files: ["public/images/banner-diwali.png"],
      },
    ]);
    expect(input({ failingAudits: null, commits: undefined }).commits).toEqual([]);
  });

  it("stays within the ~4,000 token budget even with large inputs", () => {
    const long = "x".repeat(2000);
    const i = input({
      page: { url: `https://example.com/${long}`, label: "L" },
      afterResources: Array.from({ length: 40 }, (_, n) => ({
        url: `https://example.com/${n}/${long}.js`,
        type: "script",
        bytes: 999 * KB,
      })),
      commits: Array.from({ length: 30 }, (_, n) => ({
        sha: `${n}`.padStart(40, "a"),
        message: long,
        author: "x",
        files: Array.from({ length: 50 }, () => long),
      })),
    });
    // Worst case still fits the ~4,000-token budget (~4 chars per token).
    expect(renderAIInput(i).length).toBeLessThan(MAX_INPUT_CHARS);
    expect(i.commits).toHaveLength(10);
    expect(i.commits[0]!.files).toHaveLength(10);
    expect(i.page.url.length).toBeLessThanOrEqual(140);
  });
});

describe("explainRegression (Gemini mocked with MSW)", () => {
  const opts = { apiKey: "test-key-123", model: "gemini-flash-latest", retryDelayMs: 0 };

  it("returns a validated explanation and sends schema + system prompt", async () => {
    let body: {
      systemInstruction?: { parts: { text: string }[] };
      generationConfig?: { responseMimeType?: string; responseJsonSchema?: unknown };
      contents?: unknown;
    } = {};
    let url = "";
    server.use(
      http.post(GEMINI, async ({ request }) => {
        url = request.url;
        body = (await request.json()) as typeof body;
        return geminiReply(JSON.stringify(VALID));
      }),
    );
    const res = await explainRegression(input(), opts);
    expect(res).toEqual({ ok: true, ai: VALID, attempts: 1 });
    expect(url).toContain("/v1beta/models/gemini-flash-latest:generateContent");
    expect(body.systemInstruction?.parts[0]?.text).toBe(SYSTEM_PROMPT);
    expect(body.generationConfig?.responseMimeType).toBe("application/json");
    expect(body.generationConfig?.responseJsonSchema).toBeTruthy();
    expect(JSON.stringify(body.contents)).toContain("banner-diwali.png");
  });

  it("retries once after invalid JSON, then succeeds", async () => {
    let calls = 0;
    server.use(
      http.post(GEMINI, () => {
        calls++;
        return geminiReply(calls === 1 ? "{not json" : JSON.stringify(VALID));
      }),
    );
    const res = await explainRegression(input(), opts);
    expect(res).toMatchObject({ ok: true, attempts: 2 });
    expect(calls).toBe(2);
  });

  it("retries once after an API error, then succeeds", async () => {
    let calls = 0;
    server.use(
      http.post(GEMINI, () => {
        calls++;
        return calls === 1
          ? HttpResponse.json({ error: { code: 503, message: "overloaded" } }, { status: 503 })
          : geminiReply(JSON.stringify(VALID));
      }),
    );
    expect(await explainRegression(input(), opts)).toMatchObject({ ok: true, attempts: 2 });
    expect(calls).toBe(2);
  });

  it("fails after two bad attempts (caller sets ai_status='failed')", async () => {
    let calls = 0;
    server.use(
      http.post(GEMINI, () => {
        calls++;
        return geminiReply(JSON.stringify({ summary: "missing fields" }));
      }),
    );
    expect(await explainRegression(input(), opts)).toEqual({
      ok: false,
      error: "Response did not match the schema",
      attempts: MAX_ATTEMPTS,
    });
    expect(calls).toBe(2);
  });

  it("reports API errors without leaking the key", async () => {
    server.use(
      http.post(GEMINI, () =>
        HttpResponse.json(
          { error: { code: 400, message: `API key test-key-123 not valid` } },
          { status: 400 },
        ),
      ),
    );
    const res = await explainRegression(input(), opts);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).not.toContain("test-key-123");
  });

  it("drops a suspect commit that isn't in the input and maps null optionals", async () => {
    server.use(
      http.post(GEMINI, () =>
        geminiReply(JSON.stringify({ ...VALID, suspect_commit: "deadbeef", code_hint: null })),
      ),
    );
    const res = await explainRegression(input(), opts);
    expect(res.ok && res.ai.suspect_commit).toBeUndefined();
    expect(res.ok && res.ai.code_hint).toBeUndefined();

    server.use(
      http.post(GEMINI, () => geminiReply(JSON.stringify({ ...VALID, suspect_commit: "a3f" }))),
    );
    const short = await explainRegression(input(), opts);
    expect(short.ok && short.ai.suspect_commit).toBeUndefined();
  });

  it("handles an empty response as a failure", async () => {
    server.use(http.post(GEMINI, () => HttpResponse.json({ candidates: [] })));
    expect((await explainRegression(input(), opts)).ok).toBe(false);
  });
});
