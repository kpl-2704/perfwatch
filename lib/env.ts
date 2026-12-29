import { z } from "zod";

/**
 * Env access is lazy (functions, not module-level constants) so that `next build`
 * and unit tests don't fail when a variable isn't needed by the code path.
 */

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
});

export function publicEnv() {
  // Next inlines NEXT_PUBLIC_* only when referenced literally.
  return publicSchema.parse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}

function assertServer(fn: string) {
  if (typeof window !== "undefined") {
    throw new Error(`${fn}() must not be called in the browser`);
  }
}

/** Service-role key. Server only; never pass it to a Client Component. */
export function serviceRoleKey(): string {
  assertServer("serviceRoleKey");
  return z
    .string({ error: "SUPABASE_SERVICE_ROLE_KEY is not set" })
    .min(1, "SUPABASE_SERVICE_ROLE_KEY is not set")
    .parse(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/** Optional: PageSpeed works without a key but at a very low shared quota. */
export function pageSpeedApiKey(): string | undefined {
  assertServer("pageSpeedApiKey");
  return process.env.PAGESPEED_API_KEY || undefined;
}

/** Shared HMAC secret with n8n. Required for /api/internal/* and the run-now webhook. */
export function internalApiSecret(): string {
  assertServer("internalApiSecret");
  return z
    .string({ error: "INTERNAL_API_SECRET is not set" })
    .min(32, "INTERNAL_API_SECRET must be at least 32 characters")
    .parse(process.env.INTERNAL_API_SECRET);
}

/** n8n "run now" webhook. Empty in dev: the app runs checks itself. */
export function n8nRunNowWebhookUrl(): string | undefined {
  assertServer("n8nRunNowWebhookUrl");
  return process.env.N8N_RUN_NOW_WEBHOOK_URL || undefined;
}

/** Gemini settings; undefined key means AI explanations are skipped (ai_status='failed'). */
export function geminiConfig(): { apiKey: string; model: string } | undefined {
  assertServer("geminiConfig");
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return undefined;
  return { apiKey, model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite" };
}

/**
 * Resend, for alert emails sent by the app (built-in scheduler). undefined =
 * email alerts are off. The default sender is Resend's test address, which only
 * delivers to the email of the Resend account itself.
 */
export function resendConfig(): { apiKey: string; from: string } | undefined {
  assertServer("resendConfig");
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return undefined;
  return { apiKey, from: process.env.ALERT_EMAIL_FROM || "PerfWatch <onboarding@resend.dev>" };
}

/** Public base URL of the app, without trailing slash. */
export function appUrl(): string {
  assertServer("appUrl");
  const value = z
    .url()
    .default("http://localhost:3000")
    .parse(process.env.APP_URL || undefined);
  return value.replace(/\/+$/, "");
}
