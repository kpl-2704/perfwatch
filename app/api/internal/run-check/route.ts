import { after, NextResponse } from "next/server";
import { deliverAlert } from "@/lib/alerts/deliver";
import { checkPage, checkPageInputSchema } from "@/lib/checks/check-page";
import { withInternalAuth } from "@/lib/security/internal-route";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/internal/run-check  (built-in scheduler, one call per page + device)
 * Body: {page_id, device, trigger, deploy_id?}
 * Answers 202 at once, then runs the check and delivers any alert. n8n uses
 * check-page, which waits for the result and leaves delivery to n8n.
 */
export const maxDuration = 300;

export const POST = withInternalAuth(async (_request, rawBody) => {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const input = checkPageInputSchema.safeParse(json);
  if (!input.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  after(async () => {
    try {
      const result = await checkPage(input.data);
      if (result.status === "done" && result.alert && result.regression_id) {
        await deliverAlert(createAdminClient(), result.regression_id, result.alert.kind);
      }
    } catch (err) {
      console.error("run-check failed", err);
    }
  });
  return NextResponse.json({ accepted: true }, { status: 202 });
});
