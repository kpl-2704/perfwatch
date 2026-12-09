/**
 * Detection pipeline against a real Supabase project (`pnpm test:integration`):
 * checkPage() with PageSpeed replaced by fixtures. Covers baseline building,
 * noise, a confirmed regression, grouping, auto-resolve, the Lighthouse
 * version reset and failed runs. Creates a throwaway user and deletes it.
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AIInput } from "@/lib/ai/build-input";
import type { ExplainResult } from "@/lib/ai/explain";
import { checkPage, type CheckPageResult } from "@/lib/checks/check-page";
import type { Database } from "@/lib/supabase/database.types";
import { NORMAL, REGRESSED, fakePageSpeed } from "../fixtures/pagespeed/factory";

config({ path: ".env.local", quiet: true });
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

let db: SupabaseClient<Database>;
let userId: string;
let pageId: string;

const input = () => ({ page_id: pageId, device: "mobile" as const, trigger: "schedule" as const });
const done = (r: CheckPageResult) => {
  if (r.status !== "done") throw new Error(`unexpected ${r.status}`);
  return r;
};

async function regressions() {
  const { data, error } = await db
    .from("regressions")
    .select("id, status, severity, metrics, baseline, resolved_at, ai, ai_status")
    .eq("page_id", pageId);
  if (error) throw error;
  return data;
}

describe.skipIf(!URL_ || !SERVICE)("detection pipeline (fixtures)", () => {
  beforeAll(async () => {
    db = createClient<Database>(URL_!, SERVICE!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.auth.admin.createUser({
      email: `detect-${randomUUID().slice(0, 8)}@perfwatch.test`,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
    const { data: project } = await db
      .from("projects")
      .insert({
        owner_id: userId,
        name: "Detection test",
        site_url: "https://example.com",
        alert_email: "alerts@example.com",
      })
      .select("id")
      .single();
    const { data: page } = await db
      .from("pages")
      .insert({ project_id: project!.id, url: "https://example.com/", devices: ["mobile"] })
      .select("id")
      .single();
    pageId = page!.id;
  }, 60_000);

  afterAll(async () => {
    if (userId) await db.auth.admin.deleteUser(userId);
  }, 60_000);

  it("reports insufficient data until 3 baseline runs exist", async () => {
    for (let i = 0; i < 2; i++) {
      const r = done(await checkPage(input(), { db, pageSpeed: fakePageSpeed(NORMAL) }));
      expect(r.outcome).toBe("insufficient_data");
    }
    const r = done(await checkPage(input(), { db, pageSpeed: fakePageSpeed(NORMAL) }));
    expect(r.outcome).toBe("insufficient_data"); // baseline = 2 prior runs
    const r4 = done(await checkPage(input(), { db, pageSpeed: fakePageSpeed(NORMAL) }));
    expect(r4.outcome).toBe("ok");
  }, 60_000);

  it("a failed PageSpeed call saves a failed run and never a regression", async () => {
    const r = done(await checkPage(input(), { db, pageSpeed: fakePageSpeed("fail") }));
    expect(r.outcome).toBe("failed");
    expect(await regressions()).toEqual([]);
  }, 30_000);

  it("noise: one bad run, confirmations come back normal", async () => {
    const ps = fakePageSpeed(REGRESSED, NORMAL, NORMAL);
    const r = done(await checkPage(input(), { db, pageSpeed: ps }));
    expect(r.outcome).toBe("noise");
    expect(ps.calls).toHaveLength(3);
    expect(await regressions()).toEqual([]);
  }, 30_000);

  it("confirmed regression: created with baseline, metrics, severity, AI explanation and an alert", async () => {
    const ps = fakePageSpeed(REGRESSED);
    const seen: AIInput[] = [];
    const explain = async (i: AIInput): Promise<ExplainResult> => {
      seen.push(i);
      return { ok: true, ai: FAKE_AI, attempts: 1 };
    };
    const r = done(await checkPage(input(), { db, pageSpeed: ps, explain }));
    expect(r.outcome).toBe("regression");
    expect(ps.calls).toHaveLength(3);
    expect(r.alert).toEqual({ kind: "regression", channels: ["email"] });

    const [reg] = await regressions();
    expect(reg).toMatchObject({
      id: r.regression_id,
      status: "open",
      severity: "high",
      ai_status: "ok",
      ai: FAKE_AI,
    });
    // The AI saw the crossed metrics and the new 2.4 MB banner.
    expect(seen).toHaveLength(1);
    expect(seen[0]!.metrics.map((m) => m.metric)).toEqual(["perf_score", "lcp_ms", "total_bytes"]);
    expect(seen[0]!.resource_changes[0]).toMatchObject({
      change: "added",
      url: "https://example.com/images/banner-diwali.png",
      after_kb: 2400,
    });
    const metrics = reg!.metrics as { metric: string; before: number; after: number }[];
    expect(metrics.map((m) => m.metric)).toEqual(["perf_score", "lcp_ms", "total_bytes"]);
    expect(metrics.find((m) => m.metric === "lcp_ms")).toMatchObject({ before: 1800, after: 4200 });
    expect((reg!.baseline as { perf_score: number }).perf_score).toBe(91);

    // Confirmation runs are saved with trigger 'confirm'.
    const { count } = await db
      .from("runs")
      .select("id", { count: "exact", head: true })
      .eq("page_id", pageId)
      .eq("trigger", "confirm");
    expect(count).toBe(4); // 2 from the noise case + 2 here
  }, 30_000);

  it("groups into the open regression without re-alerting at the same severity", async () => {
    const r = done(await checkPage(input(), { db, pageSpeed: fakePageSpeed(REGRESSED) }));
    expect(r.outcome).toBe("regression");
    expect(r.alert).toBeUndefined();
    expect(await regressions()).toHaveLength(1);
  }, 30_000);

  it("auto-resolves once the median of the last 3 ok runs is back within thresholds", async () => {
    const first = done(await checkPage(input(), { db, pageSpeed: fakePageSpeed(NORMAL) }));
    expect(first.outcome).toBe("ok"); // newest 3: normal, bad, bad
    const second = done(await checkPage(input(), { db, pageSpeed: fakePageSpeed(NORMAL) }));
    expect(second.outcome).toBe("recovered");
    expect(second.alert).toEqual({ kind: "recovered", channels: ["email"] });
    const [reg] = await regressions();
    expect(reg!.status).toBe("auto_resolved");
    expect(reg!.resolved_at).not.toBeNull();
  }, 60_000);

  it("a Lighthouse version change resets the baseline instead of alerting", async () => {
    const r = done(
      await checkPage(input(), {
        db,
        pageSpeed: fakePageSpeed({ ...REGRESSED, version: "14.0.0" }),
      }),
    );
    expect(r.outcome).toBe("ok");
    expect(r.note).toBe("baseline_reset");
    expect((await regressions()).filter((x) => x.status === "open")).toHaveLength(0);
  }, 30_000);

  it("AI failure: regression still created with ai_status='failed' and the alert goes out", async () => {
    const page = await newPageWithBaseline("/ai-fails");
    const r = done(
      await checkPage(
        { page_id: page, device: "mobile", trigger: "schedule" },
        {
          db,
          pageSpeed: fakePageSpeed(REGRESSED),
          explain: async () => ({ ok: false, error: "Invalid JSON from model", attempts: 2 }),
        },
      ),
    );
    expect(r.outcome).toBe("regression");
    expect(r.alert?.kind).toBe("regression");
    const { data } = await db
      .from("regressions")
      .select("ai, ai_status")
      .eq("page_id", page)
      .single();
    expect(data).toEqual({ ai: null, ai_status: "failed" });
  }, 30_000);

  it("daily cap: after 50 AI calls today the explainer is not called", async () => {
    const page = await newPageWithBaseline("/capped");
    // 25 explanations today, each counted at its 2-call maximum = 50 calls.
    const { error } = await db.from("regressions").insert(
      Array.from({ length: 25 }, () => ({
        page_id: page,
        device: "mobile" as const,
        baseline: {},
        metrics: [],
        severity: "low" as const,
        status: "fixed" as const,
        ai_status: "ok" as const,
      })),
    );
    if (error) throw error;
    let called = 0;
    const r = done(
      await checkPage(
        { page_id: page, device: "mobile", trigger: "schedule" },
        {
          db,
          pageSpeed: fakePageSpeed(REGRESSED),
          explain: async () => {
            called++;
            return { ok: true, ai: FAKE_AI, attempts: 1 };
          },
        },
      ),
    );
    expect(r.outcome).toBe("regression");
    expect(called).toBe(0);
    const { data } = await db
      .from("regressions")
      .select("ai_status")
      .eq("page_id", page)
      .eq("status", "open")
      .single();
    expect(data?.ai_status).toBe("failed");
  }, 30_000);
});

const FAKE_AI = {
  summary: "Homepage got slower because a new banner image is very large.",
  likely_cause: "banner-diwali.png is 2.4 MB.",
  evidence: ["LCP went from 1.8 s to 4.2 s"],
  fix: "Convert it to WebP.",
  confidence: "high" as const,
};

/** A fresh page in the same project with 5 normal scheduled runs as its baseline. */
async function newPageWithBaseline(path: string): Promise<string> {
  const { data: first } = await db.from("pages").select("project_id").eq("id", pageId).single();
  const { data: page, error } = await db
    .from("pages")
    .insert({
      project_id: first!.project_id,
      url: `https://example.com${path}`,
      devices: ["mobile"],
    })
    .select("id")
    .single();
  if (error) throw error;
  const day = 86_400_000;
  const { error: runErr } = await db.from("runs").insert(
    [5, 4, 3, 2, 1].map((d) => ({
      page_id: page.id,
      device: "mobile" as const,
      trigger: "schedule" as const,
      status: "ok" as const,
      perf_score: NORMAL.score,
      lcp_ms: NORMAL.lcp,
      tbt_ms: NORMAL.tbt,
      cls: NORMAL.cls,
      total_bytes: NORMAL.totalKb * 1024,
      js_bytes: NORMAL.jsKb * 1024,
      lighthouse_version: "13.6.0",
      created_at: new Date(Date.now() - d * day).toISOString(),
    })),
  );
  if (runErr) throw runErr;
  return page.id;
}
