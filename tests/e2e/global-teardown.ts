import { existsSync, readFileSync, rmSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { AUTH_STATE, SEED_STATE } from "./paths";

/** Deletes the throwaway e2e user (its projects, runs etc. cascade). */
export default async function globalTeardown() {
  config({ path: ".env.local", quiet: true });
  if (!existsSync(SEED_STATE)) return;
  const seed = JSON.parse(readFileSync(SEED_STATE, "utf8")) as { userId?: string };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (seed.userId && url && service) {
    const admin = createClient(url, service, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await admin.auth.admin.deleteUser(seed.userId);
  }
  rmSync(SEED_STATE, { force: true });
  rmSync(AUTH_STATE, { force: true });
}
