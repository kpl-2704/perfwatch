/**
 * Regression severity (PRD §7.3), computed from the baseline and the
 * confirmed (median) values.
 *
 * - high:   score drops >= 20, or LCP > 4000 ms
 * - medium: score drops >= 12, or LCP or CLS moves from "good" to worse
 *           (LCP good <= 2500 ms, CLS good <= 0.1)
 * - low:    anything else
 */
import type { Severity } from "@/lib/supabase/database.types";

export type SeverityInput = {
  perf_score: number | null;
  lcp_ms: number | null;
  cls: number | null;
};

export const LCP_GOOD_MS = 2500;
export const LCP_POOR_MS = 4000;
export const CLS_GOOD = 0.1;

const RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2 };

export function severityRank(s: Severity): number {
  return RANK[s];
}

function scoreDrop(before: SeverityInput, after: SeverityInput): number {
  if (before.perf_score === null || after.perf_score === null) return 0;
  return before.perf_score - after.perf_score;
}

export function severityOf(before: SeverityInput, after: SeverityInput): Severity {
  const drop = scoreDrop(before, after);
  if (drop >= 20 || (after.lcp_ms !== null && after.lcp_ms > LCP_POOR_MS)) return "high";

  const lcpLeftGood =
    before.lcp_ms !== null &&
    after.lcp_ms !== null &&
    before.lcp_ms <= LCP_GOOD_MS &&
    after.lcp_ms > LCP_GOOD_MS;
  const clsLeftGood =
    before.cls !== null && after.cls !== null && before.cls <= CLS_GOOD && after.cls > CLS_GOOD;
  if (drop >= 12 || lcpLeftGood || clsLeftGood) return "medium";

  return "low";
}
