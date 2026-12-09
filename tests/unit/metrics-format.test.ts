import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatCls,
  formatMetric,
  formatMs,
  formatRelative,
  formatScore,
  formatSeconds,
  rate,
} from "@/lib/metrics/format";
import { latestOkRuns, summarizeProject, type RunLite } from "@/lib/projects/summary";

describe("rate", () => {
  it.each([
    ["perf_score", 90, "good"],
    ["perf_score", 89, "needs-improvement"],
    ["perf_score", 50, "needs-improvement"],
    ["perf_score", 49, "poor"],
    ["lcp_ms", 2500, "good"],
    ["lcp_ms", 2501, "needs-improvement"],
    ["lcp_ms", 4000, "needs-improvement"],
    ["lcp_ms", 4001, "poor"],
    ["fcp_ms", 1800, "good"],
    ["fcp_ms", 3001, "poor"],
    ["tbt_ms", 200, "good"],
    ["tbt_ms", 600, "needs-improvement"],
    ["tbt_ms", 601, "poor"],
    ["cls", 0.1, "good"],
    ["cls", 0.25, "needs-improvement"],
    ["cls", 0.251, "poor"],
  ] as const)("%s %s → %s", (metric, value, expected) => {
    expect(rate(metric, value)).toBe(expected);
  });

  it("returns null for missing values", () => {
    expect(rate("lcp_ms", null)).toBeNull();
    expect(rate("cls", undefined)).toBeNull();
    expect(rate("tbt_ms", Number.NaN)).toBeNull();
  });
});

describe("formatting", () => {
  it("uses the PRD units", () => {
    expect(formatSeconds(1834)).toBe("1.8 s");
    expect(formatMs(123.4)).toBe("123 ms");
    expect(formatMs(1234)).toBe("1,234 ms");
    expect(formatCls(0.0312)).toBe("0.031");
    expect(formatBytes(140 * 1024)).toBe("140 KB");
    expect(formatBytes(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(formatScore(91.4)).toBe("91");
  });

  it("shows a dash for missing values", () => {
    for (const fn of [formatSeconds, formatMs, formatCls, formatBytes, formatScore]) {
      expect(fn(null)).toBe("–");
    }
  });

  it("dispatches by metric", () => {
    expect(formatMetric("perf_score", 64)).toBe("64");
    expect(formatMetric("lcp_ms", 4200)).toBe("4.2 s");
    expect(formatMetric("fcp_ms", 1100)).toBe("1.1 s");
    expect(formatMetric("tbt_ms", 120)).toBe("120 ms");
    expect(formatMetric("cls", 0.03)).toBe("0.030");
  });

  it("formats relative times", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(formatRelative(null, now)).toBe("Never");
    expect(formatRelative("2026-12-01T11:59:30Z", now)).toBe("30 seconds ago");
    expect(formatRelative("2026-12-01T11:55:00Z", now)).toBe("5 minutes ago");
    expect(formatRelative("2026-12-01T09:00:00Z", now)).toBe("3 hours ago");
    expect(formatRelative("2026-11-29T12:00:00Z", now)).toBe("2 days ago");
  });
});

describe("project summary", () => {
  const run = (
    page_id: string,
    device: "mobile" | "desktop",
    perf_score: number | null,
    created_at: string,
    status: "ok" | "failed" = "ok",
  ): RunLite => ({ page_id, device, perf_score, created_at, status });

  it("picks the latest ok run per page+device", () => {
    const latest = latestOkRuns([
      run("a", "mobile", 80, "2026-11-01T00:00:00Z"),
      run("a", "mobile", 70, "2026-11-03T00:00:00Z"),
      run("a", "mobile", 10, "2026-11-04T00:00:00Z", "failed"),
      run("a", "desktop", 95, "2026-11-02T00:00:00Z"),
    ]);
    expect(latest.get("a:mobile")?.perf_score).toBe(70);
    expect(latest.get("a:desktop")?.perf_score).toBe(95);
  });

  it("reports worst current score over active pairs and the last check time", () => {
    const runs = [
      run("a", "mobile", 64, "2026-11-30T00:00:00Z"),
      run("a", "desktop", 98, "2026-11-30T00:00:00Z"),
      run("b", "mobile", 40, "2026-11-30T00:00:00Z"), // inactive page, ignored for worst
      run("a", "mobile", null, "2026-12-01T00:00:00Z", "failed"),
    ];
    expect(
      summarizeProject(
        [
          { page_id: "a", device: "mobile" },
          { page_id: "a", device: "desktop" },
          { page_id: "c", device: "mobile" }, // never measured
        ],
        runs,
        2,
      ),
    ).toEqual({ worstScore: 64, lastCheckAt: "2026-12-01T00:00:00Z", openRegressions: 2 });
  });

  it("handles a project with no runs", () => {
    expect(summarizeProject([{ page_id: "a", device: "mobile" }], [], 0)).toEqual({
      worstScore: null,
      lastCheckAt: null,
      openRegressions: 0,
    });
  });
});
