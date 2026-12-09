import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiExplanationSchema } from "@/lib/ai/explain";
import type { AlertData, AlertKind } from "@/lib/alerts/format";
import { toMetricValues } from "@/lib/detect/detect";
import { toMetricChanges } from "@/lib/detect/describe";
import { appUrl } from "@/lib/env";
import { diffResources } from "@/lib/resources/diff";
import type { Database } from "@/lib/supabase/database.types";
import { findBaselineRunId } from "./baseline-run";

/** Everything an alert needs, loaded with the service role (n8n has no user session). */
export async function loadAlertData(
  db: SupabaseClient<Database>,
  regressionId: string,
  kind: AlertKind,
): Promise<AlertData | null> {
  const { data: reg, error } = await db
    .from("regressions")
    .select(
      "id, page_id, device, severity, created_at, run_id, metrics, baseline, ai, ai_status, pages!inner(url, label, projects(id, name))",
    )
    .eq("id", regressionId)
    .maybeSingle();
  if (error) throw error;
  if (!reg || !reg.pages.projects) return null;

  const baselineRunId = await findBaselineRunId(db, {
    ...reg,
    baseline: toMetricValues(reg.baseline),
  });
  const [after, before] = await Promise.all([
    reg.run_id
      ? db.from("run_resources").select("url, type, bytes").eq("run_id", reg.run_id)
      : Promise.resolve({ data: [], error: null }),
    baselineRunId
      ? db.from("run_resources").select("url, type, bytes").eq("run_id", baselineRunId)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (after.error) throw after.error;
  if (before.error) throw before.error;

  const ai = reg.ai_status === "ok" ? aiExplanationSchema.safeParse(reg.ai) : null;
  const project = reg.pages.projects;
  let label = reg.pages.label;
  if (!label) {
    try {
      label = new URL(reg.pages.url).pathname;
    } catch {
      label = reg.pages.url;
    }
  }

  return {
    kind,
    projectName: project.name,
    page: { label, url: reg.pages.url },
    device: reg.device,
    severity: reg.severity,
    changes: toMetricChanges(reg.metrics),
    ai: ai?.success ? ai.data : null,
    resourceChanges: baselineRunId ? diffResources(before.data, after.data, 3) : [],
    link: `${appUrl()}/projects/${project.id}/regressions/${reg.id}`,
  };
}
