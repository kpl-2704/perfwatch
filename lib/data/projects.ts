import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { summarizeProject, type ProjectSummary, type RunLite } from "@/lib/projects/summary";
import { maskSecretUrl } from "@/lib/schemas/project";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Device, RunRow, Severity } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { fetchAllPages } from "./paginate";

/**
 * Dashboard reads. All go through the user's session client, so RLS decides
 * what's visible; a project the user doesn't own is a 404.
 */

/** Window used to find each page's latest run for list/overview summaries. */
const SUMMARY_WINDOW_DAYS = 7;
/** Overview sparklines (PRD §9: 30-day sparkline). */
export const SPARKLINE_WINDOW_DAYS = 30;

const since = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export type ProjectCard = {
  id: string;
  name: string;
  site_url: string;
  pageCount: number;
  summary: ProjectSummary;
};

export async function listProjectCards(): Promise<ProjectCard[]> {
  const supabase = await createClient();

  const [projectsRes, runsRes, regressionsRes] = await Promise.all([
    supabase
      .from("projects")
      .select("id, name, site_url, created_at, pages(id, devices, active)")
      .order("created_at", { ascending: false }),
    // RLS limits this to the user's pages. Note PostgREST's 1000-row cap:
    // fine for a 7-day window at MVP scale; move to a SQL view if it grows.
    supabase
      .from("runs")
      .select("page_id, device, status, perf_score, created_at")
      .gte("created_at", since(SUMMARY_WINDOW_DAYS))
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.from("regressions").select("page_id").eq("status", "open"),
  ]);
  if (projectsRes.error) throw projectsRes.error;
  if (runsRes.error) throw runsRes.error;
  if (regressionsRes.error) throw regressionsRes.error;

  const runsByPage = new Map<string, RunLite[]>();
  for (const r of runsRes.data) {
    const list = runsByPage.get(r.page_id) ?? [];
    list.push(r);
    runsByPage.set(r.page_id, list);
  }
  const openByPage = new Map<string, number>();
  for (const r of regressionsRes.data) {
    openByPage.set(r.page_id, (openByPage.get(r.page_id) ?? 0) + 1);
  }

  return projectsRes.data.map((p) => {
    const active = p.pages.filter((pg) => pg.active);
    const pairs = active.flatMap((pg) => pg.devices.map((device) => ({ page_id: pg.id, device })));
    const runs = p.pages.flatMap((pg) => runsByPage.get(pg.id) ?? []);
    const open = p.pages.reduce((n, pg) => n + (openByPage.get(pg.id) ?? 0), 0);
    return {
      id: p.id,
      name: p.name,
      site_url: p.site_url,
      pageCount: p.pages.length,
      summary: summarizeProject(pairs, runs, open),
    };
  });
}

const idSchema = z.uuid();

export type OverviewRun = Pick<
  RunRow,
  | "page_id"
  | "device"
  | "status"
  | "perf_score"
  | "lcp_ms"
  | "cls"
  | "tbt_ms"
  | "created_at"
  | "error"
>;

export type ProjectOverview = {
  project: { id: string; name: string; site_url: string; check_time: string; timezone: string };
  pages: { id: string; url: string; label: string | null; devices: Device[]; active: boolean }[];
  runs: OverviewRun[];
  openRegressions: { id: string; page_id: string; device: Device; severity: Severity }[];
};

export async function getProjectOverview(projectId: string): Promise<ProjectOverview> {
  if (!idSchema.safeParse(projectId).success) notFound();
  const supabase = await createClient();

  // One round trip: runs and regressions are filtered by project through an
  // inner join on pages, so they don't wait for the page ids. RLS still
  // applies to every table involved.
  const [projectRes, runRows, regRes] = await Promise.all([
    supabase
      .from("projects")
      .select("id, name, site_url, check_time, timezone, pages(id, url, label, devices, active)")
      .eq("id", projectId)
      .maybeSingle(),
    // 30 days for the overview sparklines; paged past the 1000-row cap.
    fetchAllPages((from, to) =>
      supabase
        .from("runs")
        .select(
          "page_id, device, status, perf_score, lcp_ms, cls, tbt_ms, created_at, error, pages!inner(project_id)",
        )
        .eq("pages.project_id", projectId)
        .gte("created_at", since(SPARKLINE_WINDOW_DAYS))
        .order("created_at", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("regressions")
      .select("id, page_id, device, severity, pages!inner(project_id)")
      .eq("pages.project_id", projectId)
      .eq("status", "open"),
  ]);
  if (projectRes.error) throw projectRes.error;
  if (regRes.error) throw regRes.error;
  const project = projectRes.data;
  if (!project) notFound();

  const { pages, ...rest } = project;
  return {
    project: { ...rest, check_time: rest.check_time.slice(0, 5) },
    pages: [...pages].sort((a, b) => a.url.localeCompare(b.url)),
    runs: runRows.map(({ pages: _join, ...r }): OverviewRun => r),
    openRegressions: regRes.data.map(({ pages: _join, ...r }) => r),
  };
}

export type ProjectSettings = {
  project: {
    id: string;
    name: string;
    site_url: string;
    check_time: string;
    timezone: string;
    alert_email: string | null;
    github_repo: string | null;
  };
  /** Masked webhook (host + last 4 chars); the full URL never reaches the client. */
  slackWebhookMasked: string | null;
  pages: { id: string; url: string; label: string | null; devices: Device[]; active: boolean }[];
};

export async function getProjectSettings(projectId: string): Promise<ProjectSettings> {
  if (!idSchema.safeParse(projectId).success) notFound();
  const supabase = await createClient();

  // Ownership check through RLS first; only then use the service role to read
  // the write-only webhook column.
  const { data: project, error } = await supabase
    .from("projects")
    .select(
      "id, name, site_url, check_time, timezone, alert_email, github_repo, pages(id, url, label, devices, active)",
    )
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const { data: secret } = await createAdminClient()
    .from("projects")
    .select("slack_webhook_url")
    .eq("id", project.id)
    .single();

  const { pages, ...rest } = project;
  return {
    project: { ...rest, check_time: rest.check_time.slice(0, 5) },
    slackWebhookMasked: maskSecretUrl(secret?.slack_webhook_url ?? null),
    pages: [...pages].sort((a, b) => a.url.localeCompare(b.url)),
  };
}
