import { describe, expect, it } from "vitest";
import { SlidingWindowLimiter } from "@/lib/security/rate-limit";

const HOUR = 3_600_000;

describe("SlidingWindowLimiter", () => {
  it("allows up to the limit, then blocks with retry-after", () => {
    const rl = new SlidingWindowLimiter(10, HOUR);
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) {
      expect(rl.take("u1", t0 + i * 1000)).toEqual({ ok: true, remaining: 9 - i });
    }
    expect(rl.take("u1", t0 + 20_000)).toEqual({ ok: false, retryAfterSec: 3580 });
  });

  it("frees capacity as old hits leave the window", () => {
    const rl = new SlidingWindowLimiter(2, HOUR);
    rl.take("u1", 0);
    rl.take("u1", 10_000);
    expect(rl.take("u1", HOUR - 1).ok).toBe(false);
    expect(rl.take("u1", HOUR + 1)).toEqual({ ok: true, remaining: 0 });
  });

  it("counts users separately", () => {
    const rl = new SlidingWindowLimiter(1, HOUR);
    expect(rl.take("a", 0).ok).toBe(true);
    expect(rl.take("b", 0).ok).toBe(true);
    expect(rl.take("a", 1).ok).toBe(false);
  });
});
