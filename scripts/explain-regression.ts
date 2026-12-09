/**
 * pnpm explain:regression -- --id <regression_id>
 *
 * (Re)generates the AI explanation for one regression with the real Gemini
 * API (GEMINI_API_KEY / GEMINI_MODEL from .env.local), through the same code
 * path check-page uses (input building, daily cap, validation, storage).
 * Prints the result; never prints the key.
 */
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { explainAndStore } from "../lib/ai/explain-regression";
import type { Database } from "../lib/supabase/database.types";

config({ path: ".env.local", quiet: true });

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const id = arg("id");
  if (!url || !key) throw new Error("Missing Supabase env in .env.local");
  if (!id) throw new Error("Pass --id <regression_id>");

  const db = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const started = Date.now();
  const outcome = await explainAndStore(db, id);
  const { data } = await db.from("regressions").select("ai_status, ai").eq("id", id).single();
  console.log(JSON.stringify({ outcome, ms: Date.now() - started, ...data }, null, 2));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
