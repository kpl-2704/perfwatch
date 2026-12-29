import "server-only";
import type { CheckPageInput } from "@/lib/checks/check-page";
import { appUrl, internalApiSecret } from "@/lib/env";
import { signedHeaders } from "@/lib/security/internal-auth";

/**
 * Built-in alternative to n8n W2: starts each check in its own request to
 * /api/internal/run-check, so every page gets a full function time limit and
 * one failure doesn't stop the others. run-check answers 202 straight away.
 */

/** Pause between starts, as in n8n W2, to stay well under PageSpeed's rate limit. */
export const STAGGER_MS = 1000;

export type DispatchDeps = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function dispatchChecks(
  checks: CheckPageInput[],
  deps: DispatchDeps = {},
): Promise<{ started: number; failed: number }> {
  const doFetch = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const url = `${appUrl()}/api/internal/run-check`;
  const secret = internalApiSecret();

  let started = 0;
  let failed = 0;
  for (const [i, check] of checks.entries()) {
    if (i > 0) await sleep(STAGGER_MS);
    const body = JSON.stringify(check);
    try {
      const res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...signedHeaders(secret, body) },
        body,
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      started++;
    } catch (err) {
      failed++;
      console.error(
        `Could not start check for page ${check.page_id} (${check.device})`,
        err instanceof Error ? err.message : "unknown error",
      );
    }
  }
  return { started, failed };
}
