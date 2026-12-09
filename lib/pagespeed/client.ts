/**
 * Google PageSpeed Insights v5 client (PRD §7.1).
 * - 60 s timeout per attempt.
 * - Retries up to 3 times on 429, 5xx, timeouts and network errors, with
 *   exponential backoff (2 s, 4 s, 8 s). Other 4xx are not retried.
 * The caller saves a failed run on { ok: false }; never throws for HTTP errors.
 */

export const PAGESPEED_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
export const RETRY_DELAYS_MS = [2000, 4000, 8000] as const;
const TIMEOUT_MS = 60_000;

export type Strategy = "mobile" | "desktop";

export type PageSpeedResult =
  | { ok: true; json: unknown; attempts: number }
  | { ok: false; error: string; status?: number; attempts: number };

export type PageSpeedOptions = {
  apiKey?: string;
  timeoutMs?: number;
  /** Test seam for backoff waits. */
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function buildPageSpeedUrl(pageUrl: string, strategy: Strategy, apiKey?: string): string {
  const u = new URL(PAGESPEED_ENDPOINT);
  u.searchParams.set("url", pageUrl);
  u.searchParams.set("strategy", strategy);
  u.searchParams.set("category", "performance");
  if (apiKey) u.searchParams.set("key", apiKey);
  return u.toString();
}

function isRetryableStatus(status: number) {
  return status === 429 || status >= 500;
}

/** Google's error body: { error: { code, message } }. Never includes the key. */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    if (body.error?.message) return body.error.message.slice(0, 500);
  } catch {
    // not JSON
  }
  return `HTTP ${res.status}`;
}

export async function runPageSpeed(
  pageUrl: string,
  strategy: Strategy,
  opts: PageSpeedOptions = {},
): Promise<PageSpeedResult> {
  const sleep = opts.sleep ?? defaultSleep;
  const doFetch = opts.fetchImpl ?? fetch;
  const url = buildPageSpeedUrl(pageUrl, strategy, opts.apiKey);
  const maxAttempts = RETRY_DELAYS_MS.length + 1;

  let last: PageSpeedResult = { ok: false, error: "Not attempted", attempts: 0 };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let retryable = false;
    try {
      const res = await doFetch(url, {
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
        headers: { accept: "application/json" },
      });
      if (res.ok) {
        return { ok: true, json: await res.json(), attempts: attempt };
      }
      last = { ok: false, error: await errorMessage(res), status: res.status, attempts: attempt };
      retryable = isRetryableStatus(res.status);
    } catch (err) {
      const timedOut = err instanceof DOMException && err.name === "TimeoutError";
      last = {
        ok: false,
        error: timedOut ? "PageSpeed request timed out" : "Network error calling PageSpeed",
        attempts: attempt,
      };
      retryable = true;
    }

    if (!retryable || attempt === maxAttempts) return last;
    await sleep(RETRY_DELAYS_MS[attempt - 1]!);
  }
  return last;
}
