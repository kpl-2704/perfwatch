/**
 * Regression detection (PRD §7.3). Pure functions, no I/O: the caller loads
 * history from the database, runs confirmation checks and persists results.
 *
 * Flow for a new successful run (any trigger except `confirm`):
 *   detect()          → insufficient_data | baseline_reset | ok | suspected
 *   suspected → caller runs 2 confirmation checks → confirm() → confirmed | noise
 *   confirmed → severityOf() + decideGrouping() → create/update + alert?
 *   not suspected and a regression is open → shouldAutoResolve()
 */
import type { Severity } from "@/lib/supabase/database.types";
import { severityRank } from "./severity";

export const METRICS = [
  "perf_score",
  "lcp_ms",
  "tbt_ms",
  "cls",
  "total_bytes",
  "js_bytes",
] as const;
export type MetricKey = (typeof METRICS)[number];
export type MetricValues = Record<MetricKey, number | null>;

export type HistoryRun = MetricValues & {
  id: string;
  created_at: string;
  status: "ok" | "failed";
  trigger: "schedule" | "deploy" | "manual" | "confirm";
  lighthouse_version: string | null;
};

/** Any regression (open or closed) for the same page + device. */
export type RegressionWindow = { created_at: string; resolved_at: string | null };

export type MetricChange = { metric: MetricKey; before: number; after: number; delta: number };

export const BASELINE_SIZE = 5;
export const MIN_BASELINE_RUNS = 3;
export const CONFIRM_RUNS = 2;

const KB = 1024;

/**
 * "Worse by at least" rules. Where two parts are given, both must hold.
 * Values are compared in integer units (ms, bytes, thousandths of CLS) so
 * floating-point noise can't flip a boundary case.
 */
export function isWorse(metric: MetricKey, before: number, after: number): boolean {
  switch (metric) {
    case "perf_score":
      return before - after >= 8;
    case "lcp_ms":
      return after - before >= 500 && after >= before * 1.2;
    case "tbt_ms":
      return after - before >= 200 && after >= before * 1.3;
    case "cls": {
      const b = Math.round(before * 1000);
      const a = Math.round(after * 1000);
      return a - b >= 50 && a > 100;
    }
    case "total_bytes":
      return after - before >= 300 * KB && after >= before * 1.2;
    case "js_bytes":
      return after - before >= 100 * KB && after >= before * 1.15;
  }
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Per-metric median, ignoring nulls. */
export function medianValues(runs: MetricValues[]): MetricValues {
  const out = {} as MetricValues;
  for (const m of METRICS) {
    out[m] = median(runs.map((r) => r[m]).filter((v): v is number => v !== null));
  }
  return out;
}

/** Metrics that crossed their threshold, with before/after/delta. */
export function crossedThresholds(baseline: MetricValues, values: MetricValues): MetricChange[] {
  const out: MetricChange[] = [];
  for (const m of METRICS) {
    const before = baseline[m];
    const after = values[m];
    if (before === null || after === null) continue;
    if (isWorse(m, before, after)) out.push({ metric: m, before, after, delta: after - before });
  }
  return out;
}

function inAnyWindow(at: string, windows: RegressionWindow[]): boolean {
  return windows.some((w) => at >= w.created_at && (w.resolved_at === null || at < w.resolved_at));
}

export type Baseline =
  | { state: "insufficient_data" }
  | { state: "ok"; values: MetricValues; lighthouse_version: string | null; run_ids: string[] };

/**
 * Median of the last 5 ok `schedule`/`deploy` runs, skipping runs created
 * while a regression was open, and only runs from the same Lighthouse
 * version as the most recent eligible one (so a version change rebuilds the
 * baseline instead of mixing versions). Fewer than 3 → insufficient_data.
 */
export function computeBaseline(history: HistoryRun[], windows: RegressionWindow[]): Baseline {
  const eligible = history
    .filter((r) => r.status === "ok")
    .filter((r) => r.trigger === "schedule" || r.trigger === "deploy")
    .filter((r) => !inAnyWindow(r.created_at, windows))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

  const version = eligible[0]?.lighthouse_version ?? null;
  const sameVersion = eligible
    .filter((r) => r.lighthouse_version === version)
    .slice(0, BASELINE_SIZE);
  if (sameVersion.length < MIN_BASELINE_RUNS) return { state: "insufficient_data" };

  return {
    state: "ok",
    values: medianValues(sameVersion),
    lighthouse_version: version,
    run_ids: sameVersion.map((r) => r.id),
  };
}

export type DetectResult =
  | { state: "insufficient_data" }
  | { state: "baseline_reset"; previous_version: string | null; current_version: string | null }
  | { state: "ok"; baseline: MetricValues }
  | { state: "suspected"; baseline: MetricValues; changes: MetricChange[] };

/**
 * Compares a new ok run with the baseline built from `history` (which must
 * not include the new run).
 */
export function detect(
  run: MetricValues & { lighthouse_version: string | null },
  history: HistoryRun[],
  windows: RegressionWindow[],
): DetectResult {
  const baseline = computeBaseline(history, windows);
  if (baseline.state === "insufficient_data") return baseline;

  if (run.lighthouse_version !== baseline.lighthouse_version) {
    return {
      state: "baseline_reset",
      previous_version: baseline.lighthouse_version,
      current_version: run.lighthouse_version,
    };
  }

  const changes = crossedThresholds(baseline.values, run);
  return changes.length > 0
    ? { state: "suspected", baseline: baseline.values, changes }
    : { state: "ok", baseline: baseline.values };
}

export type ConfirmResult =
  | { state: "confirmed"; median: MetricValues; changes: MetricChange[] }
  | { state: "noise"; median: MetricValues };

/**
 * After a suspected regression the caller runs 2 more checks. The median of
 * the suspect run plus the confirmations decides. Needs at least 2 ok runs;
 * with fewer (both confirmations failed) it can't confirm, so it's noise.
 */
export function confirm(baseline: MetricValues, runs: MetricValues[]): ConfirmResult {
  const med = medianValues(runs);
  if (runs.length < 2) return { state: "noise", median: med };
  const changes = crossedThresholds(baseline, med);
  return changes.length > 0
    ? { state: "confirmed", median: med, changes }
    : { state: "noise", median: med };
}

export type GroupingDecision = { action: "create" | "update"; alert: boolean };

/**
 * One regression per page + device. If one is open, update it and alert only
 * when severity increased; otherwise create a new one and alert.
 */
export function decideGrouping(
  open: { severity: Severity } | null,
  severity: Severity,
): GroupingDecision {
  if (!open) return { action: "create", alert: true };
  return { action: "update", alert: severityRank(severity) > severityRank(open.severity) };
}

/**
 * Auto-resolve when the median of the last 3 ok runs is within every
 * threshold of the baseline stored on the open regression.
 */
export function shouldAutoResolve(
  storedBaseline: MetricValues,
  recentOkRuns: MetricValues[],
): boolean {
  if (recentOkRuns.length < 3) return false;
  return crossedThresholds(storedBaseline, medianValues(recentOkRuns.slice(0, 3))).length === 0;
}

/** Narrows a stored baseline JSON blob back to MetricValues (unknown keys dropped). */
export function toMetricValues(json: unknown): MetricValues {
  const src = (json ?? {}) as Record<string, unknown>;
  const out = {} as MetricValues;
  for (const m of METRICS) {
    const v = src[m];
    out[m] = typeof v === "number" && Number.isFinite(v) ? v : null;
  }
  return out;
}
