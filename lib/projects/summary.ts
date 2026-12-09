/**
 * Pure aggregation over runs/regressions for the projects list and overview.
 */
import type { Device } from "@/lib/supabase/database.types";

export type RunLite = {
  page_id: string;
  device: Device;
  status: "ok" | "failed";
  perf_score: number | null;
  created_at: string;
};

export type PageDeviceKey = `${string}:${Device}`;
export const pageDeviceKey = (pageId: string, device: Device): PageDeviceKey =>
  `${pageId}:${device}`;

/** Latest `ok` run per page+device. Input order doesn't matter. */
export function latestOkRuns<T extends RunLite>(runs: T[]): Map<PageDeviceKey, T> {
  const out = new Map<PageDeviceKey, T>();
  for (const run of runs) {
    if (run.status !== "ok") continue;
    const key = pageDeviceKey(run.page_id, run.device);
    const prev = out.get(key);
    if (!prev || run.created_at > prev.created_at) out.set(key, run);
  }
  return out;
}

export type ProjectSummary = {
  /** Lowest current score across active page+device pairs, or null if none measured yet. */
  worstScore: number | null;
  /** Most recent run of any status. */
  lastCheckAt: string | null;
  openRegressions: number;
};

export function summarizeProject(
  activePairs: { page_id: string; device: Device }[],
  runs: RunLite[],
  openRegressionCount: number,
): ProjectSummary {
  const latest = latestOkRuns(runs);
  let worst: number | null = null;
  for (const { page_id, device } of activePairs) {
    const score = latest.get(pageDeviceKey(page_id, device))?.perf_score;
    if (score === null || score === undefined) continue;
    worst = worst === null ? score : Math.min(worst, score);
  }
  let lastCheckAt: string | null = null;
  for (const r of runs) {
    if (!lastCheckAt || r.created_at > lastCheckAt) lastCheckAt = r.created_at;
  }
  return { worstScore: worst, lastCheckAt, openRegressions: openRegressionCount };
}
