import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  CONFIRM_RUNS,
  confirm,
  decideGrouping,
  detect,
  shouldAutoResolve,
  toMetricValues,
  type HistoryRun,
  type MetricValues,
} from "@/lib/detect/detect";
import { explainAndStore, type Explainer } from "@/lib/ai/explain-regression";
import { severityOf } from "@/lib/detect/severity";
import { pageSpeedApiKey } from "@/lib/env";
import { runPageSpeed, type PageSpeedResult, type Strategy } from "@/lib/pagespeed/client";
import { extractPageSpeed, type ExtractedRun } from "@/lib/pagespeed/extract";
import { UrlGuardError, parsePublicUrl } from "@/lib/security/url-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AlertChannel, Database, Device, Json, RunRow } from "@/lib/supabase/database.types";

/**
 * POST /api/internal/check-page core (PRD §7.5):
 * PageSpeed → extract → save run → detect → if suspected, 2 confirmation
 * runs → if confirmed, create/update the regression → otherwise check
 * auto-resolve. New regressions get an AI explanation (Gemini) before the
 * response is returned.
 */

export const checkPageInputSchema = z.object({
  page_id: z.uuid(),
  device: z.enum(["mobile", "desktop"]),
  trigger: z.enum(["schedule", "deploy", "manual", "confirm"]),
  deploy_id: z.uuid().optional(),
});
export type CheckPageInput = z.infer<typeof checkPageInputSchema>;

export type CheckOutcome =
  "ok" | "failed" | "regression" | "recovered" | "noise" | "insufficient_data";

export type CheckPageResult =
  | {
      status: "done";
      run_id: string;
      outcome: CheckOutcome;
      regression_id?: string;
      alert?: { kind: "regression" | "recovered"; channels: AlertChannel[] };
      /** Extra context, e.g. "baseline_reset" after a Lighthouse upgrade. */
      note?: string;
    }
  | { status: "not_found" }
  | { status: "inactive" };

/** Injectable for tests and the regression simulator; defaults hit the real services. */
export type CheckDeps = {
  db?: SupabaseClient<Database>;
  pageSpeed?: (url: string, device: Strategy) => Promise<PageSpeedResult>;
  /** AI explainer for new regressions; false skips AI (ai_status stays 'pending'). */
  explain?: Explainer | false;
};

type Db = SupabaseClient<Database>;
type RunInsert = Omit<RunRow, "id" | "created_at">;
type Measured = { row: RunInsert; resources: ExtractedRun["top_resources"] };

const HISTORY_LIMIT = 100;

function baseRow(input: CheckPageInput, trigger: RunRow["trigger"]) {
  return {
    page_id: input.page_id,
    device: input.device,
    trigger,
    deploy_id: input.deploy_id ?? null,
  };
}

function failedRow(input: CheckPageInput, trigger: RunRow["trigger"], error: string): RunInsert {
  return {
    ...baseRow(input, trigger),
    status: "failed",
    error: error.slice(0, 1000),
    perf_score: null,
    lcp_ms: null,
    fcp_ms: null,
    tbt_ms: null,
    si_ms: null,
    cls: null,
    total_bytes: null,
    js_bytes: null,
    image_bytes: null,
    request_count: null,
    failing_audits: null,
    lighthouse_version: null,
  };
}

function okRow(input: CheckPageInput, trigger: RunRow["trigger"], r: ExtractedRun): RunInsert {
  return {
    ...baseRow(input, trigger),
    status: "ok",
    error: null,
    perf_score: r.perf_score,
    lcp_ms: r.lcp_ms,
    fcp_ms: r.fcp_ms,
    tbt_ms: r.tbt_ms,
    si_ms: r.si_ms,
    cls: r.cls,
    total_bytes: r.total_bytes,
    js_bytes: r.js_bytes,
    image_bytes: r.image_bytes,
    request_count: r.request_count,
    failing_audits: r.failing_audits as unknown as Json,
    lighthouse_version: r.lighthouse_version,
  };
}

