import { afterEach, describe, expect, it, vi } from "vitest";
import { appUrl, publicEnv, serviceRoleKey } from "@/lib/env";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("env", () => {
  it("parses public Supabase env", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    expect(publicEnv()).toEqual({
      NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    });
  });

  it("rejects a missing anon key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(() => publicEnv()).toThrow();
  });

  it("requires the service role key", () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(() => serviceRoleKey()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "secret");
    expect(serviceRoleKey()).toBe("secret");
  });

  it("defaults APP_URL and strips trailing slashes", () => {
    vi.stubEnv("APP_URL", "");
    expect(appUrl()).toBe("http://localhost:3000");
    vi.stubEnv("APP_URL", "https://perfwatch.example.com/");
    expect(appUrl()).toBe("https://perfwatch.example.com");
  });
});
