/**
 * Human-readable labels and a one-line headline for a regression's metric
 * changes. Used when there is no AI explanation (pending or failed), so a
 * regression always reads in plain English.
 */
import { formatBytes, formatMetric } from "@/lib/metrics/format";
import type { MetricChange, MetricKey } from "./detect";

export const METRIC_LABEL: Record<MetricKey, string> = {
  perf_score: "Performance score",
  lcp_ms: "Largest Contentful Paint",
  tbt_ms: "Total Blocking Time",
  cls: "Cumulative Layout Shift",
  total_bytes: "Page weight",
  js_bytes: "JavaScript size",
};

const SHORT: Record<MetricKey, string> = {
  perf_score: "score",
  lcp_ms: "LCP",
  tbt_ms: "TBT",
  cls: "CLS",
  total_bytes: "page weight",
  js_bytes: "JavaScript",
};

export function formatMetricValue(metric: MetricKey, value: number | null | undefined): string {
  return metric === "total_bytes" || metric === "js_bytes"
    ? formatBytes(value)
    : formatMetric(metric, value);
}

/** Signed change, e.g. "+2.4 s", "−27", "+2.2 MB". */
export function formatDelta(metric: MetricKey, delta: number): string {
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
  return sign + formatMetricValue(metric, Math.abs(delta));
}

function phrase(c: MetricChange): string {
  const verb =
    c.metric === "perf_score"
      ? "dropped"
      : c.metric === "total_bytes" || c.metric === "js_bytes"
        ? "grew"
        : "rose";
  return `${SHORT[c.metric]} ${verb} from ${formatMetricValue(c.metric, c.before)} to ${formatMetricValue(c.metric, c.after)}`;
}

/** "Score dropped from 91 to 64, LCP rose from 1.8 s to 4.2 s and page weight grew from …." */
export function regressionHeadline(changes: MetricChange[]): string {
  if (changes.length === 0) return "Performance got worse.";
  const parts = changes.map(phrase);
  const text =
    parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

/** Narrows the stored `metrics` JSON to MetricChange[] (drops malformed entries). */
export function toMetricChanges(json: unknown): MetricChange[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter(
      (c): c is MetricChange =>
        typeof c === "object" &&
        c !== null &&
        typeof (c as MetricChange).metric === "string" &&
        (c as MetricChange).metric in METRIC_LABEL &&
        typeof (c as MetricChange).before === "number" &&
        typeof (c as MetricChange).after === "number",
    )
    .map((c) => ({ ...c, delta: typeof c.delta === "number" ? c.delta : c.after - c.before }));
}
