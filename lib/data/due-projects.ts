import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isDue } from "@/lib/schedule/due";
import type { Database } from "@/lib/supabase/database.types";

/** Ids of projects whose check_time, in their own time zone, is in the current window. */
export async function dueProjectIds(
  db: SupabaseClient<Database>,
  windowMinutes: number,
  now: Date = new Date(),
): Promise<string[]> {
  const { data, error } = await db.from("projects").select("id, check_time, timezone");
  if (error) throw new Error(`due-projects query failed: ${error.message}`);
  return data.filter((p) => isDue(p.check_time, p.timezone, now, windowMinutes)).map((p) => p.id);
}
