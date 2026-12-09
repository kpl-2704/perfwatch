import "server-only";
import { UrlGuardError, safeFetch } from "@/lib/security/url-guard";
import { extractInternalLinks } from "./extract-links";

export type SuggestResult = { ok: true; pages: string[] } | { ok: false; error: string };

/**
 * Fetches the site's homepage through the URL guard and returns up to 10
 * same-origin internal links (PRD §7.6).
 */
export async function suggestPages(siteUrl: string): Promise<SuggestResult> {
  let origin: string;
  try {
    origin = new URL(siteUrl).origin;
  } catch {
    return { ok: false, error: "Enter a valid site URL first." };
  }

  try {
    const res = await safeFetch(origin + "/");
    if (res.status < 200 || res.status >= 300) {
      return { ok: false, error: `The homepage returned HTTP ${res.status}.` };
    }
    if (!/html/i.test(res.contentType)) {
      return { ok: false, error: "The homepage is not an HTML page." };
    }
    return { ok: true, pages: extractInternalLinks(res.body, res.url, origin, 10) };
  } catch (err) {
    if (err instanceof UrlGuardError) {
      const messages: Partial<Record<UrlGuardError["code"], string>> = {
        blocked_address: "That site resolves to a private address, so it can't be checked.",
        dns: "Couldn't find that site. Check the URL.",
        timeout: "The homepage took more than 5 seconds to respond.",
        too_large: "The homepage is larger than 2 MB.",
        too_many_redirects: "The homepage redirects too many times.",
      };
      return { ok: false, error: messages[err.code] ?? "Couldn't load the homepage." };
    }
    return { ok: false, error: "Couldn't load the homepage." };
  }
}
