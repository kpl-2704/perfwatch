import { describe, expect, it } from "vitest";
import {
  CHART_METRICS,
  buildSeries,
  formatChartValue,
  median,
  rateChartValue,
  summarizeSeries,
  yDomainMax,
  type MetricDef,
  type SeriesRun,
} from "@/lib/charts/series";

const def = (key: string) => CHART_METRICS.find((m) => m.key === key) as MetricDef;
const run = (day: number, lcp: number | null, status: "ok" | "failed" = "ok"): SeriesRun => ({
  created_at: `2026-11-${String(day).padStart(2, "0")}T21:30:00Z`,
  status,
  lcp_ms: lcp,
  perf_score: lcp === null ? null : 90,
});

describe("buildSeries", () => {
  it("keeps ok runs with a value, oldest first", () => {
    const pts = buildSeries(
      [run(3, 2000), run(1, 1800), run(2, null), run(4, 9000, "failed")],
      "lcp_ms",
    );
    expect(pts.map((p) => p.value)).toEqual([1800, 2000]);
    expect(pts[0]!.t).toBeLessThan(pts[1]!.t);
  });
});

describe("median", () => {
  it("handles odd, even and empty", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("bands", () => {
  it("cover each rated metric contiguously from 0", () => {
    for (const m of CHART_METRICS.filter((m) => m.bands.length)) {
      expect(m.bands[0]!.from).toBe(0);
      m.bands.slice(1).forEach((b, i) => expect(b.from).toBe(m.bands[i]!.to));
    }
  });

  it("agree with the rating function at band edges", () => {
    expect(rateChartValue("lcp_ms", 2500)).toBe("good");
    expect(rateChartValue("lcp_ms", 4001)).toBe("poor");
    expect(rateChartValue("total_bytes", 10)).toBeNull();
  });
});

describe("yDomainMax", () => {
  it("fixes score at 100 and leaves headroom above the poor threshold otherwise", () => {
    expect(yDomainMax(def("perf_score"), [{ t: 0, value: 40 }])).toBe(100);
    expect(yDomainMax(def("lcp_ms"), [{ t: 0, value: 1000 }])).toBe(5000);
    expect(yDomainMax(def("lcp_ms"), [{ t: 0, value: 8000 }])).toBeCloseTo(8800);
    expect(yDomainMax(def("total_bytes"), [])).toBe(1);
  });
});

describe("formatChartValue", () => {
  it("formats bytes and rated metrics", () => {
    expect(formatChartValue("total_bytes", 2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(formatChartValue("lcp_ms", 4200)).toBe("4.2 s");
  });
});

describe("summarizeSeries", () => {
  const lcp = def("lcp_ms");

  it("describes range, latest value, rating and direction", () => {
    const pts = buildSeries([run(1, 1800), run(2, 1900), run(3, 1700), run(4, 4200)], "lcp_ms");
    expect(summarizeSeries(lcp, pts, 30, 1)).toBe(
      "Largest Contentful Paint over the last 30 days, 4 checks: ranged from 1.7 s to 4.2 s. " +
        "Latest 4.2 s (Poor), worse than the typical 1.9 s. 1 regression marked.",
    );
  });

  it("says better when the score improved", () => {
    const pts = [60, 62, 61, 95].map((v, i) => ({ t: i, value: v }));
    expect(summarizeSeries(def("perf_score"), pts, 30, 0)).toContain(
      "Latest 95 (Good), better than the typical",
    );
  });

  it("omits the comparison when stable or with few points", () => {
    const pts = buildSeries([run(1, 1800), run(2, 1850), run(3, 1820)], "lcp_ms");
    expect(summarizeSeries(lcp, pts, 30, 0)).toMatch(/Latest 1\.8 s \(Good\)\.$/);
  });

  it("handles no data", () => {
    expect(summarizeSeries(lcp, [], 90, 0)).toBe(
      "Largest Contentful Paint: no successful checks in the last 90 days.",
    );
  });
});
