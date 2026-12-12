/**
 * pnpm lighthouse:budget [-- --base http://localhost:3000] [--public-only]
 *
 * Lighthouse budget check (PRD §10, Phase 7). Runs Lighthouse against a
 * running production server, takes the median of N runs per page and form
 * factor, and exits 1 if any category is under its budget in
 * lighthouse-budgets.json.
 *
 * Pages marked auth: true are measured as a throwaway signed-in user with the
 * demo project (the Playwright e2e setup; needs Supabase env). They are
 * skipped with --public-only or when that env is missing.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { config } from "dotenv";
import globalSetup from "../tests/e2e/global-setup";
import globalTeardown from "../tests/e2e/global-teardown";
import { AUTH_STATE, readSeed } from "../tests/e2e/paths";

config({ path: ".env.local", quiet: true });

type Category = "performance" | "accessibility" | "best-practices" | "seo";
type Budgets = Partial<Record<Category, number>>;
type PageBudget = {
  path: string;
  auth: boolean;
  budgets: { mobile?: Budgets; desktop?: Budgets };
};

const spec = JSON.parse(readFileSync("lighthouse-budgets.json", "utf8")) as {
  runs: number;
  pages: PageBudget[];
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const base = (arg("base") ?? "http://localhost:3000").replace(/\/$/, "");
const publicOnly = process.argv.includes("--public-only");

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

function measure(url: string, form: "mobile" | "desktop", categories: string[], cookie?: string) {
  const out = execFileSync(
    process.execPath,
    [
      "scripts/lighthouse-run.mjs",
      JSON.stringify({ url, form, categories, runs: spec.runs, cookie }),
    ],
    { encoding: "utf8", maxBuffer: 10 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
  );
  return JSON.parse(out) as Record<string, number[]>;
}

async function main() {
  const needsAuth = !publicOnly && spec.pages.some((p) => p.auth);
  const canAuth = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
  if (needsAuth && !canAuth) console.log("No Supabase env: measuring public pages only.");
  const withAuth = needsAuth && canAuth;

  let cookie: string | undefined;
  let projectId = "";
  if (withAuth) {
    await globalSetup();
    const seed = readSeed();
    if (!seed.configured) throw new Error("e2e setup did not create a user");
    projectId = seed.projectId;
    const state = JSON.parse(readFileSync(AUTH_STATE, "utf8")) as {
      cookies: { name: string; value: string }[];
    };
    cookie = state.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  }

  const failures: string[] = [];
  try {
    // Warm the server so the first measured run isn't a cold start.
    await fetch(`${base}/`).catch(() => undefined);

    for (const page of spec.pages) {
      if (page.auth && !withAuth) {
        console.log(`skip  ${page.path} (needs sign-in)`);
        continue;
      }
      const url = base + page.path.replace("{projectId}", projectId);
      if (page.auth) await fetch(url, { headers: { cookie: cookie ?? "" } }).catch(() => undefined);
      for (const form of ["mobile", "desktop"] as const) {
        const budgets = page.budgets[form];
        if (!budgets) continue;
        const scores = measure(url, form, Object.keys(budgets), page.auth ? cookie : undefined);
        let ok = true;
        const line = Object.entries(budgets).map(([cat, min]) => {
          const got = median(scores[cat] ?? [0]);
          if (got < min) {
            ok = false;
            failures.push(
              `${page.path} [${form}] ${cat}: ${Math.round(got * 100)} < ${Math.round(min * 100)}`,
            );
          }
          return `${cat} ${Math.round(got * 100)}${got < min ? ` (budget ${Math.round(min * 100)})` : ""}`;
        });
        console.log(`${ok ? "ok  " : "FAIL"}  ${page.path} [${form}] ${line.join(", ")}`);
      }
    }
  } finally {
    if (withAuth) await globalTeardown();
  }

  if (failures.length) {
    console.error(`\nLighthouse budget failed:\n- ${failures.join("\n- ")}`);
    process.exit(1);
  }
  console.log("\nAll Lighthouse budgets met.");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
