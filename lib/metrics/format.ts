/**
 * Metric ratings (Google thresholds, PRD §9) and display formatting.
 * Pure functions, safe on client and server.
 */

export type Rating = "good" | "needs-improvement" | "poor";
export type RatedMetric = "perf_score" | "lcp_ms" | "fcp_ms" | "tbt_ms" | "cls";

export const RATING_LABEL: Record<Rating, string> = {
  good: "Good",
  "needs-improvement": "Needs work",
  poor: "Poor",
};

export function rate(metric: RatedMetric, value: number | null | undefined): Rating | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  switch (metric) {
    case "perf_score":
      return value >= 90 ? "good" : value < 50 ? "poor" : "needs-improvement";
    case "lcp_ms":
      return value <= 2500 ? "good" : value > 4000 ? "poor" : "needs-improvement";
    case "fcp_ms":
      return value <= 1800 ? "good" : value > 3000 ? "poor" : "needs-improvement";
    case "tbt_ms":
      return value <= 200 ? "good" : value > 600 ? "poor" : "needs-improvement";
    case "cls":
      return value <= 0.1 ? "good" : value > 0.25 ? "poor" : "needs-improvement";
  }
}

const DASH = "–";

/** 1834 → "1.8 s" */
export function formatSeconds(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return DASH;
  return `${(ms / 1000).toFixed(1)} s`;
}

/** 123.4 → "123 ms" */
export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return DASH;
  return `${Math.round(ms).toLocaleString("en-US")} ms`;
}

/** 0.0312 → "0.031" */
export function formatCls(cls: number | null | undefined): string {
  if (cls === null || cls === undefined) return DASH;
  return Number(cls).toFixed(3);
}

/** Bytes → "140 KB" / "2.4 MB" (1 KB = 1024 B) */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return DASH;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024).toLocaleString("en-US")} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatScore(score: number | null | undefined): string {
  return score === null || score === undefined ? DASH : String(Math.round(score));
}

export function formatMetric(metric: RatedMetric, value: number | null | undefined): string {
  switch (metric) {
    case "perf_score":
      return formatScore(value);
    case "lcp_ms":
    case "fcp_ms":
      return formatSeconds(value);
    case "tbt_ms":
      return formatMs(value);
    case "cls":
      return formatCls(value);
  }
}

/** "3 hours ago" style, relative to `now`. */
export function formatRelative(iso: string | null | undefined, now: Date): string {
  if (!iso) return "Never";
  const diffSec = Math.round((new Date(iso).getTime() - now.getTime()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  return rtf.format(Math.round(diffSec / 86400), "day");
}
