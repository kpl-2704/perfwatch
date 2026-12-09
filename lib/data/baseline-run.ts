import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { crossedThresholds, type MetricValues } from "@/lib/detect/detect";
import type { Database, Device } from "@/lib/supabase/database.types";

/**
 * The "before" run for a regression's resource diff: the newest earlier
 * scheduled/deploy ok run that is within every threshold of the regression's
 * stored baseline. Skips earlier suspect runs (e.g. one that was dismissed as
 * noise) that would otherwise hide the change. Works with the user's session
 * client (RLS) or the service role.
 */
export async function findBaselineRunId(
  db: SupabaseClient<Database>,
  reg: {
    page_id: string;
    device: Device;
    created_at: string;
    run_id: string | null;
    baseline: MetricValues;
  },
): Promise<string | null> {
  const { data, error } = await db
    .from("runs")
    .select("id, perf_score, lcp_ms, tbt_ms, cls, total_bytes, js_bytes")
    .eq("page_id", reg.page_id)
    .eq("device", reg.device)
    .eq("status", "ok")
    .in("trigger", ["schedule", "deploy"])
    .lt("created_at", reg.created_at)
    .neq("id", reg.run_id ?? "00000000-0000-0000-0000-000000000000")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw error;
  const match = data.find(
    (r) =>
      crossedThresholds(reg.baseline, { ...r, cls: r.cls === null ? null : Number(r.cls) })
        .length === 0,
  );
  return match?.id ?? null;
}
