import { NextResponse } from "next/server";
import { checkPage, checkPageInputSchema } from "@/lib/checks/check-page";
import { withInternalAuth } from "@/lib/security/internal-route";

/**
 * POST /api/internal/check-page  (n8n W2, one call per page + device)
 * Body: {page_id, device, trigger, deploy_id?}
 * Runs PageSpeed, saves the run, detects, confirms and groups regressions.
 *
 * With confirmation runs this can take 1–2 minutes; n8n's HTTP
 * timeout should be 180 s.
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
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid body", issues: input.error.issues.map((i) => i.message) },
      { status: 400 },
    );
  }

  try {
    const result = await checkPage(input.data);
    if (result.status === "not_found") {
      return NextResponse.json({ error: "Page not found" }, { status: 404 });
    }
    if (result.status === "inactive") {
      return NextResponse.json(
        { error: "Page is paused or not monitored on this device" },
        { status: 409 },
      );
    }
    // {run_id, outcome, regression_id?, alert?: {kind, channels}, note?}
    const { status: _status, ...body } = result;
    return NextResponse.json(body);
  } catch (err) {
    console.error("check-page failed", err);
    return NextResponse.json({ error: "Check failed" }, { status: 500 });
  }
});
