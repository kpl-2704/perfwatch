import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAlertData } from "@/lib/data/alert-data";
import { resendConfig } from "@/lib/env";
import { slackWebhookSchema } from "@/lib/schemas/project";
import type { Database } from "@/lib/supabase/database.types";
import {
  formatEmail,
  formatSlack,
  type AlertKind,
  type EmailPayload,
  type SlackPayload,
} from "./format";

/**
 * Sends alerts from the app itself (built-in scheduler). With n8n, W2 does this
 * instead. Never logs the Slack webhook, recipient or API key.
 */

export const RESEND_ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 2000;

export type DeliverDeps = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** POSTs JSON; one retry on 429, 5xx and network errors. */
async function post(
  what: string,
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  deps: DeliverDeps,
): Promise<boolean> {
  const doFetch = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    let retryable = true;
    try {
      const res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return true;
      problem = `HTTP ${res.status}`;
      retryable = res.status === 429 || res.status >= 500;
    } catch {
      problem = "network error or timeout";
    }
    if (!retryable || attempt === 2) {
      console.error(`${what} alert not delivered: ${problem}`);
      return false;
    }
    await sleep(RETRY_DELAY_MS);
  }
}

export async function sendSlack(
  webhook: string,
  payload: SlackPayload,
  deps: DeliverDeps = {},
): Promise<boolean> {
  // Users can write this column without going through our form, so check again
  // before the server sends a request to it (SSRF).
  const url = slackWebhookSchema.safeParse(webhook);
  if (!url.success || !url.data) {
    console.error("Slack alert not delivered: not a Slack webhook URL");
    return false;
  }
  return post("Slack", url.data, {}, payload, deps);
}

export async function sendEmail(
  to: string,
  email: EmailPayload,
  deps: DeliverDeps = {},
): Promise<boolean> {
  const config = resendConfig();
  if (!config) {
    console.error("Email alert not delivered: RESEND_API_KEY is not set");
    return false;
  }
  return post(
    "Email",
    RESEND_ENDPOINT,
    // The key makes a retry after a lost response safe: Resend sends once.
    { authorization: `Bearer ${config.apiKey}`, "idempotency-key": randomUUID() },
    { from: config.from, to: [to], ...email },
    deps,
  );
}

/** Sends the alert to every channel the project has set up and logs each result. */
export async function deliverAlert(
  db: SupabaseClient<Database>,
  regressionId: string,
  kind: AlertKind,
  deps: DeliverDeps = {},
): Promise<{ channel: "slack" | "email"; ok: boolean }[]> {
  const data = await loadAlertData(db, regressionId, kind);
  if (!data) return [];
  const { delivery, ...alert } = data;

  const sends: Promise<{ channel: "slack" | "email"; ok: boolean }>[] = [];
  if (delivery.slack_webhook_url) {
    sends.push(
      sendSlack(delivery.slack_webhook_url, formatSlack(alert), deps).then((ok) => ({
        channel: "slack",
        ok,
      })),
    );
  }
  if (delivery.email) {
    sends.push(
      sendEmail(delivery.email, formatEmail(alert), deps).then((ok) => ({ channel: "email", ok })),
    );
  }
  const results = await Promise.all(sends);
  if (results.length > 0) {
    const { error } = await db
      .from("alerts")
      .insert(results.map((r) => ({ regression_id: regressionId, kind, ...r })));
    if (error) console.error("Could not log alert delivery", error.message);
  }
  return results;
}
