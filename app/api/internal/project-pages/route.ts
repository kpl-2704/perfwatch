import { NextResponse } from "next/server";
import { z } from "zod";
import { projectPagePairs } from "@/lib/checks/check-page";
import { withInternalAuth } from "@/lib/security/internal-route";

/**
 * GET /api/internal/project-pages?project_id=  (n8n W2)
 * Active pages expanded per device: [{page_id, url, device}].
 */
export const GET = withInternalAuth(async (request) => {
  const id = z.uuid().safeParse(new URL(request.url).searchParams.get("project_id"));
  if (!id.success) {
    return NextResponse.json({ error: "project_id must be a UUID" }, { status: 400 });
  }
  try {
    return NextResponse.json(await projectPagePairs(id.data));
  } catch (err) {
    console.error("project-pages query failed", err);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
});
