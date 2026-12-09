/**
 * Sliding-window rate limiter kept in process memory.
 *
 * Good enough for a single self-hosted instance (PRD: "Run now" 10/hour/user).
 * On multi-instance or serverless deployments each instance counts
 * separately, so the effective limit is higher; swap in a shared store then.
 */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Records a hit if allowed. Returns remaining hits, or retry-after when blocked. */
  take(
    key: string,
    now: number = Date.now(),
  ): { ok: true; remaining: number } | { ok: false; retryAfterSec: number } {
    const since = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      const retryAfterMs = recent[0]! + this.windowMs - now;
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { ok: true, remaining: this.limit - recent.length };
  }
}