async function measure(
  url: string,
  input: CheckPageInput,
  trigger: RunRow["trigger"],
  pageSpeed: NonNullable<CheckDeps["pageSpeed"]>,
): Promise<Measured> {
  try {
    parsePublicUrl(url);
    const ps = await pageSpeed(url, input.device);
    if (!ps.ok) {
      const msg = ps.status ? `PageSpeed HTTP ${ps.status}: ${ps.error}` : ps.error;
      return { row: failedRow(input, trigger, msg), resources: [] };
    }
    const extracted = extractPageSpeed(ps.json);
    return extracted.ok
      ? { row: okRow(input, trigger, extracted.run), resources: extracted.run.top_resources }
      : { row: failedRow(input, trigger, extracted.error), resources: [] };
  } catch (err) {
    if (!(err instanceof UrlGuardError)) console.error("checkPage measure failed", err);
    const msg =
      err instanceof UrlGuardError
        ? `Blocked URL: ${err.message}`
        : "Unexpected error running check";
    return { row: failedRow(input, trigger, msg), resources: [] };
  }
}

async function saveRun(db: Db, m: Measured): Promise<{ id: string }> {
  const { data: run, error } = await db.from("runs").insert(m.row).select("id").single();
  if (error) throw error;
  if (m.resources.length > 0) {
    const { error: resErr } = await db
      .from("run_resources")
      .insert(
        m.resources.map((r) => ({ run_id: run.id, url: r.url, type: r.type, bytes: r.bytes })),
      );
    if (resErr) console.error("Saving run_resources failed", resErr.message);
  }
  return run;
}

const values = (r: RunInsert | HistoryRun): MetricValues => ({
  perf_score: r.perf_score,
  lcp_ms: r.lcp_ms,
  tbt_ms: r.tbt_ms,
  cls: r.cls === null ? null : Number(r.cls),
  total_bytes: r.total_bytes,
  js_bytes: r.js_bytes,
});

async function loadContext(db: Db, pageId: string, device: Device) {
  const [runsRes, regsRes] = await Promise.all([
    db
      .from("runs")
      .select(
        "id, created_at, status, trigger, lighthouse_version, perf_score, lcp_ms, tbt_ms, cls, total_bytes, js_bytes",
      )
      .eq("page_id", pageId)
      .eq("device", device)
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT),
    db
      .from("regressions")
      .select("id, created_at, resolved_at, status, severity, baseline")
      .eq("page_id", pageId)
      .eq("device", device),
  ]);
  if (runsRes.error) throw runsRes.error;
  if (regsRes.error) throw regsRes.error;
  const runs: HistoryRun[] = runsRes.data.map((r) => ({
    ...r,
    cls: r.cls === null ? null : Number(r.cls),
  }));
  const regressions = regsRes.data;
  return {
    runs,
    windows: regressions.map((r) => ({ created_at: r.created_at, resolved_at: r.resolved_at })),
    open: regressions.find((r) => r.status === "open") ?? null,
  };
}

async function alertChannels(db: Db, pageId: string): Promise<AlertChannel[]> {
  const { data } = await db
    .from("pages")
    .select("projects(slack_webhook_url, alert_email)")
    .eq("id", pageId)
    .single();
  const p = data?.projects;
  const channels: AlertChannel[] = [];
  if (p?.slack_webhook_url) channels.push("slack");
  if (p?.alert_email) channels.push("email");
  return channels;
}

