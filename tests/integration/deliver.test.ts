/**
 * Alert delivery by the app itself (`pnpm test:integration`): deliverAlert()
 * against a real Supabase project with Slack and Resend replaced by a fake
 * fetch. Creates a throwaway user and deletes it.
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RESEND_ENDPOINT, deliverAlert } from "@/lib/alerts/deliver";
import type { Database } from "@/lib/supabase/database.types";

config({ path: ".env.local", quiet: true });
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const HOOK = "https://hooks.slack.com/services/T000/B000/fake";

let db: SupabaseClient<Database>;
let userId: string;
let projectId: string;
let regressionId: string;

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data == null) throw new Error(r.error?.message ?? "no data");
  return r.data;
};
async function channels(slack_webhook_url: string | null, alert_email: string | null) {
  must(
    await db
      .from("projects")
      .update({ slack_webhook_url, alert_email })
      .eq("id", projectId)
      .select("id")
      .single(),
  );
}
const alerts = async () =>
  must(await db.from("alerts").select("kind, channel, ok").eq("regression_id", regressionId));

describe.skipIf(!URL_ || !SERVICE)("deliverAlert", () => {
  beforeAll(async () => {
    db = createClient<Database>(URL_!, SERVICE!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.auth.admin.createUser({
      email: `deliver-${randomUUID().slice(0, 8)}@perfwatch.test`,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
    projectId = must(
      await db
        .from("projects")
        .insert({ owner_id: userId, name: "Delivery test", site_url: "https://example.com" })
        .select("id")
        .single(),
    ).id;
    const page = must(
      await db
        .from("pages")
        .insert({ project_id: projectId, url: "https://example.com/", devices: ["mobile"] })
        .select("id")
        .single(),
    );
    regressionId = must(
      await db
        .from("regressions")
        .insert({
          page_id: page.id,
          device: "mobile",
          baseline: { lcp_ms: 1800 },
          metrics: [{ metric: "lcp_ms", before: 1800, after: 4200, delta: 2400 }],
          severity: "high",
          ai_status: "failed",
        })
        .select("id")
        .single(),
    ).id;
  }, 60_000);
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_fake");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await db.from("alerts").delete().eq("regression_id", regressionId);
  });
  afterAll(async () => {
    if (userId) await db.auth.admin.deleteUser(userId);
  }, 60_000);

  it("sends to both channels and logs each result", async () => {
    await channels(HOOK, "you@example.com");
    const sent: { url: string; body: string }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: String(init.body) });
      return new Response("{}", { status: url === HOOK ? 200 : 403 });
    }) as unknown as typeof fetch;

    const results = await deliverAlert(db, regressionId, "regression", { fetchImpl });
    expect(results).toEqual([
      { channel: "slack", ok: true },
      { channel: "email", ok: false },
    ]);
    expect(sent.map((s) => s.url).sort()).toEqual([RESEND_ENDPOINT, HOOK].sort());
    expect(JSON.parse(sent.find((s) => s.url === RESEND_ENDPOINT)!.body)).toMatchObject({
      to: ["you@example.com"],
      subject: expect.stringContaining("Delivery test"),
    });
    expect((await alerts()).sort((a, b) => a.channel.localeCompare(b.channel))).toEqual([
      { kind: "regression", channel: "email", ok: false },
      { kind: "regression", channel: "slack", ok: true },
    ]);
  });

  it("never calls a webhook that isn't Slack's, even if it's in the database", async () => {
    await channels("http://169.254.169.254/latest", null);
    const fetchImpl = vi.fn();
    expect(await deliverAlert(db, regressionId, "recovered", { fetchImpl })).toEqual([
      { channel: "slack", ok: false },
    ]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await alerts()).toEqual([{ kind: "recovered", channel: "slack", ok: false }]);
  });

  it("does nothing when no channel is set up or the regression is gone", async () => {
    await channels(null, null);
    const fetchImpl = vi.fn();
    expect(await deliverAlert(db, regressionId, "regression", { fetchImpl })).toEqual([]);
    expect(await deliverAlert(db, randomUUID(), "regression", { fetchImpl })).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await alerts()).toEqual([]);
  });
});
