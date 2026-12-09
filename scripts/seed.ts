/**
 * pnpm db:seed [-- --email you@example.com]
 *
 * Creates (or resets) a demo user with one project, 3 pages, 30 days of runs
 * and one open regression with an AI explanation, so the dashboard can be built
 * without calling PageSpeed or Gemini. Idempotent: re-running wipes the demo
 * user's projects and recreates them. Touches no other user's data.
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local.
 */
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import type { Database } from "../lib/supabase/database.types";
import { seedDemoProject } from "./seed-data";

config({ path: ".env.local", quiet: true });

const DEFAULT_EMAIL = "demo@perfwatch.test";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. Copy .env.example to .env.local and fill it in.`);
    process.exit(1);
  }
  return v;
}

async function main() {
  const url = required("NEXT_PUBLIC_SUPABASE_URL");
  const key = required("SUPABASE_SERVICE_ROLE_KEY");
  const email = arg("email") ?? DEFAULT_EMAIL;

  const db = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Demo user (no password: sign in with magic link or GitHub).
  let userId: string | undefined;
  for (let page = 1; !userId; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    userId = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())?.id;
    if (data.users.length < 200) break;
  }
  if (!userId) {
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (error) throw error;
    userId = data.user.id;
    console.log(`Created user ${email}`);
  } else {
    console.log(`Reusing user ${email}`);
  }

  const seeded = await seedDemoProject(db, userId, email);
  console.log(
    `Seeded project "Demo Store" (${seeded.projectId}): ${seeded.pageIds.length} pages, ` +
      `${seeded.runCount} runs, ${seeded.resourceCount} resources, regression ${seeded.regressionId}.`,
  );
  console.log(`Sign in at /login with a magic link to ${email}.`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
