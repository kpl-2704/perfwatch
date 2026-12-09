/**
 * Row-level security tests (PRD §10, §11): user A's rows are invisible and
 * immutable to user B, and column grants hold.
 *
 * Runs against the Supabase project in .env.local (`pnpm test:rls`). Creates
 * two throwaway users with random passwords and deletes them (and, by
 * cascade, everything they own) afterwards.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/database.types";

config({ path: ".env.local", quiet: true });

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const configured = Boolean(URL_ && ANON && SERVICE);

type Client = SupabaseClient<Database>;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };

let admin: Client;
let anon: Client;
let a: Client;
let b: Client;
const users: string[] = [];
const ids = {} as {
  userA: string;
  userB: string;
  project: string;
  page: string;
  run: string;
  regression: string;
  deploy: string;
  alert: string;
};

async function signedInUser(label: string): Promise<{ id: string; client: Client }> {
  const email = `rls-${label}-${randomUUID().slice(0, 8)}@perfwatch.test`;
  const password = randomBytes(24).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  users.push(data.user.id);
  const client = createClient<Database>(URL_!, ANON!, opts);
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;
  return { id: data.user.id, client };
}

describe.skipIf(!configured)("row-level security", () => {
  beforeAll(async () => {
    admin = createClient<Database>(URL_!, SERVICE!, opts);
    anon = createClient<Database>(URL_!, ANON!, opts);
    const ua = await signedInUser("a");
    const ub = await signedInUser("b");
    a = ua.client;
    b = ub.client;
    ids.userA = ua.id;
    ids.userB = ub.id;

    // A creates a project + page through their own session (exercises insert policies).
    const { data: project, error: pErr } = await a
      .from("projects")
      .insert({
        owner_id: ids.userA,
        name: "A's site",
        site_url: "https://a.example.com",
        slack_webhook_url: "https://hooks.slack.com/services/T1/B1/secretA",
      })
      .select("id")
      .single();
    if (pErr) throw pErr;
    ids.project = project.id;

    const { data: page, error: pgErr } = await a
      .from("pages")
      .insert({ project_id: ids.project, url: "https://a.example.com/" })
      .select("id")
      .single();
    if (pgErr) throw pgErr;
    ids.page = page.id;

    // Data that only the service role writes.
    const deploy = await admin
      .from("deploys")
      .insert({ project_id: ids.project, deployed_at: new Date().toISOString() })
      .select("id")
      .single();
    if (deploy.error) throw deploy.error;
    ids.deploy = deploy.data.id;

    const run = await admin
      .from("runs")
      .insert({
        page_id: ids.page,
        device: "mobile",
        trigger: "schedule",
        status: "ok",
        perf_score: 90,
      })
      .select("id")
      .single();
    if (run.error) throw run.error;
    ids.run = run.data.id;

    const res = await admin.from("run_resources").insert({
      run_id: ids.run,
      url: "https://a.example.com/app.js",
      type: "script",
      bytes: 1000,
    });
    if (res.error) throw res.error;

    const reg = await admin
      .from("regressions")
      .insert({
        page_id: ids.page,
        device: "mobile",
        baseline: {},
        metrics: [],
        severity: "low",
        run_id: ids.run,
      })
      .select("id")
      .single();
    if (reg.error) throw reg.error;
    ids.regression = reg.data.id;

    const alert = await admin
      .from("alerts")
      .insert({ regression_id: ids.regression, kind: "regression", channel: "email", ok: true })
      .select("id")
      .single();
    if (alert.error) throw alert.error;
    ids.alert = alert.data.id;
  }, 60_000);

  afterAll(async () => {
    for (const id of users) await admin?.auth.admin.deleteUser(id);
  }, 60_000);

  describe("user B cannot see user A's rows", () => {
    it.each([
      ["projects", "id", () => ids.project],
      ["pages", "id", () => ids.page],
      ["runs", "id", () => ids.run],
      ["run_resources", "run_id", () => ids.run],
      ["deploys", "id", () => ids.deploy],
      ["regressions", "id", () => ids.regression],
      ["alerts", "id", () => ids.alert],
    ] as const)("%s", async (table, column, id) => {
      const select = table === "projects" ? "id, name" : column;
      // Untyped view of the same session: the typed client can't express a
      // column name that varies with the table in a parameterised test.
      const untyped = b as unknown as SupabaseClient;
      const { data, error } = await untyped.from(table).select(select).eq(column, id());
      expect(error).toBeNull();
      expect(data).toEqual([]);
    });

    it("nor can a signed-out (anon) client", async () => {
      const { data } = await anon.from("projects").select("id").eq("id", ids.project);
      expect(data ?? []).toEqual([]);
    });
  });

  describe("user B cannot change user A's rows", () => {
    it("update project", async () => {
      const { data } = await b
        .from("projects")
        .update({ name: "pwned" })
        .eq("id", ids.project)
        .select("id");
      expect(data ?? []).toEqual([]);
      const check = await admin.from("projects").select("name").eq("id", ids.project).single();
      expect(check.data?.name).toBe("A's site");
    });

    it("delete project", async () => {
      await b.from("projects").delete().eq("id", ids.project);
      const check = await admin.from("projects").select("id").eq("id", ids.project);
      expect(check.data).toHaveLength(1);
    });

    it("update or delete page", async () => {
      const upd = await b.from("pages").update({ label: "pwned" }).eq("id", ids.page).select("id");
      expect(upd.data ?? []).toEqual([]);
      await b.from("pages").delete().eq("id", ids.page);
      const check = await admin.from("pages").select("label").eq("id", ids.page).single();
      expect(check.data?.label).toBeNull();
    });

    it("update regression status", async () => {
      const upd = await b
        .from("regressions")
        .update({ status: "ignored" })
        .eq("id", ids.regression)
        .select("id");
      expect(upd.data ?? []).toEqual([]);
      const check = await admin
        .from("regressions")
        .select("status")
        .eq("id", ids.regression)
        .single();
      expect(check.data?.status).toBe("open");
    });

    it("insert a page into A's project", async () => {
      const { error } = await b
        .from("pages")
        .insert({ project_id: ids.project, url: "https://a.example.com/evil" });
      expect(error).not.toBeNull();
    });

    it("create a project owned by A", async () => {
      const { error } = await b
        .from("projects")
        .insert({ owner_id: ids.userA, name: "x", site_url: "https://x.example.com" });
      expect(error).not.toBeNull();
    });
  });

  describe("column grants for the owner", () => {
    it("owner can read their project, but not the Slack webhook", async () => {
      const ok = await a.from("projects").select("id, name").eq("id", ids.project);
      expect(ok.data).toHaveLength(1);
      const secret = await a.from("projects").select("slack_webhook_url").eq("id", ids.project);
      expect(secret.error).not.toBeNull();
    });

    it("owner cannot write runs (service role only)", async () => {
      const { error } = await a
        .from("runs")
        .insert({ page_id: ids.page, device: "mobile", trigger: "manual", status: "ok" });
      expect(error).not.toBeNull();
    });

    it("owner may update regression status/feedback, but not severity", async () => {
      const ok = await a
        .from("regressions")
        .update({ ai_feedback: "up" })
        .eq("id", ids.regression)
        .select("id");
      expect(ok.error).toBeNull();
      expect(ok.data).toHaveLength(1);
      const denied = await a
        .from("regressions")
        .update({ severity: "high" })
        .eq("id", ids.regression);
      expect(denied.error).not.toBeNull();
    });
  });
});
