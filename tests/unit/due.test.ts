import { describe, expect, it } from "vitest";
import { isDue, localMinuteOfDay, parseCheckTime } from "@/lib/schedule/due";

describe("parseCheckTime", () => {
  it.each([
    ["03:00", 180],
    ["03:00:00", 180],
    ["23:45", 1425],
    ["00:00", 0],
  ])("%s → %i", (input, minutes) => {
    expect(parseCheckTime(input)).toBe(minutes);
  });

  it.each(["3:00", "24:00", "12:60", "noon", ""])("rejects %s", (input) => {
    expect(parseCheckTime(input)).toBeNull();
  });
});

describe("localMinuteOfDay", () => {
  it("applies the zone offset, including half-hour zones", () => {
    const utc = new Date("2026-11-30T21:30:00Z");
    expect(localMinuteOfDay(utc, "UTC")).toBe(21 * 60 + 30);
    expect(localMinuteOfDay(utc, "Asia/Kolkata")).toBe(3 * 60); // 03:00 next day
    expect(localMinuteOfDay(utc, "America/New_York")).toBe(16 * 60 + 30); // EST, UTC-5
  });
});

describe("isDue", () => {
  // 21:30Z = 03:00 in Asia/Kolkata
  const at = (iso: string) => new Date(iso);

  it("is due when check_time falls in the current 15-minute window", () => {
    expect(isDue("03:00:00", "Asia/Kolkata", at("2026-11-30T21:30:00Z"), 15)).toBe(true);
    expect(isDue("03:10", "Asia/Kolkata", at("2026-11-30T21:31:00Z"), 15)).toBe(true);
    // n8n fires a little late: still the same window
    expect(isDue("03:00", "Asia/Kolkata", at("2026-11-30T21:44:59Z"), 15)).toBe(true);
  });

  it("is not due in neighbouring windows", () => {
    expect(isDue("03:00", "Asia/Kolkata", at("2026-11-30T21:15:00Z"), 15)).toBe(false);
    expect(isDue("03:00", "Asia/Kolkata", at("2026-11-30T21:45:00Z"), 15)).toBe(false);
    expect(isDue("03:15", "Asia/Kolkata", at("2026-11-30T21:30:00Z"), 15)).toBe(false);
  });

  it("is due exactly once per day across all 96 windows", () => {
    const start = Date.parse("2026-12-01T00:00:00Z");
    let hits = 0;
    for (let i = 0; i < 96; i++) {
      if (isDue("09:45", "Europe/Berlin", new Date(start + i * 15 * 60_000), 15)) hits++;
    }
    expect(hits).toBe(1);
  });

  it("respects other window sizes", () => {
    expect(isDue("03:40", "UTC", at("2026-12-01T03:31:00Z"), 30)).toBe(true);
    expect(isDue("03:40", "UTC", at("2026-12-01T03:29:00Z"), 30)).toBe(false);
  });

  it("is never due for bad data", () => {
    expect(isDue("garbage", "UTC", at("2026-12-01T03:00:00Z"), 15)).toBe(false);
    expect(isDue("03:00", "Not/AZone", at("2026-12-01T03:00:00Z"), 15)).toBe(false);
  });
});
