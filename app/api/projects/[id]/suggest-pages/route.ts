import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { suggestPages } from "@/lib/pages/suggest";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /api/projects/[id]/suggest-pages (PRD §7.6)
 * Fetches the project's homepage through the URL guard and returns up to 10
 * same-origin internal links. Session + ownership are enforced by RLS: a
 * project the user doesn't own simply isn't found.
 */
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/suggest-pages">,
) {
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select("site_url")
    .eq("id", id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const result = await suggestPages(project.site_url);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 422 });
  }
  return NextResponse.json({ pages: result.pages });
}