export async function checkPage(
  input: CheckPageInput,
  deps: CheckDeps = {},
): Promise<CheckPageResult> {
  const db = deps.db ?? createAdminClient();
  const pageSpeed =
    deps.pageSpeed ??
    ((url: string, device: Strategy) => runPageSpeed(url, device, { apiKey: pageSpeedApiKey() }));

  const { data: page, error: pageErr } = await db
    .from("pages")
    .select("id, url, devices, active")
    .eq("id", input.page_id)
    .maybeSingle();
  if (pageErr) throw pageErr;
  if (!page) return { status: "not_found" };
  if (!page.active || !page.devices.includes(input.device)) return { status: "inactive" };

  // 1. Measure and save.
  const first = await measure(page.url, input, input.trigger, pageSpeed);
  const run = await saveRun(db, first);
  const done = (
    outcome: CheckOutcome,
    extra: Partial<Extract<CheckPageResult, { status: "done" }>> = {},
  ) => ({ status: "done", run_id: run.id, outcome, ...extra }) as const;

  // A failed run never creates a regression; confirmation runs are not re-detected.
  if (first.row.status === "failed") return done("failed");
  if (input.trigger === "confirm") return done("ok");

  // 2. Detect against the baseline (history excludes the run just saved).
  const ctx = await loadContext(db, input.page_id, input.device);
  const history = ctx.runs.filter((r) => r.id !== run.id);
  const result = detect(
    { ...values(first.row), lighthouse_version: first.row.lighthouse_version },
    history,
    ctx.windows,
  );

  if (result.state === "baseline_reset") return done("ok", { note: "baseline_reset" });

  if (result.state === "suspected") {
    // 3. Two confirmation runs; median of the three decides.
    const okValues: MetricValues[] = [values(first.row)];
    for (let i = 0; i < CONFIRM_RUNS; i++) {
      const m = await measure(page.url, input, "confirm", pageSpeed);
      await saveRun(db, m);
      if (m.row.status === "ok") okValues.push(values(m.row));
    }
    const confirmed = confirm(result.baseline, okValues);
    if (confirmed.state === "noise") return done("noise");

    // 4. Create or update the one regression for this page + device.
    const severity = severityOf(result.baseline, confirmed.median);
    const decision = decideGrouping(ctx.open, severity);
    const metrics = confirmed.changes as unknown as Json;
    let regressionId: string;

    if (decision.action === "update" && ctx.open) {
      const { error } = await db
        .from("regressions")
        .update({ metrics, severity })
        .eq("id", ctx.open.id)
        .eq("status", "open");
      if (error) throw error;
      regressionId = ctx.open.id;
    } else {
      const { data: created, error } = await db
        .from("regressions")
        .insert({
          page_id: input.page_id,
          device: input.device,
          baseline: result.baseline as unknown as Json,
          run_id: run.id,
          deploy_id: input.deploy_id ?? null,
          metrics,
          severity,
          status: "open",
          ai_status: "pending",
        })
        .select("id")
        .single();
      if (error) {
        // 23505: another check opened one concurrently (unique open index). Update it instead.
        if (error.code !== "23505") throw error;
        const { data: existing, error: upErr } = await db
          .from("regressions")
          .update({ metrics, severity })
          .eq("page_id", input.page_id)
          .eq("device", input.device)
          .eq("status", "open")
          .select("id")
          .single();
        if (upErr) throw upErr;
        return done("regression", { regression_id: existing.id });
      }
      regressionId = created.id;

      // AI explanation for new regressions, before responding, so the alert
      // n8n builds next can include it. Failures never fail the check.
      if (deps.explain !== false) {
        try {
          await explainAndStore(db, regressionId, deps.explain);
        } catch (err) {
          console.error("AI explanation step failed", err);
          await db.from("regressions").update({ ai_status: "failed" }).eq("id", regressionId);
        }
      }
    }

    return done("regression", {
      regression_id: regressionId,
      ...(decision.alert
        ? {
            alert: {
              kind: "regression" as const,
              channels: await alertChannels(db, input.page_id),
            },
          }
        : {}),
    });
  }

  // 5. Not suspected (or not enough data): maybe the open regression recovered.
  if (ctx.open) {
    const recentOk = ctx.runs.filter((r) => r.status === "ok").map(values);
    if (shouldAutoResolve(toMetricValues(ctx.open.baseline), recentOk)) {
      const { error } = await db
        .from("regressions")
        .update({ status: "auto_resolved", resolved_at: new Date().toISOString() })
        .eq("id", ctx.open.id)
        .eq("status", "open");
      if (error) throw error;
      return done("recovered", {
        regression_id: ctx.open.id,
        alert: { kind: "recovered", channels: await alertChannels(db, input.page_id) },
      });
    }
  }

  return done(result.state === "insufficient_data" ? "insufficient_data" : "ok");
}

/** Active pages of a project expanded per device (PRD §7.5 project-pages). */
export async function projectPagePairs(projectId: string) {
  const { data, error } = await createAdminClient()
    .from("pages")
    .select("id, url, devices")
    .eq("project_id", projectId)
    .eq("active", true)
    .order("url");
  if (error) throw error;
  return data.flatMap((p) => p.devices.map((device) => ({ page_id: p.id, url: p.url, device })));
}
