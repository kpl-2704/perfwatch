import { after, NextResponse } from "next/server";
import { projectPagePairs, type CheckPageInput } from "@/lib/checks/check-page";
import { dueProjectIds } from "@/lib/data/due-projects";
import { dispatchChecks } from "@/lib/schedule/dispatch";
import { withInternalAuth } from "@/lib/security/internal-route";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/internal/scheduler-tick  (Supabase pg_cron, every 15 minutes)
 * Built-in alternative to n8n W1: starts a check for every page of every
 * project due in this window. See supabase/optional/scheduler.sql. Use either
 * this or n8n W1, not both, or every page is checked twice.
 */
export const maxDuration = 300;

const WINDOW_MINUTES = 15;

export const POST = withInternalAuth(async () => {
  try {
    const projects = await dueProjectIds(createAdminClient(), WINDOW_MINUTES);
    const checks: CheckPageInput[] = [];
    for (const id of projects) {
      for (const p of await projectPagePairs(id)) {
        checks.push({ page_id: p.page_id, device: p.device, trigger: "schedule" });
      }
    }
    if (checks.length > 0) after(() => dispatchChecks(checks));
    return NextResponse.json({ projects: projects.length, checks: checks.length });
  } catch (err) {
    console.error("scheduler-tick failed", err);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
});
