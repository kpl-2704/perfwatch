import { describe, expect, it } from "vitest";
import {
  BASELINE_SIZE,
  computeBaseline,
  confirm,
  crossedThresholds,
  decideGrouping,
  detect,
  isWorse,
  median,
  medianValues,
  shouldAutoResolve,
  toMetricValues,
  type HistoryRun,
  type MetricKey,
  type MetricValues,
} from "@/lib/detect/detect";
import { severityOf, severityRank } from "@/lib/detect/severity";

const KB = 1024;

const BASE: MetricValues = {
  perf_score: 91,
  lcp_ms: 1800,
  tbt_ms: 120,
  cls: 0.03,
  total_bytes: 1000 * KB,
  js_bytes: 300 * KB,
};

let seq = 0;
function run(over: Partial<HistoryRun> = {}, day = 1): HistoryRun {
  seq++;
  return {
    id: `r${seq}`,
    created_at: `2026-11-${String(day).padStart(2, "0")}T21:30:00.000Z`,
    status: "ok",
    trigger: "schedule",
    lighthouse_version: "13.6.0",
    ...BASE,
    ...over,
  };
}

/** Five ordinary scheduled runs on days 1–5. */
const history = () => [1, 2, 3, 4, 5].map((d) => run({}, d));

const newRun = (over: Partial<MetricValues> = {}) => ({
  ...BASE,
  lighthouse_version: "13.6.0",
  ...over,
});

