import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

/**
 * PATCH /api/regressions/[id]  (PRD §7.6)
 * Body: {status?: 'fixed'|'ignored', ai_feedback?: 'up'|'down'|null}
 * Ownership is enforced by RLS; column grants only let users change status,
 * ai_feedback and resolved_at. Only open regressions can be marked fixed or
 * ignored; feedback can be given at any time.
 */
const bodySchema = z
  .object({
    status: z.enum(["fixed", "ignored"]).optional(),
    ai_feedback: z.enum(["up", "down"]).nullable().optional(),
  })
  .refine((b) => b.status !== undefined || b.ai_feedback !== undefined, "Nothing to update");

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/regressions/[id]">) {
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) {
    return NextResponse.json(
      { error: body.error.issues[0]?.message ?? "Invalid body" },
      { status: 400 },
    );
  }

  const { data: current, error: readErr } = await supabase
    .from("regressions")
    .select("id, status")
    .eq("id", id)
    .maybeSingle();
  if (readErr) {
    return NextResponse.json({ error: "Could not load regression" }, { status: 500 });
  }
  if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (body.data.status && current.status !== "open") {
    return NextResponse.json({ error: "Only open regressions can be closed" }, { status: 409 });
  }

  const patch: {
    status?: "fixed" | "ignored";
    resolved_at?: string;
    ai_feedback?: "up" | "down" | null;
  } = {};
  if (body.data.status) {
    patch.status = body.data.status;
    patch.resolved_at = new Date().toISOString();
  }
  if (body.data.ai_feedback !== undefined) patch.ai_feedback = body.data.ai_feedback;

  const { data: updated, error } = await supabase
    .from("regressions")
    .update(patch)
    .eq("id", id)
    .select("id, status, ai_feedback, resolved_at")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: "Could not update regression" }, { status: 500 });
  }
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(updated);
}
