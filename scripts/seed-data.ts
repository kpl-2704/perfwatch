/**
 * Demo data shared by `pnpm db:seed` and the Playwright e2e setup: one
 * project, 3 pages, 30 days of runs, a deploy and one open regression with an
 * AI explanation. Wipes the given user's projects first (cascades), so it is
 * idempotent and never touches other users' data.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  Device,
  Json,
  RunResourceRow,
  RunRow,
} from "../lib/supabase/database.types";

const LIGHTHOUSE_VERSION = "12.8.2";
const DAYS = 30;

// Deterministic PRNG (mulberry32) so seeded charts look the same every time.
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Profile = {
  score: number;
  lcp: number;
  fcp: number;
  tbt: number;
  si: number;
  cls: number;
  jsKb: number;
  imageKb: number;
  otherKb: number;
  requests: number;
};

type Resource = Omit<RunResourceRow, "run_id">;

const KB = 1024;

function resourcesFor(siteUrl: string, p: Profile, regressed: boolean): Resource[] {
  const u = (path: string) => new URL(path, siteUrl).toString();
  const list: Resource[] = [
    { url: u("/"), type: "document", bytes: 38 * KB },
    {
      url: u("/_next/static/chunks/main.js"),
      type: "script",
      bytes: Math.round(p.jsKb * 0.45 * KB),
    },
    {
      url: u("/_next/static/chunks/framework.js"),
      type: "script",
      bytes: Math.round(p.jsKb * 0.35 * KB),
    },
    {
      url: u("/_next/static/chunks/page.js"),
      type: "script",
      bytes: Math.round(p.jsKb * 0.2 * KB),
    },
    { url: u("/_next/static/css/app.css"), type: "stylesheet", bytes: 42 * KB },
    { url: u("/fonts/inter-var.woff2"), type: "font", bytes: 96 * KB },
    { url: u("/images/hero.webp"), type: "image", bytes: Math.round(p.imageKb * 0.6 * KB) },
    { url: u("/images/logo.svg"), type: "image", bytes: 6 * KB },
  ];
  if (regressed) {
    list.push({ url: u("/images/banner-diwali.png"), type: "image", bytes: 2400 * KB });
  } else {
    list.push({ url: u("/images/banner.webp"), type: "image", bytes: 140 * KB });
  }
  return list.sort((a, b) => b.bytes - a.bytes);
}

function jitter(r: () => number, value: number, pct: number) {
  return value * (1 + (r() * 2 - 1) * pct);
}

function makeRun(
  r: () => number,
  pageId: string,
  device: Device,
  trigger: RunRow["trigger"],
  createdAt: Date,
  p: Profile,
  deployId: string | null,
): Omit<RunRow, "id"> & { id: string } {
  const jsBytes = Math.round(jitter(r, p.jsKb, 0.02) * KB);
  const imageBytes = Math.round(jitter(r, p.imageKb, 0.03) * KB);
  return {
    id: crypto.randomUUID(),
    page_id: pageId,
    device,
    trigger,
    deploy_id: deployId,
    status: "ok",
    error: null,
    perf_score: Math.max(0, Math.min(100, Math.round(jitter(r, p.score, 0.03)))),
    lcp_ms: Math.round(jitter(r, p.lcp, 0.08)),
    fcp_ms: Math.round(jitter(r, p.fcp, 0.08)),
    tbt_ms: Math.round(jitter(r, p.tbt, 0.15)),
    si_ms: Math.round(jitter(r, p.si, 0.08)),
    cls: Math.round(jitter(r, p.cls, 0.1) * 1000) / 1000,
    total_bytes: jsBytes + imageBytes + Math.round(p.otherKb * KB),
    js_bytes: jsBytes,
    image_bytes: imageBytes,
    request_count: Math.round(jitter(r, p.requests, 0.05)),
    failing_audits: [
      {
        id: "render-blocking-resources",
        title: "Eliminate render-blocking resources",
        savings_ms: 320,
      },
      { id: "unused-javascript", title: "Reduce unused JavaScript", savings_ms: 210 },
    ] satisfies Json,
    lighthouse_version: LIGHTHOUSE_VERSION,
    created_at: createdAt.toISOString(),
  };
}

export type SeededDemo = {
  projectId: string;
  pageIds: string[];
  homePageId: string;
  regressionId: string;
  runCount: number;
  resourceCount: number;
};

export async function seedDemoProject(
  db: SupabaseClient<Database>,
  userId: string,
  email: string,
): Promise<SeededDemo> {
  // 2. Reset: projects cascade to pages, runs, resources, deploys, regressions, alerts.
  {
    const { error } = await db.from("projects").delete().eq("owner_id", userId);
    if (error) throw error;
  }

  // 3. Project + pages
  const siteUrl = "https://example.com";
  const { data: project, error: projectErr } = await db
    .from("projects")
    .insert({
      owner_id: userId,
      name: "Demo Store",
      site_url: siteUrl,
      check_time: "03:00",
      timezone: "Asia/Kolkata",
      alert_email: email,
      github_repo: "acme/demo-store",
    })
    .select("id")
    .single();
  if (projectErr) throw projectErr;

  const { data: pages, error: pagesErr } = await db
    .from("pages")
    .insert([
      {
        project_id: project.id,
        url: `${siteUrl}/`,
        label: "Homepage",
        devices: ["mobile", "desktop"],
      },
      { project_id: project.id, url: `${siteUrl}/pricing`, label: "Pricing", devices: ["mobile"] },
      { project_id: project.id, url: `${siteUrl}/blog`, label: "Blog", devices: ["mobile"] },
    ])
    .select("id, url, label, devices");
  if (pagesErr) throw pagesErr;

  const home = pages.find((p) => p.label === "Homepage")!;

  // 4. Deploy that introduced the regression (v1.1 table, seeded for realism)
  const now = new Date();
  const deployedAt = new Date(now.getTime() - 26 * 3600 * 1000);
  const { data: deploy, error: deployErr } = await db
    .from("deploys")
    .insert({
      project_id: project.id,
      commit_sha: "a3f9c2e81b",
      commit_message: "Add Diwali banner",
      author: "demo",
      changed_files: ["app/page.tsx", "public/images/banner-diwali.png"],
      deployed_at: deployedAt.toISOString(),
    })
    .select("id")
    .single();
  if (deployErr) throw deployErr;

  // 5. Runs: one scheduled run per day per page+device at 03:00 IST (21:30 UTC).
  const profiles: Record<string, Profile> = {
    "Homepage:mobile": {
      score: 91,
      lcp: 1800,
      fcp: 1100,
      tbt: 120,
      si: 2100,
      cls: 0.03,
      jsKb: 310,
      imageKb: 420,
      otherKb: 220,
      requests: 42,
    },
    "Homepage:desktop": {
      score: 98,
      lcp: 900,
      fcp: 500,
      tbt: 30,
      si: 900,
      cls: 0.02,
      jsKb: 310,
      imageKb: 420,
      otherKb: 220,
      requests: 42,
    },
    "Pricing:mobile": {
      score: 86,
      lcp: 2300,
      fcp: 1300,
      tbt: 180,
      si: 2600,
      cls: 0.06,
      jsKb: 340,
      imageKb: 260,
      otherKb: 200,
      requests: 38,
    },
    "Blog:mobile": {
      score: 74,
      lcp: 3100,
      fcp: 1700,
      tbt: 260,
      si: 3400,
      cls: 0.12,
      jsKb: 420,
      imageKb: 900,
      otherKb: 240,
      requests: 61,
    },
  };
  const regressedHome: Profile = {
    ...profiles["Homepage:mobile"]!,
    score: 64,
    lcp: 4200,
    si: 3600,
    imageKb: 420 + 2400 - 140,
  };

  const runs: (Omit<RunRow, "id"> & { id: string })[] = [];
  const resources: RunResourceRow[] = [];
  const r = rng(42);

  function addRun(
    page: { id: string },
    device: Device,
    trigger: RunRow["trigger"],
    at: Date,
    p: Profile,
    regressed: boolean,
    deployId: string | null = null,
  ) {
    const run = makeRun(r, page.id, device, trigger, at, p, deployId);
    runs.push(run);
    // Only the homepage regresses; its other resources keep their baseline size.
    const resProfile = regressed ? profiles["Homepage:mobile"]! : p;
    for (const res of resourcesFor(siteUrl, resProfile, regressed)) {
      resources.push({ ...res, run_id: run.id });
    }
    return run;
  }

  for (let d = DAYS; d >= 1; d--) {
    const at = new Date(now);
    at.setUTCDate(at.getUTCDate() - d);
    at.setUTCHours(21, 30, 0, 0);
    for (const page of pages) {
      for (const device of page.devices) {
        const key = `${page.label}:${device}`;
        const regressed = page.id === home.id && device === "mobile" && at > deployedAt;
        addRun(page, device, "schedule", at, regressed ? regressedHome : profiles[key]!, regressed);
      }
    }
  }

  // Deploy-triggered run that detected the regression, plus 2 confirmation runs.
  const deployRunAt = new Date(deployedAt.getTime() + 2 * 60 * 1000);
  const detectRun = addRun(home, "mobile", "deploy", deployRunAt, regressedHome, true, deploy.id);
  addRun(
    home,
    "mobile",
    "confirm",
    new Date(deployRunAt.getTime() + 60_000),
    regressedHome,
    true,
    deploy.id,
  );
  addRun(
    home,
    "mobile",
    "confirm",
    new Date(deployRunAt.getTime() + 120_000),
    regressedHome,
    true,
    deploy.id,
  );

  for (let i = 0; i < runs.length; i += 500) {
    const { error } = await db.from("runs").insert(runs.slice(i, i + 500));
    if (error) throw error;
  }
  for (let i = 0; i < resources.length; i += 1000) {
    const { error } = await db.from("run_resources").insert(resources.slice(i, i + 1000));
    if (error) throw error;
  }

  // 6. One open regression with an AI explanation (PRD §1 example alert).
  const base = profiles["Homepage:mobile"]!;
  const { data: regression, error: regErr } = await db
    .from("regressions")
    .insert({
      page_id: home.id,
      device: "mobile",
      run_id: detectRun.id,
      deploy_id: deploy.id,
      baseline: {
        perf_score: base.score,
        lcp_ms: base.lcp,
        tbt_ms: base.tbt,
        cls: base.cls,
        total_bytes: (base.jsKb + base.imageKb + base.otherKb) * KB,
        js_bytes: base.jsKb * KB,
      },
      metrics: [
        { metric: "perf_score", before: 91, after: 64, delta: -27 },
        { metric: "lcp_ms", before: 1800, after: 4200, delta: 2400 },
        { metric: "total_bytes", before: 974 * KB, after: 3234 * KB, delta: 2260 * KB },
      ],
      severity: "high",
      ai_status: "ok",
      ai: {
        summary:
          "Homepage got slower after today's deploy because a new banner image is very large.",
        likely_cause:
          "banner-diwali.png is 2.4 MB (the old banner was 140 KB) and it is the LCP element, so the page's main content appears much later.",
        evidence: [
          "LCP went from 1.8 s to 4.2 s",
          "New resource: /images/banner-diwali.png (2.4 MB)",
          "Removed resource: /images/banner.webp (140 KB)",
          "Total page weight grew by 2.2 MB",
        ],
        fix: 'Convert the banner to WebP or AVIF (aim for under 200 KB), serve responsive sizes, and add fetchpriority="high" to the banner image.',
        code_hint:
          '<Image src="/images/banner-diwali.webp" alt="Diwali sale" width={1200} height={400} priority fetchPriority="high" />',
        suspect_commit: "a3f9c2e81b",
        confidence: "high",
      },
      status: "open",
      created_at: new Date(deployRunAt.getTime() + 150_000).toISOString(),
    })
    .select("id")
    .single();
  if (regErr) throw regErr;

  return {
    projectId: project.id,
    pageIds: pages.map((p) => p.id),
    homePageId: home.id,
    regressionId: regression.id,
    runCount: runs.length,
    resourceCount: resources.length,
  };
}
