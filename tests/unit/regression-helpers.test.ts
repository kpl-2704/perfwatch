import { describe, expect, it } from "vitest";
import {
  formatDelta,
  formatMetricValue,
  regressionHeadline,
  toMetricChanges,
} from "@/lib/detect/describe";
import { AI_DIFF_CAP, diffResources, type Resource } from "@/lib/resources/diff";

const KB = 1024;
const r = (path: string, kb: number, type = "image"): Resource => ({
  url: `https://example.com${path}`,
  type,
  bytes: kb * KB,
});

describe("diffResources", () => {
  const before = [
    r("/hero.webp", 250),
    r("/banner.webp", 140),
    r("/app.js?v=1", 300, "script"),
    r("/logo.svg", 6),
  ];
  const after = [
    r("/hero.webp", 260), // +10 KB: below the 50 KB threshold
    r("/banner-diwali.png", 2400), // new
    r("/app.js?v=2", 380, "script"), // same file (query ignored), +80 KB
    r("/logo.svg", 6),
  ];

  it("finds added, removed and grown (>= 50 KB) resources, biggest change first", () => {
    expect(diffResources(before, after)).toEqual([
      {
        kind: "added",
        url: "https://example.com/banner-diwali.png",
        type: "image",
        before: null,
        after: 2400 * KB,
        delta: 2400 * KB,
      },
      {
        kind: "removed",
        url: "https://example.com/banner.webp",
        type: "image",
        before: 140 * KB,
        after: null,
        delta: -140 * KB,
      },
      {
        kind: "grown",
        url: "https://example.com/app.js?v=2",
        type: "script",
        before: 300 * KB,
        after: 380 * KB,
        delta: 80 * KB,
      },
    ]);
  });

  it("caps the list (15 for the AI input)", () => {
    const many = Array.from({ length: 30 }, (_, i) => r(`/new-${i}.js`, 10 + i, "script"));
    const out = diffResources([], many);
    expect(out).toHaveLength(AI_DIFF_CAP);
    expect(out[0]!.url).toBe("https://example.com/new-29.js");
    expect(diffResources([], many, 3)).toHaveLength(3);
  });

  it("merges duplicate URLs and copes with unparseable ones", () => {
    const out = diffResources(
      [],
      [
        { url: "not a url", type: "other", bytes: 1 },
        { url: "not a url", type: "other", bytes: 2 },
      ],
    );
    expect(out).toEqual([
      { kind: "added", url: "not a url", type: "other", before: null, after: 3, delta: 3 },
    ]);
  });

  it("returns nothing when nothing changed", () => {
    expect(diffResources(before, before)).toEqual([]);
  });
});

describe("regression wording", () => {
  const changes = [
    { metric: "perf_score" as const, before: 91, after: 64, delta: -27 },
    { metric: "lcp_ms" as const, before: 1800, after: 4200, delta: 2400 },
    { metric: "total_bytes" as const, before: 974 * KB, after: 3234 * KB, delta: 2260 * KB },
  ];

  it("builds a plain-English headline", () => {
    expect(regressionHeadline(changes)).toBe(
      "Score dropped from 91 to 64, LCP rose from 1.8 s to 4.2 s and page weight grew from 974 KB to 3.2 MB.",
    );
    expect(regressionHeadline([changes[1]!])).toBe("LCP rose from 1.8 s to 4.2 s.");
    expect(regressionHeadline([])).toBe("Performance got worse.");
  });

  it("formats values and signed deltas per metric", () => {
    expect(formatMetricValue("js_bytes", 300 * KB)).toBe("300 KB");
    expect(formatMetricValue("cls", 0.2)).toBe("0.200");
    expect(formatDelta("lcp_ms", 2400)).toBe("+2.4 s");
    expect(formatDelta("perf_score", -27)).toBe("−27");
    expect(formatDelta("tbt_ms", 0)).toBe("0 ms");
  });

  it("narrows stored metrics JSON", () => {
    expect(
      toMetricChanges([
        { metric: "lcp_ms", before: 1800, after: 4200 },
        { metric: "bogus", before: 1, after: 2 },
        { metric: "cls", before: "x", after: 1 },
        null,
      ]),
    ).toEqual([{ metric: "lcp_ms", before: 1800, after: 4200, delta: 2400 }]);
    // A stored delta is kept as-is.
    expect(toMetricChanges([{ metric: "perf_score", before: 91, after: 64, delta: -27 }])).toEqual([
      { metric: "perf_score", before: 91, after: 64, delta: -27 },
    ]);
    expect(toMetricChanges({})).toEqual([]);
  });
});
