/**
 * pnpm simulate:regression -- --page <page_id> [--device mobile|desktop] [--recover] [--no-ai]
 *
 * Runs the real detection pipeline (checkPage) on one page with PageSpeed
 * replaced by fixtures: the PRD's 2.4 MB banner regression, or with --recover
 * normal results until the regression auto-resolves. Writes real runs and a
 * real regression to the database in .env.local, so the dashboard shows it.
 * Never calls PageSpeed. A new regression is explained by Gemini (real call,
 * if GEMINI_API_KEY is set) unless --no-ai. Intended for demo/dev data only.
 */
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { checkPage } from "../lib/checks/check-page";
import type { Database, Device } from "../lib/supabase/database.types";
import { NORMAL, REGRESSED, fakePageSpeed } from "../tests/fixtures/pagespeed/factory";

config({ path: ".env.local", quiet: true });

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const pageId = arg("page");
  const device = (arg("device") ?? "mobile") as Device;
  const recover = process.argv.includes("--recover");
  // --no-ai: skip Gemini (ai_status stays 'pending'). Used by the e2e setup.
  const noAi = process.argv.includes("--no-ai");
  console.error(`simulate-regression: AI ${noAi ? "skipped (--no-ai)" : "enabled"}`);
  if (!url || !key) throw new Error("Missing Supabase env in .env.local");
  if (!pageId) throw new Error("Pass --page <page_id>");

  const db = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Match the page's current Lighthouse version, or detection would treat the
  // fixture as a Lighthouse upgrade and reset the baseline instead.
  const { data: latest } = await db
    .from("runs")
    .select("lighthouse_version")
    .eq("page_id", pageId)
    .eq("device", device)
    .eq("status", "ok")
    .in("trigger", ["schedule", "deploy"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const version = latest?.lighthouse_version ?? "13.6.0";

  const input = { page_id: pageId, device, trigger: "manual" as const };
  const attempts = recover ? 3 : 1;
  for (let i = 0; i < attempts; i++) {
    const metrics = recover ? { ...NORMAL, version } : { ...REGRESSED, version };
    const result = await checkPage(input, {
      db,
      pageSpeed: fakePageSpeed(metrics),
      ...(noAi ? { explain: false as const } : {}),
    });
    console.log(JSON.stringify(result));
    if (result.status !== "done") process.exit(1);
    if (recover && result.outcome === "recovered") break;
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
