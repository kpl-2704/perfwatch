import { NextResponse } from "next/server";
import { z } from "zod";
import { withInternalAuth } from "@/lib/security/internal-route";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/internal/alert-log  (n8n W2, once per channel after delivery)
 * Body: {regression_id, kind, channel, ok}. Inserts an `alerts` row.
 */
const bodySchema = z.object({
  regression_id: z.uuid(),
  kind: z.enum(["regression", "recovered"]),
  channel: z.enum(["slack", "email", "telegram", "github"]),
  ok: z.boolean(),
});

export const POST = withInternalAuth(async (_request, rawBody) => {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const { error } = await createAdminClient().from("alerts").insert(body.data);
  if (error) {
    // 23503: unknown regression_id (foreign key).
    if (error.code === "23503") {
      return NextResponse.json({ error: "Regression not found" }, { status: 404 });
    }
    console.error("alert-log failed", error.message);
    return NextResponse.json({ error: "Could not log alert" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
});
