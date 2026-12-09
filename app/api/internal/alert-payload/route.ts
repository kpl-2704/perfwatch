import { NextResponse } from "next/server";
import { z } from "zod";
import { formatEmail, formatSlack } from "@/lib/alerts/format";
import { loadAlertData } from "@/lib/data/alert-data";
import { withInternalAuth } from "@/lib/security/internal-route";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/internal/alert-payload  (n8n W2, after check-page returns `alert`)
 * Body: {regression_id, kind: 'regression'|'recovered'}
 * Returns {slack: Block Kit JSON, email: {subject, html, text}}. n8n posts the
 * Slack JSON to the project's webhook and sends the email through Resend.
 */
const bodySchema = z.object({
  regression_id: z.uuid(),
  kind: z.enum(["regression", "recovered"]),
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

  try {
    const data = await loadAlertData(createAdminClient(), body.data.regression_id, body.data.kind);
    if (!data) return NextResponse.json({ error: "Regression not found" }, { status: 404 });
    return NextResponse.json({ slack: formatSlack(data), email: formatEmail(data) });
  } catch (err) {
    console.error("alert-payload failed", err);
    return NextResponse.json({ error: "Could not build alert" }, { status: 500 });
  }
});
