/**
 * Creates a throwaway e2e user with a random password, seeds the demo project
 * for it, signs in through @supabase/ssr and saves the auth cookies as a
 * Playwright storage state. global-teardown deletes the user (cascading its
 * data). Needs .env.local; signed-in specs are skipped without it.
 */
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import type { Database } from "../../lib/supabase/database.types";
import { seedDemoProject } from "../../scripts/seed-data";
import { AUTH_STATE, SEED_STATE } from "./paths";

export default async function globalSetup() {
  config({ path: ".env.local", quiet: true });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  mkdirSync(dirname(AUTH_STATE), { recursive: true });
  if (!url || !anon || !service) {
    writeFileSync(SEED_STATE, JSON.stringify({ configured: false }));
    writeFileSync(AUTH_STATE, JSON.stringify({ cookies: [], origins: [] }));
    return;
  }

  const admin = createClient<Database>(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `e2e-${randomUUID().slice(0, 8)}@perfwatch.test`;
  const password = randomBytes(24).toString("base64url");
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;

  try {
    const seeded = await seedDemoProject(admin, userId, email);

    // Run the real detection pipeline (PageSpeed replaced by fixtures) on the
    // Pricing page, so the UI is tested against a *detected* regression too.
    // Runs as a child process: check-page is server-only code.
    const { data: pricing } = await admin
      .from("pages")
      .select("id")
      .eq("project_id", seeded.projectId)
      .like("url", "%/pricing")
      .single();
    const out = execFileSync(
      "pnpm",
      [
        "--silent",
        "simulate:regression",
        "--",
        "--page",
        pricing!.id,
        "--device",
        "mobile",
        "--no-ai", // tests never call Gemini (PRD §14 rule 4)
      ],
      { encoding: "utf8", shell: process.platform === "win32" },
    );
    const sim = JSON.parse(out.trim().split(/\r?\n/).at(-1)!) as {
      outcome: string;
      regression_id?: string;
    };
    if (sim.outcome !== "regression" || !sim.regression_id) {
      throw new Error(`Simulated regression was not detected: ${out}`);
    }
    // A third open regression whose AI failed, for the "unavailable" state and
    // for the Mark fixed test (which changes state, so it gets its own row).
    const { data: blog } = await admin
      .from("pages")
      .select("id")
      .eq("project_id", seeded.projectId)
      .like("url", "%/blog")
      .single();
    const { data: blogReg, error: blogErr } = await admin
      .from("regressions")
      .insert({
        page_id: blog!.id,
        device: "mobile",
        baseline: { perf_score: 74, lcp_ms: 3100, tbt_ms: 260, cls: 0.12 },
        metrics: [{ metric: "tbt_ms", before: 260, after: 900, delta: 640 }],
        severity: "low",
        status: "open",
        ai_status: "failed",
      })
      .select("id")
      .single();
    if (blogErr) throw blogErr;

    const detected = {
      pricingPageId: pricing!.id,
      detectedRegressionId: sim.regression_id,
      blogRegressionId: blogReg.id,
    };

    // Sign in the same way the app does, capturing the cookies it would set.
    const jar = new Map<string, { value: string; maxAge?: number }>();
    const ssr = createServerClient<Database>(url, anon, {
      cookies: {
        getAll: () => [...jar].map(([name, c]) => ({ name, value: c.value })),
        setAll: (cookies) => {
          for (const { name, value, options } of cookies) {
            if (value) jar.set(name, { value, maxAge: options.maxAge });
            else jar.delete(name);
          }
        },
      },
    });
    const { error: signInError } = await ssr.auth.signInWithPassword({ email, password });
    if (signInError) throw signInError;

    const now = Math.floor(Date.now() / 1000);
    writeFileSync(
      AUTH_STATE,
      JSON.stringify({
        cookies: [...jar].map(([name, c]) => ({
          name,
          value: c.value,
          domain: "localhost",
          path: "/",
          expires: now + (c.maxAge ?? 3600),
          httpOnly: false,
          secure: false,
          sameSite: "Lax",
        })),
        origins: [],
      }),
    );
    writeFileSync(
      SEED_STATE,
      JSON.stringify({ configured: true, userId, email, ...seeded, ...detected }),
    );
  } catch (err) {
    await admin.auth.admin.deleteUser(userId);
    throw err;
  }
}
