import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import type { MetricChange, MetricValues } from "@/lib/detect/detect";
import { toMetricValues } from "@/lib/detect/detect";
import { toMetricChanges } from "@/lib/detect/describe";
import { findBaselineRunId } from "./baseline-run";
import { diffResources, type ResourceChange } from "@/lib/resources/diff";
import type {
  AiStatus,
  Device,
  Json,
  RegressionStatus,
  Severity,
} from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

/**
 * Regression reads for the dashboard. User session client, so RLS limits
 * everything to the user's own projects.
 */

const STATUSES = ["open", "fixed", "ignored", "auto_resolved"] as const;
const SEVERITIES = ["high", "medium", "low"] as const;

export const regressionFiltersSchema = z.object({
  status: z.enum([...STATUSES, "all"]).catch("all"),
  severity: z.enum([...SEVERITIES, "all"]).catch("all"),
  page: z.uuid().or(z.literal("all")).catch("all"),
});
export type RegressionFilters = z.infer<typeof regressionFiltersSchema>;

export type RegressionListItem = {
  id: string;
  page_id: string;
  page_label: string;
  page_url: string;
  device: Device;
  severity: Severity;
  status: RegressionStatus;
  created_at: string;
  resolved_at: string | null;
  changes: MetricChange[];
};

function pageLabel(p: { url: string; label: string | null }): string {
  if (p.label) return p.label;
  try {
    return new URL(p.url).pathname;
  } catch {
    return p.url;
  }
}

export async function listRegressions(projectId: string, filters: RegressionFilters) {
  if (!z.uuid().safeParse(projectId).success) notFound();
  const supabase = await createClient();

  let query = supabase
    .from("regressions")
    .select(
      "id, page_id, device, severity, status, created_at, resolved_at, metrics, pages!inner(project_id, url, label)",
    )
    .eq("pages.project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.severity !== "all") query = query.eq("severity", filters.severity);
  if (filters.page !== "all") query = query.eq("page_id", filters.page);

  const [projectRes, regRes] = await Promise.all([
    supabase
      .from("projects")
      .select("id, name, timezone, pages(id, url, label)")
      .eq("id", projectId)
      .maybeSingle(),
    query,
  ]);
  if (projectRes.error) throw projectRes.error;
  if (regRes.error) throw regRes.error;
  if (!projectRes.data) notFound();

  const { pages, ...project } = projectRes.data;
  const items: RegressionListItem[] = regRes.data.map((r) => ({
    id: r.id,
    page_id: r.page_id,
    page_label: pageLabel(r.pages),
    page_url: r.pages.url,
    device: r.device,
    severity: r.severity,
    status: r.status,
    created_at: r.created_at,
    resolved_at: r.resolved_at,
    changes: toMetricChanges(r.metrics),
  }));
  return {
    project,
    pages: [...pages].sort((a, b) => pageLabel(a).localeCompare(pageLabel(b))),
    items,
  };
}

/** AIExplanation (PRD §7.4), loosely validated for display. */
export type AIExplanation = {
  summary: string;
  likely_cause: string;
  evidence: string[];
  fix: string;
  code_hint?: string;
  suspect_commit?: string;
  confidence: "low" | "medium" | "high";
};

const aiSchema = z.object({
  summary: z.string(),
  likely_cause: z.string(),
  evidence: z.array(z.string()),
  fix: z.string(),
  code_hint: z.string().optional(),
  suspect_commit: z.string().optional(),
  confidence: z.enum(["low", "medium", "high"]),
});

export type RegressionDetail = {
  project: { id: string; name: string; timezone: string; github_repo: string | null };
  page: { id: string; url: string; label: string };
  regression: {
    id: string;
    device: Device;
    severity: Severity;
    status: RegressionStatus;
    created_at: string;
    resolved_at: string | null;
    ai_status: AiStatus;
    ai_feedback: "up" | "down" | null;
  };
  baseline: MetricValues;
  changes: MetricChange[];
  ai: AIExplanation | null;
  deploy: {
    commit_sha: string | null;
    commit_message: string | null;
    author: string | null;
    deployed_at: string;
  } | null;
  resourceDiff: ResourceChange[];
  /** False when there was no earlier run to compare resources with. */
  hasBaselineResources: boolean;
};

export async function getRegression(
  projectId: string,
  regressionId: string,
): Promise<RegressionDetail> {
  if (!z.uuid().safeParse(projectId).success || !z.uuid().safeParse(regressionId).success) {
    notFound();
  }
  const supabase = await createClient();

  const { data: reg, error } = await supabase
    .from("regressions")
    .select(
      "id, page_id, device, severity, status, created_at, resolved_at, ai, ai_status, ai_feedback, baseline, metrics, run_id, deploy_id, pages!inner(id, url, label, project_id, projects(id, name, timezone, github_repo))",
    )
    .eq("id", regressionId)
    .eq("pages.project_id", projectId)
    .maybeSingle();
  if (error) throw error;
  if (!reg || !reg.pages.projects) notFound();

  // Resources: the regressed run vs the newest earlier run that matches the baseline.
  const baseline = toMetricValues(reg.baseline);
  const [afterRes, beforeRunId, deployRes] = await Promise.all([
    reg.run_id
      ? supabase.from("run_resources").select("url, type, bytes").eq("run_id", reg.run_id)
      : Promise.resolve({ data: [], error: null }),
    findBaselineRunId(supabase, { ...reg, baseline }),
    reg.deploy_id
      ? supabase
          .from("deploys")
          .select("commit_sha, commit_message, author, deployed_at")
          .eq("id", reg.deploy_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (afterRes.error) throw afterRes.error;
  if (deployRes.error) throw deployRes.error;

  let before: { url: string; type: string; bytes: number }[] = [];
  if (beforeRunId) {
    const { data, error: bErr } = await supabase
      .from("run_resources")
      .select("url, type, bytes")
      .eq("run_id", beforeRunId);
    if (bErr) throw bErr;
    before = data;
  }

  const ai = reg.ai_status === "ok" ? aiSchema.safeParse(reg.ai as Json) : null;
  const project = reg.pages.projects;

  return {
    project: {
      id: project.id,
      name: project.name,
      timezone: project.timezone,
      github_repo: project.github_repo,
    },
    page: { id: reg.pages.id, url: reg.pages.url, label: pageLabel(reg.pages) },
    regression: {
      id: reg.id,
      device: reg.device,
      severity: reg.severity,
      status: reg.status,
      created_at: reg.created_at,
      resolved_at: reg.resolved_at,
      ai_status: reg.ai_status,
      ai_feedback: reg.ai_feedback,
    },
    baseline,
    changes: toMetricChanges(reg.metrics),
    ai: ai?.success ? ai.data : null,
    deploy: deployRes.data,
    resourceDiff: beforeRunId ? diffResources(before, afterRes.data, 50) : [],
    hasBaselineResources: Boolean(beforeRunId),
  };
}
