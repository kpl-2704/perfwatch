"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsFrom, type ActionResult } from "@/lib/action-result";
import { suggestPages, type SuggestResult } from "@/lib/pages/suggest";
import {
  alertSettingsSchema,
  createProjectSchema,
  pagesFormSchema,
  projectSettingsSchema,
  resolvePageUrl,
} from "@/lib/schemas/project";
import { UrlGuardError, parsePublicUrl } from "@/lib/security/url-guard";
import { createClient } from "@/lib/supabase/server";

/**
 * Project mutations. Every action re-authenticates and relies on RLS for
 * ownership: rows the user doesn't own are invisible, so updates/deletes on
 * them affect 0 rows and we report "not found".
 */

async function authed() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { supabase, user: data.user };
}

const idSchema = z.uuid();
const NOT_FOUND: ActionResult = { ok: false, error: "Project not found." };
const SAVE_FAILED = "Couldn't save. Try again.";

function guardSiteUrl(origin: string): string | null {
  try {
    parsePublicUrl(origin);
    return null;
  } catch (err) {
    return err instanceof UrlGuardError
      ? "That address is private or reserved. Use your public site URL."
      : "Enter a valid site URL.";
  }
}

// ------------------------------------------------------------------ create

export async function createProject(input: unknown): Promise<ActionResult> {
  const parsed = createProjectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const { project, pages, devices } = parsed.data;

  const guardError = guardSiteUrl(project.site_url);
  if (guardError) return { ok: false, fieldErrors: { site_url: guardError } };

  const { supabase, user } = await authed();
  const { data: created, error } = await supabase
    .from("projects")
    .insert({ ...project, owner_id: user.id })
    .select("id")
    .single();
  if (error || !created) return { ok: false, error: SAVE_FAILED };

  const { error: pagesError } = await supabase
    .from("pages")
    .insert(pages.map((url) => ({ project_id: created.id, url, devices })));
  if (pagesError) {
    // No multi-statement transactions over PostgREST; undo the project instead.
    await supabase.from("projects").delete().eq("id", created.id);
    return { ok: false, error: SAVE_FAILED };
  }

  redirect(`/projects/${created.id}`);
}

// ------------------------------------------------------------------ settings: project

export async function updateProject(projectId: string, input: unknown): Promise<ActionResult> {
  if (!idSchema.safeParse(projectId).success) return NOT_FOUND;
  const parsed = projectSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const values = parsed.data;

  const guardError = guardSiteUrl(values.site_url);
  if (guardError) return { ok: false, fieldErrors: { site_url: guardError } };

  const { supabase } = await authed();
  const { data: current } = await supabase
    .from("projects")
    .select("site_url, pages(url)")
    .eq("id", projectId)
    .maybeSingle();
  if (!current) return NOT_FOUND;

  if (current.site_url !== values.site_url) {
    const offSite = current.pages.filter((p) => !resolvePageUrl(p.url, values.site_url));
    if (offSite.length > 0) {
      return {
        ok: false,
        fieldErrors: {
          site_url: `${offSite.length} page(s) are on ${current.site_url}. Update or remove them first.`,
        },
      };
    }
  }

  const { data: updated, error } = await supabase
    .from("projects")
    .update(values)
    .eq("id", projectId)
    .select("id");
  if (error) return { ok: false, error: SAVE_FAILED };
  if (!updated?.length) return NOT_FOUND;
  return { ok: true };
}

// ------------------------------------------------------------------ settings: alerts

export async function updateAlerts(projectId: string, input: unknown): Promise<ActionResult> {
  if (!idSchema.safeParse(projectId).success) return NOT_FOUND;
  const parsed = alertSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const { slack_action, slack_webhook_url, alert_email } = parsed.data;

  const patch: { alert_email: string | null; slack_webhook_url?: string | null } = { alert_email };
  if (slack_action === "replace") patch.slack_webhook_url = slack_webhook_url;
  if (slack_action === "remove") patch.slack_webhook_url = null;

  const { supabase } = await authed();
  const { data: updated, error } = await supabase
    .from("projects")
    .update(patch)
    .eq("id", projectId)
    .select("id");
  if (error) return { ok: false, error: SAVE_FAILED };
  if (!updated?.length) return NOT_FOUND;
  return { ok: true };
}

// ------------------------------------------------------------------ settings: pages

export async function savePages(projectId: string, input: unknown): Promise<ActionResult> {
  if (!idSchema.safeParse(projectId).success) return NOT_FOUND;
  const { supabase } = await authed();

  const { data: project } = await supabase
    .from("projects")
    .select("site_url, pages(id)")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NOT_FOUND;

  const parsed = pagesFormSchema(project.site_url).safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error.issues) };
  const { pages } = parsed.data;
  if (pages.length === 0) {
    return { ok: false, error: "Keep at least one page. Delete the project to stop monitoring." };
  }

  const existing = new Set(project.pages.map((p) => p.id));
  const keep = new Set(pages.flatMap((p) => (p.id && existing.has(p.id) ? [p.id] : [])));
  const removed = [...existing].filter((id) => !keep.has(id));

  // Delete first so a URL can move from a removed row to a new one without
  // hitting the (project_id, url) unique constraint.
  if (removed.length > 0) {
    const { error } = await supabase.from("pages").delete().in("id", removed);
    if (error) return { ok: false, error: SAVE_FAILED };
  }

  for (const p of pages.filter((p) => p.id && keep.has(p.id))) {
    const { error } = await supabase
      .from("pages")
      .update({ url: p.url, label: p.label, devices: p.devices, active: p.active })
      .eq("id", p.id!)
      .eq("project_id", projectId);
    if (error) {
      return error.code === "23505"
        ? { ok: false, error: `${p.url} is listed twice.` }
        : { ok: false, error: SAVE_FAILED };
    }
  }

  const added = pages.filter((p) => !p.id || !keep.has(p.id));
  if (added.length > 0) {
    const { error } = await supabase.from("pages").insert(
      added.map((p) => ({
        project_id: projectId,
        url: p.url,
        label: p.label,
        devices: p.devices,
        active: p.active,
      })),
    );
    if (error) {
      return error.code === "23505"
        ? { ok: false, error: "One of the new pages is already in this project." }
        : { ok: false, error: SAVE_FAILED };
    }
  }

  return { ok: true };
}

// ------------------------------------------------------------------ delete

export async function deleteProject(projectId: string, confirmName: string): Promise<ActionResult> {
  if (!idSchema.safeParse(projectId).success) return NOT_FOUND;
  const { supabase } = await authed();

  const { data: project } = await supabase
    .from("projects")
    .select("name")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return NOT_FOUND;
  if (confirmName.trim() !== project.name) {
    return { ok: false, fieldErrors: { confirm: "The name doesn't match." } };
  }

  const { data: deleted, error } = await supabase
    .from("projects")
    .delete()
    .eq("id", projectId)
    .select("id");
  if (error) return { ok: false, error: "Couldn't delete the project. Try again." };
  if (!deleted?.length) return NOT_FOUND;

  redirect("/projects");
}

// ------------------------------------------------------------------ suggest (new-project form)

/**
 * "Suggest pages" before the project exists. Same logic as
 * GET /api/projects/[id]/suggest-pages, keyed by URL instead of project.
 */
export async function suggestPagesForSite(siteUrl: string): Promise<SuggestResult> {
  await authed();
  const parsed = z.string().max(2048).safeParse(siteUrl);
  if (!parsed.success) return { ok: false, error: "Enter a valid site URL first." };
  return suggestPages(parsed.data.includes("://") ? parsed.data : `https://${parsed.data}`);
}
