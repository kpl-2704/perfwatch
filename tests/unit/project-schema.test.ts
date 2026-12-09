import { describe, expect, it } from "vitest";
import {
  alertSettingsSchema,
  createProjectSchema,
  maskSecretUrl,
  pagesFormSchema,
  parsePagesText,
  parseSiteOrigin,
  projectSettingsSchema,
  resolvePageUrl,
} from "@/lib/schemas/project";

const ORIGIN = "https://example.com";
const SLACK = "https://hooks.slack.com/services/T000/B000/abcDEF123";

const validCreate = {
  name: "Demo",
  site_url: "https://example.com/some/path",
  pages_text: "/\n/pricing\nhttps://example.com/blog/\n\n/pricing",
  devices: ["desktop", "mobile"],
  check_time: "03:00",
  timezone: "Asia/Kolkata",
  slack_webhook_url: "",
  alert_email: "",
};

describe("parseSiteOrigin", () => {
  it.each([
    ["https://example.com/a?b", "https://example.com"],
    ["example.com", "https://example.com"],
    ["http://example.com:8080", "http://example.com:8080"],
  ])("%s → %s", (input, origin) => {
    expect(parseSiteOrigin(input)).toBe(origin);
  });

  it.each([
    "ftp://example.com",
    "https://u:p@example.com",
    "http://localhost:3000",
    "intranet",
    "",
  ])("rejects %s", (input) => {
    expect(parseSiteOrigin(input)).toBeNull();
  });
});

describe("resolvePageUrl / parsePagesText", () => {
  it("resolves paths and same-origin URLs, normalising slashes and hashes", () => {
    expect(resolvePageUrl("/pricing/", ORIGIN)).toBe("https://example.com/pricing");
    expect(resolvePageUrl("pricing#x", ORIGIN)).toBe("https://example.com/pricing");
    expect(resolvePageUrl("/", ORIGIN)).toBe("https://example.com/");
  });

  it("rejects other origins", () => {
    expect(resolvePageUrl("https://other.com/", ORIGIN)).toBeNull();
    expect(resolvePageUrl("http://example.com/", ORIGIN)).toBeNull();
    expect(resolvePageUrl("   ", ORIGIN)).toBeNull();
  });

  it("collects errors and dedupes", () => {
    expect(parsePagesText("/a\nhttps://evil.com/x\n/a/\n", ORIGIN)).toEqual({
      urls: ["https://example.com/a"],
      errors: ["https://evil.com/x"],
    });
  });
});

describe("createProjectSchema", () => {
  it("normalises a valid submission", () => {
    const out = createProjectSchema.parse(validCreate);
    expect(out.project).toEqual({
      name: "Demo",
      site_url: ORIGIN,
      check_time: "03:00",
      timezone: "Asia/Kolkata",
      slack_webhook_url: null,
      alert_email: null,
    });
    expect(out.pages).toEqual([
      "https://example.com/",
      "https://example.com/pricing",
      "https://example.com/blog",
    ]);
    expect(out.devices).toEqual(["mobile", "desktop"]);
  });

  it("defaults to the homepage when no pages are given", () => {
    expect(createProjectSchema.parse({ ...validCreate, pages_text: "" }).pages).toEqual([
      "https://example.com/",
    ]);
  });

  it("rejects pages on another origin", () => {
    const res = createProjectSchema.safeParse({
      ...validCreate,
      pages_text: "/ok\nhttps://other.com/",
    });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(["pages_text"]);
  });

  it.each([
    ["name", ""],
    ["site_url", "http://localhost"],
    ["devices", []],
    ["check_time", "03:10"],
    ["check_time", "24:00"],
    ["timezone", "Mars/Olympus"],
    ["slack_webhook_url", "https://example.com/hook"],
    ["alert_email", "nope"],
  ])("rejects invalid %s", (field, value) => {
    const res = createProjectSchema.safeParse({ ...validCreate, [field]: value });
    expect(res.success).toBe(false);
    expect(res.error?.issues.some((i) => i.path[0] === field)).toBe(true);
  });

  it("caps pages at 50", () => {
    const many = Array.from({ length: 51 }, (_, i) => `/p${i}`).join("\n");
    expect(createProjectSchema.safeParse({ ...validCreate, pages_text: many }).success).toBe(false);
  });
});

describe("projectSettingsSchema", () => {
  it("accepts owner/repo and blanks it to null", () => {
    const base = { name: "x", site_url: ORIGIN, check_time: "03:00", timezone: "UTC" };
    expect(projectSettingsSchema.parse({ ...base, github_repo: "acme/site" }).github_repo).toBe(
      "acme/site",
    );
    expect(projectSettingsSchema.parse({ ...base, github_repo: "" }).github_repo).toBeNull();
    expect(projectSettingsSchema.safeParse({ ...base, github_repo: "nope" }).success).toBe(false);
  });
});

describe("alertSettingsSchema", () => {
  it("requires a URL when replacing the webhook", () => {
    expect(
      alertSettingsSchema.safeParse({
        slack_action: "replace",
        slack_webhook_url: "",
        alert_email: "",
      }).success,
    ).toBe(false);
    expect(
      alertSettingsSchema.parse({
        slack_action: "replace",
        slack_webhook_url: SLACK,
        alert_email: "a@b.co",
      }),
    ).toEqual({ slack_action: "replace", slack_webhook_url: SLACK, alert_email: "a@b.co" });
    expect(
      alertSettingsSchema.parse({ slack_action: "keep", slack_webhook_url: "", alert_email: "" })
        .alert_email,
    ).toBeNull();
  });
});

describe("pagesFormSchema", () => {
  const row = (url: string) => ({ url, label: "", devices: ["mobile"], active: true });

  it("normalises rows", () => {
    expect(pagesFormSchema(ORIGIN).parse({ pages: [row("/a/")] }).pages[0]).toEqual({
      id: undefined,
      url: "https://example.com/a",
      label: null,
      devices: ["mobile"],
      active: true,
    });
  });

  it("flags off-origin and duplicate rows by index", () => {
    const res = pagesFormSchema(ORIGIN).safeParse({
      pages: [row("/a"), row("https://other.com/"), row("/a/")],
    });
    expect(res.success).toBe(false);
    expect(res.error?.issues.map((i) => i.path.join("."))).toEqual(["pages.1.url", "pages.2.url"]);
  });
});

describe("maskSecretUrl", () => {
  it("keeps only host and last 4 characters", () => {
    expect(maskSecretUrl(SLACK)).toBe("hooks.slack.com/…F123");
    expect(maskSecretUrl(null)).toBeNull();
  });
});
