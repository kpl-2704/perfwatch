import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { publicEnv, serviceRoleKey } from "@/lib/env";
import type { Database } from "./database.types";

/**
 * Service-role client: BYPASSES row-level security.
 * Use only in /api/internal/* and server utilities, and check ownership
 * yourself whenever a user is involved.
 */
export function createAdminClient() {
  return createSupabaseClient<Database>(publicEnv().NEXT_PUBLIC_SUPABASE_URL, serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
