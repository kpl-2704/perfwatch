import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findBaselineRunId } from "@/lib/data/baseline-run";
import { toMetricValues } from "@/lib/detect/detect";
import { toMetricChanges } from "@/lib/detect/describe";
import { geminiConfig } from "@/lib/env";
import type { Database, Json } from "@/lib/supabase/database.types";
import { buildAIInput, type AIInput, type Commit, type FailingAudit } from "./build-input";
import { MAX_ATTEMPTS, explainRegression, type ExplainResult } from "./explain";

/**
 * Loads everything the AI needs for one regression, enforces the daily cap,
 * calls Gemini and stores the result (ai + ai_status).
 */

/** PRD §7.4: max 50 AI calls per project per day. */
export const DAILY_AI_CALL_LIMIT = 50;

export type Explainer = (input: AIInput) => Promise<ExplainResult>;

type Db = SupabaseClient<Database>;

function startOfUtcDay(now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

/**
 * Calls used today, estimated from regressions explained today (ok or failed).
 * No call log table exists, so each explanation is counted at its maximum
 * (MAX_ATTEMPTS = 2 calls); the cap can never be exceeded, at the price of
 * stopping at 25 explanations a day when every one needed a retry.
 */
async function callsUsedToday(db: Db, projectId: string, now: Date): Promise<number> {
  const { count, error } = await db
    .from("regressions")
    .select("id, pages!inner(project_id)", { count: "exact", head: true })
    .eq("pages.project_id", projectId)
    .in("ai_status", ["ok", "failed"])
    .gte("created_at", startOfUtcDay(now));
  if (error) throw error;
  return (count ?? 0) * MAX_ATTEMPTS;
}

export async function loadAIInput(db: Db, regressionId: string) {
  const { data: reg, error } = await db
    .from("regressions")
    .select(
      "id, page_id, device, metrics, baseline, run_id, deploy_id, created_at, pages!inner(url, label, project_id)",
    )
    .eq("id", regressionId)
    .single();
  if (error) throw error;

  const [runRes, afterRes, beforeRunId, deployRes] = await Promise.all([
    reg.run_id
      ? db.from("runs").select("failing_audits").eq("id", reg.run_id).single()
      : Promise.resolve({ data: null, error: null }),
    reg.run_id
      ? db.from("run_resources").select("url, type, bytes").eq("run_id", reg.run_id)
      : Promise.resolve({ data: [], error: null }),
    findBaselineRunId(db, { ...reg, baseline: toMetricValues(reg.baseline) }),
    reg.deploy_id
      ? db
          .from("deploys")
          .select("commit_sha, commit_message, author, changed_files")
          .eq("id", reg.deploy_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  for (const r of [runRes, afterRes, deployRes]) if (r.error) throw r.error;

  let before: { url: string; type: string; bytes: number }[] = [];
  if (beforeRunId) {
    const { data, error: bErr } = await db
      .from("run_resources")
      .select("url, type, bytes")
      .eq("run_id", beforeRunId);
    if (bErr) throw bErr;
    before = data;
  }

  // v1.1 will load all commits since the baseline; for now the deploy's own commit, if any.
  const d = deployRes.data;
  const commits: Commit[] = d?.commit_sha
    ? [
        {
          sha: d.commit_sha,
          message: d.commit_message ?? "",
          author: d.author,
          files: d.changed_files ?? [],
        },
      ]
    : [];

  return {
    projectId: reg.pages.project_id,
    input: buildAIInput({
      page: { url: reg.pages.url, label: reg.pages.label },
      device: reg.device,
      changes: toMetricChanges(reg.metrics),
      beforeResources: before,
      afterResources: afterRes.data ?? [],
      failingAudits: (runRes.data?.failing_audits ?? null) as FailingAudit[] | null,
      commits,
    }),
  };
}

export type ExplainOutcome = "ok" | "failed" | "capped" | "not_configured";

export async function explainAndStore(
  db: Db,
  regressionId: string,
  explainer?: Explainer,
  now: Date = new Date(),
): Promise<ExplainOutcome> {
  const { projectId, input } = await loadAIInput(db, regressionId);

  let explain = explainer;
  if (!explain) {
    const cfg = geminiConfig();
    if (!cfg) {
      await db.from("regressions").update({ ai_status: "failed" }).eq("id", regressionId);
      return "not_configured";
    }
    explain = (i) => explainRegression(i, cfg);
  }

  if ((await callsUsedToday(db, projectId, now)) + MAX_ATTEMPTS > DAILY_AI_CALL_LIMIT) {
    await db.from("regressions").update({ ai_status: "failed" }).eq("id", regressionId);
    return "capped";
  }

  const result = await explain(input);
  const { error } = await db
    .from("regressions")
    .update(
      result.ok
        ? { ai: result.ai as unknown as Json, ai_status: "ok" }
        : { ai: null, ai_status: "failed" },
    )
    .eq("id", regressionId);
  if (error) throw error;
  if (!result.ok) console.error(`AI explanation failed for ${regressionId}: ${result.error}`);
  return result.ok ? "ok" : "failed";
}
