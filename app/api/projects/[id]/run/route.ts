import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { checkPage, projectPagePairs } from "@/lib/checks/check-page";
import { internalApiSecret, n8nRunNowWebhookUrl } from "@/lib/env";
import { dispatchChecks } from "@/lib/schedule/dispatch";
import { signedHeaders } from "@/lib/security/internal-auth";
import { SlidingWindowLimiter } from "@/lib/security/rate-limit";
import { createClient } from "@/lib/supabase/server";

/**
 * POST /api/projects/[id]/run  ("Run now", PRD §7.6)
 * Session + ownership (RLS), 10 per hour per user, then asks n8n to run W2
 * with a signed {project_id}. With no N8N_RUN_NOW_WEBHOOK_URL, the app does it
 * itself after responding: one request per check in production (built-in
 * scheduler), in-process in development (PRD Phase 3).
 */

// Without n8n, checks are started (or, in dev, run) after the response.
export const maxDuration = 300;

const limiter = new SlidingWindowLimiter(10, 60 * 60 * 1000);

export async function POST(_req: NextRequest, ctx: RouteContext<"/api/projects/[id]/run">) {
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: project } = await supabase.from("projects").select("id").eq("id", id).maybeSingle();
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const limited = limiter.take(auth.user.id);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "You can run checks 10 times per hour. Try again later." },
      { status: 429, headers: { "retry-after": String(limited.retryAfterSec) } },
    );
  }

  const startedAt = new Date().toISOString();
  const webhook = n8nRunNowWebhookUrl();

  if (webhook) {
    let secret: string;
    try {
      secret = internalApiSecret();
    } catch {
      console.error("INTERNAL_API_SECRET is missing or too short");
      return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
    }
    const body = JSON.stringify({ project_id: project.id });
    try {
      const res = await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json", ...signedHeaders(secret, body) },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        // Don't log the webhook URL (PRD §14 rule 5).
        console.error(`n8n run-now webhook returned HTTP ${res.status}`);
        return NextResponse.json(
          { error: "Couldn't start the check. Try again." },
          { status: 502 },
        );
      }
    } catch {
      console.error("n8n run-now webhook unreachable");
      return NextResponse.json({ error: "Couldn't start the check. Try again." }, { status: 502 });
    }
    return NextResponse.json({ mode: "n8n", started_at: startedAt }, { status: 202 });
  }

  const pairs = await projectPagePairs(project.id);

  if (process.env.NODE_ENV === "production") {
    try {
      internalApiSecret();
    } catch {
      console.error("INTERNAL_API_SECRET is missing or too short");
      return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
    }
    after(() =>
      dispatchChecks(
        pairs.map((p) => ({ page_id: p.page_id, device: p.device, trigger: "manual" })),
      ),
    );
    return NextResponse.json(
      { mode: "direct", checks: pairs.length, started_at: startedAt },
      { status: 202 },
    );
  }

  // Development: run the checks here, after the response is sent.
  after(async () => {
    for (const p of pairs) {
      try {
        await checkPage({ page_id: p.page_id, device: p.device, trigger: "manual" });
      } catch (err) {
        console.error("Dev run-now check failed", err);
      }
    }
  });
  return NextResponse.json(
    { mode: "direct", checks: pairs.length, started_at: startedAt },
    { status: 202 },
  );
}