describe("median / medianValues / toMetricValues", () => {
  it("median handles empty, odd and even", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("medianValues ignores nulls per metric", () => {
    const m = medianValues([
      { ...BASE, lcp_ms: 1000, cls: null },
      { ...BASE, lcp_ms: 3000, cls: null },
      { ...BASE, lcp_ms: 2000, cls: 0.2 },
    ]);
    expect(m.lcp_ms).toBe(2000);
    expect(m.cls).toBe(0.2);
    expect(medianValues([{ ...BASE, cls: null }]).cls).toBeNull();
  });

  it("toMetricValues narrows stored JSON", () => {
    expect(toMetricValues({ perf_score: 90, lcp_ms: "x", extra: 1, cls: Infinity })).toEqual({
      perf_score: 90,
      lcp_ms: null,
      tbt_ms: null,
      cls: null,
      total_bytes: null,
      js_bytes: null,
    });
    expect(toMetricValues(null).perf_score).toBeNull();
  });
});

describe("thresholds (isWorse)", () => {
  // [metric, before, after, worse?]
  const cases: [MetricKey, number, number, boolean][] = [
    // perf_score: >= 8 points lower
    ["perf_score", 91, 83, true],
    ["perf_score", 91, 84, false],
    // lcp: >= 500 ms AND >= 20%
    ["lcp_ms", 2500, 3000, true], // +500, +20%
    ["lcp_ms", 2500, 2999, false], // +499
    ["lcp_ms", 4000, 4500, false], // +500 but only +12.5%: both-part rule
    ["lcp_ms", 1000, 1300, false], // +30% but only +300 ms: both-part rule
    // tbt: >= 200 ms AND >= 30%
    ["tbt_ms", 100, 300, true],
    ["tbt_ms", 1000, 1200, false], // +200 but +20%
    ["tbt_ms", 0, 200, true], // from zero
    ["tbt_ms", 100, 299, false],
    // cls: >= 0.05 higher AND new > 0.1
    ["cls", 0.06, 0.11, true],
    ["cls", 0.1, 0.15, true], // float-safe (0.15 - 0.1 = 0.04999…)
    ["cls", 0.04, 0.09, false], // +0.05 but still <= 0.1
    ["cls", 0.08, 0.1, false], // new must be > 0.1
    ["cls", 0.2, 0.24, false], // +0.04
    // total_bytes: >= 300 KB AND >= 20%
    ["total_bytes", 1000 * KB, 1300 * KB, true],
    ["total_bytes", 2000 * KB, 2300 * KB, false], // +300 KB but +15%
    ["total_bytes", 500 * KB, 790 * KB, false], // +58% but +290 KB
    // js_bytes: >= 100 KB AND >= 15%
    ["js_bytes", 300 * KB, 400 * KB, true],
    ["js_bytes", 1000 * KB, 1100 * KB, false], // +100 KB but +10%
    ["js_bytes", 100 * KB, 199 * KB, false], // +99%, +99 KB
  ];
  it.each(cases)("%s %d → %d worse=%s", (metric, before, after, worse) => {
    expect(isWorse(metric, before, after)).toBe(worse);
  });

  it("improvements are never worse", () => {
    expect(isWorse("perf_score", 60, 95)).toBe(false);
    expect(isWorse("lcp_ms", 4000, 1000)).toBe(false);
  });
});

describe("crossedThresholds", () => {
  it("lists every crossed metric with before/after/delta and skips nulls", () => {
    const changes = crossedThresholds(BASE, {
      ...BASE,
      perf_score: 64,
      lcp_ms: 4200,
      js_bytes: null,
    });
    expect(changes).toEqual([
      { metric: "perf_score", before: 91, after: 64, delta: -27 },
      { metric: "lcp_ms", before: 1800, after: 4200, delta: 2400 },
    ]);
    expect(crossedThresholds({ ...BASE, perf_score: null }, { ...BASE, perf_score: 10 })).toEqual(
      [],
    );
  });
});

describe("computeBaseline", () => {
  it("returns insufficient_data with fewer than 3 eligible runs", () => {
    expect(computeBaseline([run({}, 1), run({}, 2)], [])).toEqual({ state: "insufficient_data" });
    expect(computeBaseline([], [])).toEqual({ state: "insufficient_data" });
  });

  it("uses the median of the last 5 ok schedule/deploy runs", () => {
    const h = [
      run({ perf_score: 10 }, 1), // oldest: outside the last 5
      run({ perf_score: 90 }, 2),
      run({ perf_score: 92, trigger: "deploy" }, 3),
      run({ perf_score: 88 }, 4),
      run({ perf_score: 94 }, 5),
      run({ perf_score: 91 }, 6),
    ];
    const b = computeBaseline(h, []);
    expect(b.state).toBe("ok");
    if (b.state !== "ok") return;
    expect(b.values.perf_score).toBe(91);
    expect(b.run_ids).toHaveLength(BASELINE_SIZE);
    expect(b.run_ids).not.toContain(h[0]!.id);
  });

  it("doesn't depend on the order history is passed in", () => {
    const h = [
      run({ perf_score: 70 }, 9),
      run({ perf_score: 10 }, 1), // oldest of six: dropped either way
      run({ perf_score: 72 }, 7),
      run({ perf_score: 74 }, 8),
      run({ perf_score: 76 }, 5),
      run({ perf_score: 78 }, 6),
    ];
    const shuffled = computeBaseline(h, []);
    const sorted = computeBaseline([...h].reverse(), []);
    expect(shuffled).toEqual(sorted);
    expect(shuffled.state === "ok" && shuffled.values.perf_score).toBe(74);
  });

  it("ignores failed, manual and confirm runs", () => {
    const h = [
      run({}, 1),
      run({}, 2),
      run({ status: "failed", perf_score: null }, 3),
      run({ trigger: "manual", perf_score: 10 }, 4),
      run({ trigger: "confirm", perf_score: 10 }, 5),
    ];
    expect(computeBaseline(h, []).state).toBe("insufficient_data");
  });

  it("excludes runs created while a regression was open (closed or still open)", () => {
    const h = [
      run({}, 1),
      run({}, 2),
      run({}, 3),
      run({ perf_score: 60 }, 10), // during a closed regression
      run({ perf_score: 60 }, 20), // during the open regression
    ];
    const windows = [
      { created_at: "2026-11-09T00:00:00.000Z", resolved_at: "2026-11-12T00:00:00.000Z" },
      { created_at: "2026-11-19T00:00:00.000Z", resolved_at: null },
    ];
    const b = computeBaseline(h, windows);
    expect(b.state === "ok" && b.values.perf_score).toBe(91);
    expect(b.state === "ok" && b.run_ids).toHaveLength(3);
  });

  it("only uses runs from the latest Lighthouse version", () => {
    const h = [
      run({ lighthouse_version: "12.8.2" }, 1),
      run({ lighthouse_version: "12.8.2" }, 2),
      run({ lighthouse_version: "12.8.2" }, 3),
      run({}, 4),
      run({}, 5),
    ];
    expect(computeBaseline(h, []).state).toBe("insufficient_data");
    const b = computeBaseline([...h, run({}, 6)], []);
    expect(b.state === "ok" && b.lighthouse_version).toBe("13.6.0");
  });
});

describe("detect", () => {
  it("insufficient data", () => {
    expect(detect(newRun(), [run({}, 1)], [])).toEqual({ state: "insufficient_data" });
  });

  it("ok when within thresholds", () => {
    expect(detect(newRun({ perf_score: 85 }), history(), [])).toEqual({
      state: "ok",
      baseline: BASE,
    });
  });

  it("suspected when any metric crosses", () => {
    const r = detect(newRun({ lcp_ms: 4200 }), history(), []);
    expect(r.state).toBe("suspected");
    expect(r.state === "suspected" && r.changes.map((c) => c.metric)).toEqual(["lcp_ms"]);
  });

  it("baseline_reset on a Lighthouse version change, without suspecting", () => {
    expect(
      detect({ ...newRun({ perf_score: 10 }), lighthouse_version: "14.0.0" }, history(), []),
    ).toEqual({ state: "baseline_reset", previous_version: "13.6.0", current_version: "14.0.0" });
  });
});

describe("confirm", () => {
  it("noise: one bad run, then two normal confirmations", () => {
    const res = confirm(BASE, [{ ...BASE, lcp_ms: 4200 }, BASE, { ...BASE, lcp_ms: 1900 }]);
    expect(res.state).toBe("noise");
    expect(res.median.lcp_ms).toBe(1900);
  });

  it("noise when confirmations failed (fewer than 2 ok runs)", () => {
    expect(confirm(BASE, [{ ...BASE, lcp_ms: 4200 }]).state).toBe("noise");
  });

  it("confirmed with 2 of 3 bad runs, reporting median values", () => {
    const res = confirm(BASE, [{ ...BASE, lcp_ms: 4200 }, { ...BASE, lcp_ms: 4100 }, BASE]);
    expect(res).toEqual({
      state: "confirmed",
      median: { ...BASE, lcp_ms: 4100 },
      changes: [{ metric: "lcp_ms", before: 1800, after: 4100, delta: 2300 }],
    });
  });

  // One confirmed regression per metric (PRD §11).
  const bad: Record<MetricKey, number> = {
    perf_score: 70,
    lcp_ms: 3000,
    tbt_ms: 400,
    cls: 0.2,
    total_bytes: 1400 * KB,
    js_bytes: 450 * KB,
  };
  it.each(Object.entries(bad) as [MetricKey, number][])("confirms a %s regression", (m, v) => {
    const worse = { ...BASE, [m]: v };
    const res = confirm(BASE, [worse, worse, worse]);
    expect(res.state).toBe("confirmed");
    expect(res.state === "confirmed" && res.changes.map((c) => c.metric)).toEqual([m]);
  });
});

describe("severityOf", () => {
  const before = { perf_score: 91, lcp_ms: 1800, cls: 0.03 };
  it.each([
    ["score drop 20 → high", { ...before, perf_score: 71 }, "high"],
    ["LCP > 4000 → high", { ...before, lcp_ms: 4001 }, "high"],
    ["LCP exactly 4000 is not high", { ...before, lcp_ms: 4000, perf_score: 90 }, "medium"],
    ["score drop 12 → medium", { ...before, perf_score: 79 }, "medium"],
    ["LCP leaves good → medium", { ...before, lcp_ms: 2600 }, "medium"],
    ["CLS leaves good → medium", { ...before, cls: 0.11 }, "medium"],
    ["small drop → low", { ...before, perf_score: 82 }, "low"],
  ] as const)("%s", (_label, after, expected) => {
    expect(severityOf(before, after)).toBe(expected);
  });

  it("an already-poor metric getting worse doesn't count as leaving good", () => {
    const poorBefore = { perf_score: 70, lcp_ms: 3000, cls: 0.2 };
    expect(severityOf(poorBefore, { perf_score: 65, lcp_ms: 3600, cls: 0.3 })).toBe("low");
  });

  it("handles missing values", () => {
    const none = { perf_score: null, lcp_ms: null, cls: null };
    expect(severityOf(none, none)).toBe("low");
    expect(severityOf(before, { perf_score: null, lcp_ms: null, cls: null })).toBe("low");
  });

  it("ranks severities", () => {
    expect(severityRank("low") < severityRank("medium")).toBe(true);
    expect(severityRank("medium") < severityRank("high")).toBe(true);
  });
});

describe("decideGrouping", () => {
  it("creates and alerts when nothing is open", () => {
    expect(decideGrouping(null, "low")).toEqual({ action: "create", alert: true });
  });
  it("updates an open regression, alerting only when severity increases", () => {
    expect(decideGrouping({ severity: "low" }, "high")).toEqual({ action: "update", alert: true });
    expect(decideGrouping({ severity: "high" }, "high")).toEqual({
      action: "update",
      alert: false,
    });
    expect(decideGrouping({ severity: "high" }, "medium")).toEqual({
      action: "update",
      alert: false,
    });
  });
});

describe("shouldAutoResolve", () => {
  it("resolves when the median of the last 3 ok runs is within thresholds", () => {
    expect(shouldAutoResolve(BASE, [BASE, { ...BASE, lcp_ms: 4200 }, BASE])).toBe(true);
  });
  it("stays open when the median is still over a threshold", () => {
    const bad = { ...BASE, lcp_ms: 4200 };
    expect(shouldAutoResolve(BASE, [bad, bad, BASE])).toBe(false);
  });
  it("needs 3 runs and only looks at the newest 3", () => {
    expect(shouldAutoResolve(BASE, [BASE, BASE])).toBe(false);
    const bad = { ...BASE, lcp_ms: 4200 };
    expect(shouldAutoResolve(BASE, [BASE, BASE, BASE, bad, bad])).toBe(true);
  });
});
