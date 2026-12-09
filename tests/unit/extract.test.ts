import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractPageSpeed, TOP_RESOURCES } from "@/lib/pagespeed/extract";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, "../fixtures/pagespeed", name), "utf8"));

describe("extractPageSpeed: normal report", () => {
  const res = extractPageSpeed(fixture("normal-mobile.json"));
  if (!res.ok) throw new Error(res.error);
  const run = res.run;

  it("extracts metric values (score ×100, rounded ms, CLS to 3 dp)", () => {
    expect(run).toMatchObject({
      perf_score: 91,
      lcp_ms: 1835,
      fcp_ms: 1104,
      tbt_ms: 119,
      si_ms: 2104,
      cls: 0.031,
      lighthouse_version: "12.8.2",
    });
  });

  it("extracts byte totals and request count from resource-summary", () => {
    expect(run).toMatchObject({
      total_bytes: 997376,
      js_bytes: 317440,
      image_bytes: 430080,
      request_count: 42,
    });
  });

  it("lists the top 5 failing audits by savings, excluding metrics and passing/informative audits", () => {
    expect(run.failing_audits).toEqual([
      { id: "image-delivery-insight", title: "Improve image delivery", savings_ms: 450 },
      { id: "render-blocking-insight", title: "Render blocking requests", savings_ms: 320 },
      {
        id: "render-blocking-resources",
        title: "Eliminate render-blocking resources",
        savings_ms: 320,
      },
      { id: "unused-javascript", title: "Reduce unused JavaScript", savings_ms: 210 },
      { id: "lcp-discovery-insight", title: "LCP request discovery", savings_ms: 150 },
    ]);
  });

  it("returns resources sorted by size, mapping types and skipping data:/zero-byte entries", () => {
    expect(run.top_resources[0]).toEqual({
      url: "https://example.com/images/hero.webp",
      type: "image",
      bytes: 258048,
    });
    expect(run.top_resources.map((r) => r.type)).toContain("other"); // Fetch → other
    expect(run.top_resources.some((r) => r.url.startsWith("data:"))).toBe(false);
    expect(run.top_resources.some((r) => r.url.includes("googletagmanager"))).toBe(false);
    const sizes = run.top_resources.map((r) => r.bytes);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });

  it("caps resources at 20", () => {
    const big = fixture("normal-mobile.json") as {
      lighthouseResult: { audits: { "network-requests": { details: { items: unknown[] } } } };
    };
    big.lighthouseResult.audits["network-requests"].details.items = Array.from(
      { length: 40 },
      (_, i) => ({
        url: `https://example.com/r${i}.js`,
        resourceType: "Script",
        transferSize: 1000 + i,
      }),
    );
    const out = extractPageSpeed(big);
    expect(out.ok && out.run.top_resources).toHaveLength(TOP_RESOURCES);
    expect(out.ok && out.run.top_resources[0]?.url).toBe("https://example.com/r39.js");
  });
});

describe("extractPageSpeed: recorded real response (Lighthouse 13, example.com, mobile)", () => {
  const res = extractPageSpeed(fixture("recorded-example-mobile.json"));
  if (!res.ok) throw new Error(res.error);
  const run = res.run;

  it("extracts every metric from a real report", () => {
    expect(run.lighthouse_version).toBe("13.6.0");
    expect(run.perf_score).toBe(100);
    for (const k of [
      "lcp_ms",
      "fcp_ms",
      "tbt_ms",
      "si_ms",
      "cls",
      "total_bytes",
      "request_count",
    ] as const) {
      expect(run[k], k).not.toBeNull();
    }
    expect(run.total_bytes).toBe(2322);
    expect(run.request_count).toBe(2);
  });

  it("lists real resources and failing audits", () => {
    expect(run.top_resources.map((r) => r.type).sort()).toEqual(["document", "script"]);
    expect(run.failing_audits[0]).toMatchObject({ id: "render-blocking-insight", savings_ms: 150 });
    expect(run.failing_audits.length).toBeLessThanOrEqual(5);
  });
});

describe("extractPageSpeed: missing audits", () => {
  const res = extractPageSpeed(fixture("missing-audits.json"));
  if (!res.ok) throw new Error(res.error);

  it("returns nulls for absent or errored metrics instead of failing", () => {
    expect(res.run).toMatchObject({
      perf_score: 77,
      fcp_ms: 1900,
      lcp_ms: null,
      tbt_ms: null, // scoreDisplayMode "error"
      si_ms: null,
      cls: 0.18,
      total_bytes: null,
      js_bytes: null,
      image_bytes: null,
      request_count: null,
      top_resources: [],
    });
  });

  it("falls back to opportunity audits when the category has no auditRefs", () => {
    expect(res.run.failing_audits).toEqual([
      { id: "legacy-opportunity", title: "Properly size images", savings_ms: 600 },
    ]);
  });
});

describe("extractPageSpeed: failed run", () => {
  it("reports Lighthouse runtime errors", () => {
    const res = extractPageSpeed(fixture("failed-run.json"));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toMatch(/^ERRORED_DOCUMENT_REQUEST: Lighthouse was unable/);
  });

  it.each([null, {}, { lighthouseResult: { categories: { performance: { score: null } } } }])(
    "rejects malformed input %#",
    (input) => {
      expect(extractPageSpeed(input).ok).toBe(false);
    },
  );
});
