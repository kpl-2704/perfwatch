import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import type { Device, RegressionStatus, RunRow, Severity } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { fetchAllPages } from "./paginate";

/** PRD §10: chart queries limited to the last 90 days. */
export const CHART_WINDOW_DAYS = 90;

export type DetailRun = Pick<
  RunRow,
  | "id"
  | "created_at"
  | "trigger"
  | "status"
  | "error"
  | "perf_score"
  | "lcp_ms"
  | "fcp_ms"
  | "tbt_ms"
  | "si_ms"
  | "cls"
  | "total_bytes"
  | "js_bytes"
  | "image_bytes"
  | "request_count"
  | "lighthouse_version"
>;

export type PageDetail = {
  project: { id: string; name: string; timezone: string };
  page: { id: string; url: string; label: string | null; devices: Device[]; active: boolean };
  device: Device;
  runs: DetailRun[];
  regressions: {
    id: string;
    created_at: string;
    severity: Severity;
    status: RegressionStatus;
    resolved_at: string | null;
  }[];
  resources: { url: string; type: string; bytes: number }[];
};

const RUN_COLUMNS =
  "id, created_at, trigger, status, error, perf_score, lcp_ms, fcp_ms, tbt_ms, si_ms, cls, total_bytes, js_bytes, image_bytes, request_count, lighthouse_version";

export async function getPageDetail(
  projectId: string,
  pageId: string,
  deviceParam: string | undefined,
): Promise<PageDetail> {
  if (!z.uuid().safeParse(projectId).success || !z.uuid().safeParse(pageId).success) notFound();
  const supabase = await createClient();

  // RLS hides pages of projects the user doesn't own.
  const { data: page, error } = await supabase
    .from("pages")
    .select("id, url, label, devices, active, projects(id, name, timezone)")
    .eq("id", pageId)
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw error;
  if (!page || !page.projects) notFound();

  const device: Device = page.devices.includes(deviceParam as Device)
    ? (deviceParam as Device)
    : page.devices[0]!;
  const since = new Date(Date.now() - CHART_WINDOW_DAYS * 86_400_000).toISOString();

  const [runs, regRes] = await Promise.all([
    fetchAllPages<DetailRun>((from, to) =>
      supabase
        .from("runs")
        .select(RUN_COLUMNS)
        .eq("page_id", page.id)
        .eq("device", device)
        .gte("created_at", since)
        .order("created_at", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("regressions")
      .select("id, created_at, severity, status, resolved_at")
      .eq("page_id", page.id)
      .eq("device", device)
      .gte("created_at", since)
      .order("created_at", { ascending: true }),
  ]);
  if (regRes.error) throw regRes.error;

  const latestOk = [...runs].reverse().find((r) => r.status === "ok");
  let resources: PageDetail["resources"] = [];
  if (latestOk) {
    const { data, error: resErr } = await supabase
      .from("run_resources")
      .select("url, type, bytes")
      .eq("run_id", latestOk.id)
      .order("bytes", { ascending: false });
    if (resErr) throw resErr;
    resources = data;
  }

  const { projects: project, ...rest } = page;
  return {
    project: { id: project.id, name: project.name, timezone: project.timezone },
    page: rest,
    device,
    runs,
    regressions: regRes.data,
    resources,
  };
}
