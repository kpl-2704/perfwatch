import { z } from "zod";

/**
 * Shared by client forms (React Hook Form) and server actions. Server code
 * re-validates with these schemas and additionally runs the URL guard.
 * Must stay free of Node-only imports.
 */

export const DEVICES = ["mobile", "desktop"] as const;
export type DeviceOption = (typeof DEVICES)[number];

export const MAX_PAGES_PER_PROJECT = 50;

const SLACK_WEBHOOK =
  /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/;
const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Parses a site URL to its origin. Rejects non-http(s), credentials and obvious local hosts. */
export function parseSiteOrigin(input: string): string | null {
  const raw = input.trim();
  let url: URL;
  try {
    url = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || !host.includes(".")) return null;
  return url.origin;
}

/**
 * Resolves one page entry ("/pricing" or a full URL) against the site origin.
 * Returns the normalised URL (no hash, no trailing slash except root) or null
 * if it isn't on the same origin.
 */
export function resolvePageUrl(entry: string, origin: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed, origin + "/");
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  url.hash = "";
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString();
}

export type ParsedPages = { urls: string[]; errors: string[] };

/** Parses the "one page per line" textarea. Blank lines are ignored, duplicates dropped. */
export function parsePagesText(text: string, origin: string): ParsedPages {
  const urls: string[] = [];
  const errors: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const url = resolvePageUrl(line, origin);
    if (!url) errors.push(line.trim());
    else if (!urls.includes(url)) urls.push(url);
  }
  return { urls, errors };
}

// ------------------------------------------------------------------ field schemas

export const nameSchema = z
  .string()
  .trim()
  .min(1, "Enter a project name.")
  .max(80, "Keep the name under 80 characters.");

export const siteUrlSchema = z
  .string()
  .trim()
  .min(1, "Enter your site's URL.")
  .refine(
    (v) => parseSiteOrigin(v) !== null,
    "Enter a public http(s) URL, like https://example.com.",
  )
  .transform((v) => parseSiteOrigin(v)!);

export const devicesSchema = z
  .array(z.enum(DEVICES))
  .min(1, "Pick at least one device.")
  .transform((d) => DEVICES.filter((x) => d.includes(x)));

export const checkTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, "Pick a time on a 15-minute mark (e.g. 03:00).");

export const timezoneSchema = z
  .string()
  .min(1, "Pick a time zone.")
  .refine(isValidTimeZone, "Pick a valid time zone.");

export const slackWebhookSchema = z
  .string()
  .trim()
  .refine(
    (v) => v === "" || SLACK_WEBHOOK.test(v),
    "Use a Slack incoming webhook URL (https://hooks.slack.com/services/…).",
  );

export const alertEmailSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address.");

export const githubRepoSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || GITHUB_REPO.test(v), "Use the owner/repo format, e.g. acme/website.");

const blankToNull = (v: string) => (v === "" ? null : v);

// ------------------------------------------------------------------ create project

export const createProjectSchema = z
  .object({
    name: nameSchema,
    site_url: siteUrlSchema,
    pages_text: z.string(),
    devices: devicesSchema,
    check_time: checkTimeSchema,
    timezone: timezoneSchema,
    slack_webhook_url: slackWebhookSchema,
    alert_email: alertEmailSchema,
  })
  .transform((v, ctx) => {
    const { urls, errors } = parsePagesText(v.pages_text, v.site_url);
    if (errors.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["pages_text"],
        message: `Not on ${v.site_url}: ${errors.slice(0, 3).join(", ")}${errors.length > 3 ? "…" : ""}`,
      });
      return z.NEVER;
    }
    const pages = urls.length > 0 ? urls : [v.site_url + "/"];
    if (pages.length > MAX_PAGES_PER_PROJECT) {
      ctx.addIssue({
        code: "custom",
        path: ["pages_text"],
        message: `Up to ${MAX_PAGES_PER_PROJECT} pages per project.`,
      });
      return z.NEVER;
    }
    return {
      project: {
        name: v.name,
        site_url: v.site_url,
        check_time: v.check_time,
        timezone: v.timezone,
        slack_webhook_url: blankToNull(v.slack_webhook_url),
        alert_email: blankToNull(v.alert_email),
      },
      pages,
      devices: v.devices,
    };
  });

export type CreateProjectInput = z.input<typeof createProjectSchema>;
export type CreateProjectOutput = z.output<typeof createProjectSchema>;

// ------------------------------------------------------------------ settings

export const projectSettingsSchema = z.object({
  name: nameSchema,
  site_url: siteUrlSchema,
  check_time: checkTimeSchema,
  timezone: timezoneSchema,
  github_repo: githubRepoSchema.transform(blankToNull),
});
export type ProjectSettingsInput = z.input<typeof projectSettingsSchema>;
export type ProjectSettingsOutput = z.output<typeof projectSettingsSchema>;

export const alertSettingsSchema = z
  .object({
    slack_action: z.enum(["keep", "replace", "remove"]),
    slack_webhook_url: slackWebhookSchema,
    alert_email: alertEmailSchema.transform(blankToNull),
  })
  .superRefine((v, ctx) => {
    if (v.slack_action === "replace" && v.slack_webhook_url === "") {
      ctx.addIssue({
        code: "custom",
        path: ["slack_webhook_url"],
        message: "Paste the new webhook URL, or keep the current one.",
      });
    }
  });
export type AlertSettingsInput = z.input<typeof alertSettingsSchema>;
export type AlertSettingsOutput = z.output<typeof alertSettingsSchema>;

export const pageRowSchema = z.object({
  id: z.uuid().optional(),
  url: z.string().trim().min(1, "Enter a URL or path."),
  label: z.string().trim().max(60, "Keep labels under 60 characters."),
  devices: devicesSchema,
  active: z.boolean(),
});

/** Validates the pages editor against the project's origin. */
export function pagesFormSchema(origin: string) {
  return z
    .object({ pages: z.array(pageRowSchema).max(MAX_PAGES_PER_PROJECT) })
    .superRefine((v, ctx) => {
      const seen = new Set<string>();
      v.pages.forEach((p, i) => {
        const url = resolvePageUrl(p.url, origin);
        if (!url) {
          ctx.addIssue({
            code: "custom",
            path: ["pages", i, "url"],
            message: `Must be on ${origin}.`,
          });
          return;
        }
        if (seen.has(url)) {
          ctx.addIssue({ code: "custom", path: ["pages", i, "url"], message: "Duplicate page." });
        }
        seen.add(url);
      });
    })
    .transform((v) => ({
      pages: v.pages.map((p) => ({
        id: p.id,
        url: resolvePageUrl(p.url, origin)!,
        label: blankToNull(p.label),
        devices: p.devices,
        active: p.active,
      })),
    }));
}
export type PagesFormInput = z.input<ReturnType<typeof pagesFormSchema>>;
export type PagesFormOutput = z.output<ReturnType<typeof pagesFormSchema>>;

/** Masks a secret URL for display: keeps the host and the last 4 characters. */
export function maskSecretUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    return `${new URL(url).host}/…${url.slice(-4)}`;
  } catch {
    return `…${url.slice(-4)}`;
  }
}
