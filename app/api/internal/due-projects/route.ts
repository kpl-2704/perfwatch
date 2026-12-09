import { NextResponse } from "next/server";
import { z } from "zod";
import { isDue } from "@/lib/schedule/due";
import { withInternalAuth } from "@/lib/security/internal-route";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/internal/due-projects?window=15  (n8n W1, every 15 min)
 * Projects whose check_time, in their own time zone, falls in the current window.
 */
export const GET = withInternalAuth(async (request) => {
  const params = new URL(request.url).searchParams;
  const window = z.coerce
    .number()
    .int()
    .min(1)
    .max(60)
    .safeParse(params.get("window") ?? 15);
  if (!window.success) {
    return NextResponse.json({ error: "window must be 1–60 minutes" }, { status: 400 });
  }

  const { data, error } = await createAdminClient()
    .from("projects")
    .select("id, check_time, timezone");
  if (error) {
    console.error("due-projects query failed", error.message);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const now = new Date();
  const due = data
    .filter((p) => isDue(p.check_time, p.timezone, now, window.data))
    .map((p) => ({ project_id: p.id }));
  return NextResponse.json(due);
});
