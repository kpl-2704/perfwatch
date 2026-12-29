import { NextResponse } from "next/server";
import { z } from "zod";
import { dueProjectIds } from "@/lib/data/due-projects";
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
  try {
    const ids = await dueProjectIds(createAdminClient(), window.data);
    return NextResponse.json(ids.map((project_id) => ({ project_id })));
  } catch (err) {
    console.error("due-projects failed", err);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
});
