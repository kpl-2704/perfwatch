/**
 * Pure helpers for the page-detail charts: which metrics we chart, their
 * rating bands (Google thresholds, PRD §9), the plotted series and the
 * plain-English summary that accompanies every chart (PRD §10).
 */
import {
  formatBytes,
  formatMetric,
  rate,
  RATING_LABEL,
  type RatedMetric,
  type Rating,
} from "@/lib/metrics/format";

export type ChartMetric = "perf_score" | "lcp_ms" | "cls" | "tbt_ms" | "total_bytes";

export type Band = { rating: Rating; from: number; to: number | null };

export type MetricDef = {
  key: ChartMetric;
  label: string;
  short: string;
  /** true when a higher value is better (score) */
  higherIsBetter: boolean;
  bands: Band[];
};

export const CHART_METRICS: MetricDef[] = [
  {
    key: "perf_score",
    label: "Performance score",
    short: "Score",
    higherIsBetter: true,
    bands: [
      { rating: "poor", from: 0, to: 50 },
      { rating: "needs-improvement", from: 50, to: 90 },
      { rating: "good", from: 90, to: 100 },
    ],
  },
  {
    key: "lcp_ms",
    label: "Largest Contentful Paint",
    short: "LCP",
    higherIsBetter: false,
    bands: [
      { rating: "good", from: 0, to: 2500 },
      { rating: "needs-improvement", from: 2500, to: 4000 },
      { rating: "poor", from: 4000, to: null },
    ],
  },
  {
    key: "cls",
    label: "Cumulative Layout Shift",
    short: "CLS",
    higherIsBetter: false,
    bands: [
      { rating: "good", from: 0, to: 0.1 },
      { rating: "needs-improvement", from: 0.1, to: 0.25 },
      { rating: "poor", from: 0.25, to: null },
    ],
  },
  {
    key: "tbt_ms",
    label: "Total Blocking Time",
    short: "TBT",
    higherIsBetter: false,
    bands: [
      { rating: "good", from: 0, to: 200 },
      { rating: "needs-improvement", from: 200, to: 600 },
      { rating: "poor", from: 600, to: null },
    ],
  },
  { key: "total_bytes", label: "Page weight", short: "Weight", higherIsBetter: false, bands: [] },
];

export function formatChartValue(metric: ChartMetric, value: number | null | undefined): string {
  return metric === "total_bytes" ? formatBytes(value) : formatMetric(metric, value);
}

export function rateChartValue(
  metric: ChartMetric,
  value: number | null | undefined,
): Rating | null {
  return metric === "total_bytes" ? null : rate(metric as RatedMetric, value);
}

export type SeriesRun = { created_at: string; status: "ok" | "failed" } & Partial<
  Record<ChartMetric, number | null>
>;

export type Point = { t: number; value: number };

/** Points for one metric from ok runs, oldest first. */
export function buildSeries(runs: SeriesRun[], metric: ChartMetric): Point[] {
  return runs
    .filter((r) => r.status === "ok" && typeof r[metric] === "number")
    .map((r) => ({ t: Date.parse(r.created_at), value: Number(r[metric]) }))
    .sort((a, b) => a.t - b.t);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Upper bound for the y-axis so the top band is visible but data isn't squashed. */
export function yDomainMax(def: MetricDef, points: Point[]): number {
  if (def.key === "perf_score") return 100;
  const dataMax = Math.max(0, ...points.map((p) => p.value));
  const lastBandEdge = def.bands.at(-2)?.to ?? 0; // e.g. 4000 for LCP
  return Math.max(dataMax * 1.1, lastBandEdge * 1.25) || 1;
}

/**
 * Text alternative for a chart (PRD §10): range, latest value with rating,
 * comparison with the period median, and regression count.
 */
export function summarizeSeries(
  def: MetricDef,
  points: Point[],
  days: number,
  regressionCount: number,
): string {
  if (points.length === 0) return `${def.label}: no successful checks in the last ${days} days.`;
  const fmt = (v: number) => formatChartValue(def.key, v);
  const values = points.map((p) => p.value);
  const latest = values.at(-1)!;
  const med = median(values)!;
  const rating = rateChartValue(def.key, latest);
  const ratingText = rating ? ` (${RATING_LABEL[rating]})` : "";

  const parts = [
    `${def.label} over the last ${days} days, ${points.length} check${points.length === 1 ? "" : "s"}:`,
    `ranged from ${fmt(Math.min(...values))} to ${fmt(Math.max(...values))}.`,
    `Latest ${fmt(latest)}${ratingText}`,
  ];
  const changed = med === 0 ? latest !== 0 : Math.abs(latest - med) / Math.abs(med) >= 0.1;
  if (points.length >= 3 && changed) {
    const worse = def.higherIsBetter ? latest < med : latest > med;
    parts[2] += `, ${worse ? "worse" : "better"} than the typical ${fmt(med)}.`;
  } else {
    parts[2] += ".";
  }
  if (regressionCount > 0) {
    parts.push(`${regressionCount} regression${regressionCount === 1 ? "" : "s"} marked.`);
  }
  return parts.join(" ");
}
