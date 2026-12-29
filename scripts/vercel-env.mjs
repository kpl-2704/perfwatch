/**
 * node scripts/vercel-env.mjs <app-url>
 *
 * Copies the app's variables from .env.local to the linked Vercel project's
 * Production environment. Values go to the Vercel CLI over stdin and are never
 * printed. APP_URL is set to <app-url>, not the localhost value. Safe to re-run.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

// name -> [required, readable in the Vercel dashboard (not a secret)]
const VARS = {
  NEXT_PUBLIC_SUPABASE_URL: [true, true],
  NEXT_PUBLIC_SUPABASE_ANON_KEY: [true, true],
  SUPABASE_SERVICE_ROLE_KEY: [true, false],
  INTERNAL_API_SECRET: [true, false],
  PAGESPEED_API_KEY: [true, false],
  GEMINI_API_KEY: [false, false],
  GEMINI_MODEL: [false, true],
  N8N_RUN_NOW_WEBHOOK_URL: [false, false],
  RESEND_API_KEY: [false, false],
  ALERT_EMAIL_FROM: [false, true],
  APP_URL: [true, true],
};

const appUrl = process.argv[2]?.replace(/\/+$/, "");
if (!appUrl?.startsWith("https://")) {
  console.error("Usage: node scripts/vercel-env.mjs https://your-app.vercel.app");
  process.exit(1);
}

const env = { ...parse(readFileSync(".env.local")), APP_URL: appUrl };
const missing = Object.keys(VARS).filter((name) => VARS[name][0] && !env[name]);
if (missing.length) {
  console.error(`Missing in .env.local: ${missing.join(", ")}`);
  process.exit(1);
}

let failed = false;
for (const [name, [, readable]] of Object.entries(VARS)) {
  if (!env[name]) {
    console.log(`skip  ${name} (empty)`);
    continue;
  }
  const flag = readable ? "--no-sensitive" : "--sensitive";
  // Only fixed names and flags reach the shell (needed for npx on Windows).
  const result = spawnSync(
    `npx -y vercel@latest env add ${name} --environment production ${flag} --force --yes`,
    { input: env[name], shell: true, encoding: "utf8" },
  );
  const ok = result.status === 0;
  if (!ok) failed = true;
  console.log(`${ok ? "ok   " : "FAIL "} ${name}`);
}
if (failed)
  console.error("\nSome variables were not saved. Check `npx vercel whoami`, then re-run.");
process.exit(failed ? 1 : 0);
