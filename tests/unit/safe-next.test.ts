import { describe, expect, it } from "vitest";
import { DEFAULT_AFTER_LOGIN, isProtectedPath, safeNextPath } from "@/lib/auth/safe-next";

describe("safeNextPath", () => {
  it.each([
    ["/projects", "/projects"],
    ["/projects/abc?tab=runs#top", "/projects/abc?tab=runs#top"],
    ["/projects/../login", "/login"],
  ])("keeps same-site path %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    [null],
    [undefined],
    [""],
    ["projects"],
    ["https://evil.example/"],
    ["//evil.example/path"],
    ["/\\evil.example"],
    ["/\tevil"],
    ["javascript:alert(1)"],
  ])("falls back to default for %s", (input) => {
    expect(safeNextPath(input)).toBe(DEFAULT_AFTER_LOGIN);
  });
});

describe("isProtectedPath", () => {
  it("protects /projects and below", () => {
    expect(isProtectedPath("/projects")).toBe(true);
    expect(isProtectedPath("/projects/new")).toBe(true);
  });

  it("leaves public paths alone", () => {
    expect(isProtectedPath("/")).toBe(false);
    expect(isProtectedPath("/login")).toBe(false);
    expect(isProtectedPath("/projectsx")).toBe(false);
  });
});
